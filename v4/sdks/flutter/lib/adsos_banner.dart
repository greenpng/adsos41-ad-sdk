import 'dart:async';
import 'dart:math' as math;
import 'package:flutter/widgets.dart';
import 'adsos.dart';

/// AdsOS 4.0 Flutter lifecycle-aware banner widget.
/// Requests ads via /v1/ad/request, renders sanitized passback HTML with zero billing
/// beacons when passback == true, gates impression emission strictly on real
/// ImageStream / RenderBox load completion (releasing unrendered holds on load error
/// via /v1/reservations/release), measures real RenderBox viewport intersection
/// across foreground frames, tracks clicks + safe landing URLs, and exposes
/// Ad / Why this ad / Do Not Sell / Report-Mute / Close controls.
class AdsosBanner extends StatefulWidget {
  final AdsosClient client;
  final String siteId;
  final String zoneId;
  final String? publisherId;
  final String deviceType;
  final Map<String, dynamic> consent;
  final String? geoCountry;
  final String locale;
  final Map<String, dynamic>? attestation;
  final List<String>? keywords;
  final double width;
  final double height;
  final bool requireViewportPixelForImpression;
  final void Function(Uri target)? onOpenLanding;
  final void Function(Uri target)? onWhyThisAd;
  final void Function(Map<String, dynamic> decision)? onDoNotSell;
  final void Function(Map<String, dynamic> decision, String reasonCode, String action)? onReportFeedback;
  final void Function(String passbackHtml)? onPassback;
  final VoidCallback? onClose;
  final void Function(Map<String, dynamic> decision)? onFilled;
  final VoidCallback? onNoFill;
  final void Function(Object error)? onError;

  const AdsosBanner({
    super.key,
    required this.client,
    required this.siteId,
    required this.zoneId,
    required this.consent,
    this.publisherId,
    this.deviceType = 'mobile',
    this.geoCountry,
    this.locale = 'en',
    this.attestation,
    this.keywords,
    this.width = 320,
    this.height = 50,
    this.requireViewportPixelForImpression = false,
    this.onOpenLanding,
    this.onWhyThisAd,
    this.onDoNotSell,
    this.onReportFeedback,
    this.onPassback,
    this.onClose,
    this.onFilled,
    this.onNoFill,
    this.onError,
  });

  @override
  State<AdsosBanner> createState() => _AdsosBannerState();
}

class _AdsosBannerState extends State<AdsosBanner> with WidgetsBindingObserver {
  Map<String, dynamic>? _decision;
  String? _passbackHtml;
  bool _closed = false;
  bool _assetLoaded = false;
  bool _rendered = false;
  bool _renderFailed = false;
  bool _anchored = false;
  String _viewAnchorSig = '';
  String _firstViewableAt = '';
  int _continuousVisibleMs = 0;
  DateTime? _renderedAt;
  DateTime? _lastTickAt;
  Timer? _viewTimer;
  ImageStream? _imageStream;
  ImageStreamListener? _imageListener;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _load();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) {
      widget.client.onForeground();
      _lastTickAt = DateTime.now();
      if (_rendered && !_renderFailed && _passbackHtml == null && _decision != null && _viewTimer == null) {
        _startViewabilityObserver(_decision!);
      }
    } else if (state == AppLifecycleState.paused || state == AppLifecycleState.inactive) {
      widget.client.onBackground();
      _continuousVisibleMs = 0;
      _viewTimer?.cancel();
      _viewTimer = null;
    }
  }

  Future<void> _load() async {
    _closed = false;
    _assetLoaded = false;
    _rendered = false;
    _renderFailed = false;
    _passbackHtml = null;
    _anchored = false;
    _viewAnchorSig = '';
    _firstViewableAt = '';
    _continuousVisibleMs = 0;
    _renderedAt = null;
    _clearImageListener();
    try {
      final decision = await widget.client.requestAd(
        siteId: widget.siteId,
        zoneId: widget.zoneId,
        publisherId: widget.publisherId,
        deviceType: widget.deviceType,
        language: widget.locale,
        width: widget.width.round(),
        height: widget.height.round(),
        geoCountry: widget.geoCountry,
        attestation: widget.attestation,
        consent: widget.consent,
        keywords: widget.keywords,
      );
      if (!mounted) {
        if (decision != null && decision['passback'] != true) {
          unawaited(widget.client.releaseOnNoRender(decision, reason: 'widget_unmounted'));
        }
        return;
      }
      if (decision == null) {
        widget.onNoFill?.call();
        return;
      }
      if (decision['passback'] == true) {
        final pb = (decision['passback_html'] as String? ?? '');
        setState(() {
          _decision = null;
          _passbackHtml = pb;
        });
        widget.onPassback?.call(pb);
        return;
      }
      setState(() {
        _decision = decision;
      });
      widget.onFilled?.call(decision);

      final imageUrl = (decision['imageUrl'] as String? ?? '').trim();
      if (imageUrl.isNotEmpty) {
        _observeNetworkImage(decision, imageUrl);
      } else {
        WidgetsBinding.instance.addPostFrameCallback((_) {
          if (mounted && _decision == decision && !_rendered && !_renderFailed) {
            _onAssetRendered(decision);
          }
        });
      }
    } catch (err) {
      widget.onError?.call(err);
      widget.onNoFill?.call();
    }
  }

  void _observeNetworkImage(Map<String, dynamic> decision, String imageUrl) {
    final stream = NetworkImage(imageUrl).resolve(ImageConfiguration.empty);
    final listener = ImageStreamListener(
      (ImageInfo info, bool synchronousCall) {
        if (!mounted || _decision != decision || _rendered || _renderFailed) return;
        if (info.image.width <= 0 || info.image.height <= 0) {
          _onAssetFailed(decision, 'asset_empty_image');
          return;
        }
        _onAssetRendered(decision);
      },
      onError: (Object err, StackTrace? stack) {
        if (!mounted || _decision != decision || _rendered || _renderFailed) return;
        _onAssetFailed(decision, 'asset_load_error');
        widget.onError?.call(err);
      },
    );
    _imageStream = stream;
    _imageListener = listener;
    stream.addListener(listener);
  }

  void _clearImageListener() {
    if (_imageStream != null && _imageListener != null) {
      _imageStream!.removeListener(_imageListener!);
    }
    _imageStream = null;
    _imageListener = null;
  }

  bool _requiresPixelGate(Map<String, dynamic> decision) =>
      widget.requireViewportPixelForImpression ||
      ((decision['format'] as String?) ?? '').toLowerCase() == 'native_feed';

  void _emitGatedImpression(Map<String, dynamic> decision) {
    if (_rendered || _renderFailed || _passbackHtml != null) return;
    setState(() {
      _rendered = true;
      _renderedAt = DateTime.now();
    });
    unawaited(widget.client.trackImpressionWithAnchor(decision, rendered: true).then((res) {
      final sig = (res['viewAnchorSig'] as String?) ?? '';
      if (sig.isNotEmpty) {
        _viewAnchorSig = sig;
        _firstViewableAt = (res['firstViewableAt'] as String?) ?? '';
      }
    }));
  }

  void _onAssetRendered(Map<String, dynamic> decision) {
    if (_assetLoaded || _renderFailed || _passbackHtml != null) return;
    _assetLoaded = true;
    _viewAnchorSig = (decision['viewAnchorToken'] as String?) ?? (decision['view_anchor_token'] as String?) ?? '';
    if (!_requiresPixelGate(decision) || _computeVisibleRatioBps() > 0) {
      _emitGatedImpression(decision);
    }
    _startViewabilityObserver(decision);
  }

  void _onAssetFailed(Map<String, dynamic> decision, String reason) {
    if (_renderFailed || _rendered || _passbackHtml != null) return;
    _renderFailed = true;
    _viewTimer?.cancel();
    _viewTimer = null;
    unawaited(widget.client.releaseOnNoRender(decision, reason: reason));
  }

  int _computeVisibleRatioBps() {
    if (!mounted) return 0;
    final renderObj = context.findRenderObject();
    if (renderObj is! RenderBox || !renderObj.hasSize || !renderObj.attached) {
      return 0;
    }
    final size = renderObj.size;
    final totalArea = size.width * size.height;
    if (totalArea <= 0) return 0;
    final topLeft = renderObj.localToGlobal(Offset.zero);
    final viewport = MediaQuery.sizeOf(context);
    final ix0 = math.max(0.0, topLeft.dx);
    final iy0 = math.max(0.0, topLeft.dy);
    final ix1 = math.min(viewport.width, topLeft.dx + size.width);
    final iy1 = math.min(viewport.height, topLeft.dy + size.height);
    if (ix1 <= ix0 || iy1 <= iy0) return 0;
    final visibleArea = (ix1 - ix0) * (iy1 - iy0);
    return ((visibleArea / totalArea) * 10000.0).round().clamp(0, 10000);
  }

  void _startViewabilityObserver(Map<String, dynamic> decision) {
    _viewTimer?.cancel();
    _lastTickAt = DateTime.now();
    final isVideo = ((decision['kind'] as String?) ?? '').toLowerCase() == 'video' ||
        ((decision['videoUrl'] as String?) ?? '').isNotEmpty;
    final minVisibleMs = isVideo ? 2050 : 1050;
    _viewTimer = Timer.periodic(const Duration(milliseconds: 100), (Timer timer) {
      if (!mounted || _decision != decision || _renderFailed || _passbackHtml != null) {
        timer.cancel();
        return;
      }
      final ratioBps = _computeVisibleRatioBps();
      if (!_rendered) {
        if (widget.client.isForeground && ratioBps > 0) {
          _emitGatedImpression(decision);
        } else {
          return;
        }
      }
      final now = DateTime.now();
      if (widget.client.isForeground && ratioBps >= 5000) {
        if (!_anchored) {
          _anchored = true;
          _lastTickAt = now;
          unawaited(widget.client.trackViewabilityWithAnchor(
            decision,
            visibleRatioBps: ratioBps,
            continuousVisibleMs: 0,
            pageVisible: true,
            viewAnchorSig: _viewAnchorSig,
            firstViewableAt: _firstViewableAt,
          ).then((res) {
            final sig = (res['viewAnchorSig'] as String?) ?? '';
            if (sig.isNotEmpty) {
              _viewAnchorSig = sig;
              _firstViewableAt = (res['firstViewableAt'] as String?) ?? '';
            }
          }));
        } else if (_lastTickAt != null) {
          _continuousVisibleMs += now.difference(_lastTickAt!).inMilliseconds;
          _lastTickAt = now;
          if (_continuousVisibleMs >= minVisibleMs) {
            final elapsed = _continuousVisibleMs;
            timer.cancel();
            _viewTimer = null;
            unawaited(widget.client.trackViewabilityWithAnchor(
              decision,
              visibleRatioBps: ratioBps,
              continuousVisibleMs: elapsed,
              pageVisible: true,
              viewAnchorSig: _viewAnchorSig,
              firstViewableAt: _firstViewableAt,
            ));
          }
        }
      } else {
        _continuousVisibleMs = 0;
        _lastTickAt = now;
      }
    });
  }

  void _handleTap() {
    final decision = _decision;
    if (decision == null || _passbackHtml != null) return;
    final elapsed = _renderedAt != null ? math.max(0, DateTime.now().difference(_renderedAt!).inMilliseconds) : 0;
    final ratio = _computeVisibleRatioBps();
    final clickPlan = widget.client.resolveDualTrackClick(decision);
    if (clickPlan == null || clickPlan['shouldPostAsyncClick'] == true) {
      unawaited(widget.client.trackClick(
        decision,
        timeToClickMs: elapsed,
        visibleRatioBps: ratio,
        pageVisible: widget.client.isForeground,
      ));
    }
    final target = (clickPlan?['url'] as Uri?) ?? widget.client.resolveSafeLanding(decision);
    if (target != null) {
      widget.onOpenLanding?.call(target);
    }
  }

  void _handleWhyThisAd() {
    final comp = _decision?['compliance'] as Map<String, dynamic>?;
    final raw = (comp?['why_this_ad_url'] as String? ?? '').trim();
    if (raw.startsWith('https://') || raw.startsWith('http://')) {
      final uri = Uri.tryParse(raw);
      if (uri != null) {
        (widget.onWhyThisAd ?? widget.onOpenLanding)?.call(uri);
      }
    }
  }

  void _handleDoNotSell() {
    final decision = _decision;
    if (decision != null) {
      widget.onDoNotSell?.call(decision);
    }
  }

  void _handleReportMute({String reasonCode = 'misleading', String action = 'report'}) {
    final decision = _decision;
    if (decision == null) return;
    setState(() {
      _closed = true;
    });
    _viewTimer?.cancel();
    _viewTimer = null;
    unawaited(widget.client.reportAdFeedback(
      decision: decision,
      reasonCode: reasonCode,
      action: action,
      siteId: widget.siteId,
      zoneId: widget.zoneId,
      publisherId: widget.publisherId ?? '',
    ));
    widget.onReportFeedback?.call(decision, reasonCode, action);
  }

  void _handleClose() {
    setState(() {
      _closed = true;
    });
    if (_decision != null && !_rendered && !_renderFailed && _passbackHtml == null) {
      unawaited(widget.client.releaseOnNoRender(_decision!, reason: 'user_closed'));
    }
    widget.onClose?.call();
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _viewTimer?.cancel();
    _clearImageListener();
    if (_decision != null && !_rendered && _passbackHtml == null) {
      unawaited(widget.client.releaseOnNoRender(_decision!, reason: 'widget_disposed'));
    }
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    if (_closed) {
      return SizedBox(width: widget.width, height: widget.height);
    }
    if (_passbackHtml != null) {
      return SizedBox(
        width: widget.width,
        height: widget.height,
        child: Center(child: Text(_passbackHtml!, maxLines: 3)),
      );
    }
    final decision = _decision;
    if (decision == null) {
      return SizedBox(width: widget.width, height: widget.height);
    }
    final imageUrl = decision['imageUrl'] as String?;
    final title = (decision['title'] as String? ?? '').trim();
    final comp = decision['compliance'] as Map<String, dynamic>?;
    final i18n = AdsosClient.complianceI18nLabels[widget.locale] ?? AdsosClient.complianceI18nLabels['en']!;
    final adLabelText = (comp?['ad_label_text'] as String? ?? '').trim();
    final showAdLabel = comp != null && ((comp['ad_label_required'] == true) || adLabelText.isNotEmpty);
    final showAi = comp != null && comp['ai_generated'] == true;
    final aiText = (comp?['ai_disclosure_text'] as String? ?? '').trim();
    final showWhy = comp != null && comp['why_this_ad_required'] == true && ((comp['why_this_ad_url'] as String? ?? '').isNotEmpty);
    final showDns = comp != null && comp['do_not_sell_link'] == true;
    final showClose = comp != null && comp['one_click_close_required'] == true;

    return SizedBox(
      width: widget.width,
      height: widget.height,
      child: Stack(
        children: [
          Positioned.fill(
            child: GestureDetector(
              onTap: _handleTap,
              child: imageUrl != null && imageUrl.isNotEmpty
                  ? Image.network(imageUrl, fit: BoxFit.contain)
                  : Center(child: Text(title.isNotEmpty ? title : 'Sponsored')),
            ),
          ),
          if (comp != null)
            Positioned(
              top: 2,
              right: 2,
              child: Container(
                padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
                decoration: BoxDecoration(
                  color: const Color(0xCC0F172A),
                  borderRadius: BorderRadius.circular(4),
                ),
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    if (showAdLabel)
                      Text(
                        adLabelText.isNotEmpty ? adLabelText : (i18n['adLabel'] ?? 'Sponsored'),
                        style: const TextStyle(color: Color(0xFFFFFFFF), fontSize: 10),
                      ),
                    if (showAi) ...[
                      const SizedBox(width: 6),
                      Text(
                        aiText.isNotEmpty ? aiText : (i18n['aiLabel'] ?? 'AI-generated'),
                        style: const TextStyle(color: Color(0xFFCBD5E1), fontSize: 10),
                      ),
                    ],
                    if (showWhy) ...[
                      const SizedBox(width: 6),
                      GestureDetector(
                        onTap: _handleWhyThisAd,
                        child: Text(
                          i18n['whyThisAd'] ?? 'Why this ad',
                          style: const TextStyle(color: Color(0xFF38BDF8), fontSize: 10),
                        ),
                      ),
                    ],
                    if (showDns) ...[
                      const SizedBox(width: 6),
                      GestureDetector(
                        onTap: _handleDoNotSell,
                        child: Text(
                          i18n['doNotSell'] ?? 'Do Not Sell My Info',
                          style: const TextStyle(color: Color(0xFFCBD5E1), fontSize: 10),
                        ),
                      ),
                    ],
                    const SizedBox(width: 6),
                    GestureDetector(
                      onTap: _handleReportMute,
                      child: Text(
                        i18n['reportOrMute'] ?? 'Report / Mute',
                        style: const TextStyle(color: Color(0xFFCBD5E1), fontSize: 10),
                      ),
                    ),
                    if (showClose) ...[
                      const SizedBox(width: 6),
                      GestureDetector(
                        onTap: _handleClose,
                        child: const Text('×', style: TextStyle(color: Color(0xFFFFFFFF), fontSize: 12)),
                      ),
                    ],
                  ],
                ),
              ),
            ),
        ],
      ),
    );
  }
}
