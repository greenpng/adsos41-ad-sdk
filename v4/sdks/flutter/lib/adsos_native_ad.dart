import 'dart:async';
import 'dart:math' as math;
import 'package:flutter/widgets.dart';
import 'adsos.dart';

/// AdsOS 4.1 Flutter commercial Native Editorial Card widget.
/// Responsive via `LayoutBuilder` (wide >= 480px horizontal Row, narrow < 480px vertical Column),
/// driven by `adsos.ad-style/v1` L1/L2 tokens (`AdsosStyleTokens`), with a floating translucent
/// AdChoices corner pill (`Ad · ⓘ`), in-card frosted feedback overlay, and full AdsOS tracking.
/// Built exclusively with `package:flutter/widgets.dart` primitives (zero Material dependency).
class AdsosNativeAd extends StatefulWidget {
  final AdsosClient client;
  final String siteId;
  final String zoneId;
  final String? publisherId;
  final Map<String, dynamic> consent;
  final String? geoCountry;
  final String locale;
  final Map<String, dynamic>? attestation;
  final List<String>? keywords;
  final Map<String, dynamic>? initialDecision;
  final bool darkMode;
  final void Function(Uri target)? onOpenLanding;
  final void Function(Uri target)? onWhyThisAd;
  final void Function(Map<String, dynamic> decision)? onDoNotSell;
  final void Function(Map<String, dynamic> decision, String reasonCode, String action)? onReportFeedback;
  final VoidCallback? onClose;
  final void Function(Map<String, dynamic> decision)? onFilled;
  final VoidCallback? onNoFill;
  final void Function(Object error)? onError;

  const AdsosNativeAd({
    super.key,
    required this.client,
    required this.siteId,
    required this.zoneId,
    required this.consent,
    this.publisherId,
    this.geoCountry,
    this.locale = 'en',
    this.attestation,
    this.keywords,
    this.initialDecision,
    this.darkMode = false,
    this.onOpenLanding,
    this.onWhyThisAd,
    this.onDoNotSell,
    this.onReportFeedback,
    this.onClose,
    this.onFilled,
    this.onNoFill,
    this.onError,
  });

  @override
  State<AdsosNativeAd> createState() => _AdsosNativeAdState();
}

class _AdsosNativeAdState extends State<AdsosNativeAd> {
  Map<String, dynamic>? _decision;
  bool _closed = false;
  bool _feedbackOpen = false;
  bool _feedbackSubmitted = false;
  bool _rendered = false;
  DateTime? _renderedAt;

  @override
  void initState() {
    super.initState();
    final preset = widget.initialDecision;
    if (preset != null) {
      _bindDecision(preset);
    } else {
      _load();
    }
  }

  void _bindDecision(Map<String, dynamic> decision) {
    _decision = decision;
    _closed = false;
    _feedbackOpen = false;
    _feedbackSubmitted = false;
    widget.onFilled?.call(decision);
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted && _decision == decision && !_rendered) {
        final zc = AdsosZoneControls.parse(decision['zoneControls'] ?? decision['zone_controls']);
        final require1px = zc?.appNativeRequireViewport1px == true;
        if (!require1px || _hasVisibleViewportPixel()) {
          _rendered = true;
          _renderedAt = DateTime.now();
          unawaited(
            widget.client.trackImpressionWithAnchor(decision, rendered: true).then<void>((_) {}).catchError((Object _) {}),
          );
        }
      }
    });
  }

  bool _hasVisibleViewportPixel() {
    if (!mounted) return false;
    final renderObj = context.findRenderObject();
    if (renderObj is! RenderBox || !renderObj.hasSize || !renderObj.attached) return false;
    final size = renderObj.size;
    if (size.width <= 0 || size.height <= 0) return false;
    final topLeft = renderObj.localToGlobal(Offset.zero);
    final viewport = MediaQuery.maybeSizeOf(context) ?? const Size(390, 844);
    final ix0 = math.max(0.0, topLeft.dx);
    final iy0 = math.max(0.0, topLeft.dy);
    final ix1 = math.min(viewport.width, topLeft.dx + size.width);
    final iy1 = math.min(viewport.height, topLeft.dy + size.height);
    return ix1 > ix0 && iy1 > iy0;
  }

  Future<void> _load() async {
    try {
      final decision = await widget.client.requestAd(
        siteId: widget.siteId,
        zoneId: widget.zoneId,
        publisherId: widget.publisherId,
        deviceType: 'mobile',
        language: widget.locale,
        geoCountry: widget.geoCountry,
        attestation: widget.attestation,
        consent: widget.consent,
        keywords: widget.keywords,
      );
      if (!mounted) {
        if (decision != null && decision['passback'] != true) {
          unawaited(widget.client.releaseOnNoRender(decision, reason: 'widget_unmounted').catchError((Object _) => 0));
        }
        return;
      }
      if (decision == null || decision['passback'] == true) {
        widget.onNoFill?.call();
        return;
      }
      setState(() {
        _bindDecision(decision);
      });
    } catch (err) {
      widget.onError?.call(err);
      widget.onNoFill?.call();
    }
  }

  void _handleCtaTap() {
    final decision = _decision;
    if (decision == null || _feedbackOpen || _feedbackSubmitted) return;
    final elapsed = _renderedAt != null ? math.max(0, DateTime.now().difference(_renderedAt!).inMilliseconds) : 0;
    final clickPlan = widget.client.resolveDualTrackClick(decision);
    if (clickPlan == null || clickPlan['shouldPostAsyncClick'] == true) {
      unawaited(widget.client.trackClick(
        decision,
        timeToClickMs: elapsed,
        visibleRatioBps: 10000,
        pageVisible: widget.client.isForeground,
      ).catchError((Object _) => 0));
    }
    if (AdsosStyleTokens.extractHideAfterClickSec(decision) > 0) {
      setState(() => _closed = true);
    }
    final target = (clickPlan?['url'] as Uri?) ?? widget.client.resolveSafeLanding(decision);
    if (target != null) {
      widget.onOpenLanding?.call(target);
    }
  }

  void _handleFeedback(String reasonCode, String action) {
    final decision = _decision;
    if (decision == null) return;
    setState(() {
      _feedbackOpen = false;
      _feedbackSubmitted = true;
    });
    unawaited(widget.client.reportAdFeedback(
      decision: decision,
      reasonCode: reasonCode,
      action: action,
      siteId: widget.siteId,
      zoneId: widget.zoneId,
      publisherId: widget.publisherId ?? '',
    ).catchError((Object _) => 0));
    widget.onReportFeedback?.call(decision, reasonCode, action);
  }

  void _handleWhyThisAd() {
    final comp = _decision?['compliance'] as Map<String, dynamic>?;
    final raw = (comp?['why_this_ad_url'] as String? ?? '').trim();
    if (raw.startsWith('https://') || raw.startsWith('http://')) {
      final uri = Uri.tryParse(raw);
      if (uri != null) {
        setState(() => _feedbackOpen = false);
        (widget.onWhyThisAd ?? widget.onOpenLanding)?.call(uri);
      }
    }
  }

  void _handleDoNotSell() {
    final decision = _decision;
    if (decision != null) {
      setState(() => _feedbackOpen = false);
      widget.onDoNotSell?.call(decision);
    }
  }

  void _handleClose() {
    setState(() => _closed = true);
    if (_decision != null && !_rendered) {
      unawaited(widget.client.releaseOnNoRender(_decision!, reason: 'user_closed').catchError((Object _) => 0));
    }
    widget.onClose?.call();
  }

  @override
  void dispose() {
    if (_decision != null && !_rendered) {
      unawaited(widget.client.releaseOnNoRender(_decision!, reason: 'widget_disposed').catchError((Object _) => 0));
    }
    super.dispose();
  }

  Widget _buildMediaBox(String imageUrl, String sponsor, AdsosStyleTokens tokens, {required double height}) {
    final innerRadius = math.max(4.0, tokens.cornerRadius - 4.0);
    return ClipRRect(
      borderRadius: BorderRadius.circular(innerRadius),
      child: Container(
        height: height,
        width: double.infinity,
        decoration: BoxDecoration(
          color: const Color(0xFF0B2239),
          borderRadius: BorderRadius.circular(innerRadius),
        ),
        alignment: Alignment.center,
        child: imageUrl.isNotEmpty
            ? AspectRatio(
                aspectRatio: 16 / 9,
                child: Image.network(imageUrl, fit: BoxFit.contain, width: double.infinity, height: height),
              )
            : Text(
                sponsor,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(
                  color: Color(tokens.mutedTextColorArgb),
                  fontSize: 12,
                  fontWeight: FontWeight.w600,
                ),
              ),
      ),
    );
  }

  Widget _buildOverlayChip(String label, VoidCallback onTap, {bool accent = false, Key? key}) {
    return GestureDetector(
      key: key,
      onTap: onTap,
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 7),
        decoration: BoxDecoration(
          color: accent ? const Color(0x2838BDF8) : const Color(0x1EFFFFFF),
          borderRadius: BorderRadius.circular(999),
          border: Border.all(
            color: accent ? const Color(0x5538BDF8) : const Color(0x2EFFFFFF),
            width: 0.75,
          ),
        ),
        child: Text(
          label,
          style: TextStyle(
            color: accent ? const Color(0xFF38BDF8) : const Color(0xFFF8FAFC),
            fontSize: 11.5,
            fontWeight: FontWeight.w600,
          ),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    if (_closed || _decision == null) {
      return const SizedBox.shrink();
    }
    final decision = _decision!;
    final tokens = AdsosStyleTokens.resolveForDecision(decision, systemDark: widget.darkMode);
    final zc = AdsosZoneControls.parse(decision['zoneControls'] ?? decision['zone_controls']);
    final promoCode = AdsosStyleTokens.extractPromoCode(decision);
    final products = AdsosProductItem.parseList(decision['products']);
    final comp = decision['compliance'] as Map<String, dynamic>?;
    final i18n = AdsosClient.complianceI18nLabels[widget.locale] ?? AdsosClient.complianceI18nLabels['en']!;
    final rawAdLabel = (comp?['ad_label_text'] as String? ?? '').trim();
    final badgeLabel = rawAdLabel.isNotEmpty ? rawAdLabel : (i18n['adLabel'] ?? 'Ad');
    final showAi = comp != null && comp['ai_generated'] == true;
    final aiText = (comp?['ai_disclosure_text'] as String? ?? '').trim();
    final showWhy = comp != null &&
        comp['why_this_ad_required'] == true &&
        ((comp['why_this_ad_url'] as String? ?? '').isNotEmpty);
    final showDns = comp != null && comp['do_not_sell_link'] == true;
    final showClose = (comp != null && comp['one_click_close_required'] == true) || (zc?.closeable == true);

    final imageUrl = (decision['imageUrl'] as String? ?? '').trim();
    final sponsor = ((decision['sponsor'] as String?) ?? '').trim().isNotEmpty
        ? (decision['sponsor'] as String).trim()
        : (i18n['adLabel'] ?? 'Sponsored');
    final title = ((decision['title'] as String?) ?? '').trim().isNotEmpty
        ? (decision['title'] as String).trim()
        : 'Featured Partner';
    final body = ((decision['body'] as String?) ?? '').trim();
    final cta = ((decision['cta'] as String?) ?? '').trim().isNotEmpty
        ? (decision['cta'] as String).trim()
        : tokens.ctaLabel;

    Widget buildCopyColumn() {
      return Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        mainAxisSize: MainAxisSize.min,
        children: [
          Padding(
            padding: EdgeInsets.only(right: showClose ? 112 : 68),
            child: Text(
              sponsor.toUpperCase(),
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: TextStyle(
                color: Color(tokens.mutedTextColorArgb),
                fontSize: 10.5,
                fontWeight: FontWeight.w600,
                letterSpacing: 0.5,
              ),
            ),
          ),
          SizedBox(height: tokens.layout.gap * 0.5),
          Text(
            title,
            key: const Key('adsos_native_title'),
            maxLines: 2,
            overflow: TextOverflow.ellipsis,
            style: TextStyle(
              color: Color(tokens.textColorArgb),
              fontSize: 15,
              fontWeight: FontWeight.w700,
              height: 1.25,
            ),
          ),
          if (body.isNotEmpty) ...[
            SizedBox(height: tokens.layout.gap * 0.5),
            Text(
              body,
              key: const Key('adsos_native_body'),
              maxLines: 3,
              overflow: TextOverflow.ellipsis,
              style: TextStyle(
                color: Color(tokens.mutedTextColorArgb),
                fontSize: 13,
                height: 1.38,
              ),
            ),
          ],
          if (promoCode.isNotEmpty) ...[
            SizedBox(height: tokens.layout.gap * 0.75),
            Container(
              key: const Key('adsos_native_promo'),
              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 3),
              decoration: BoxDecoration(
                color: Color((tokens.accentColorArgb & 0x00FFFFFF) | 0x1E000000),
                borderRadius: BorderRadius.circular(999),
                border: Border.all(color: Color(tokens.accentColorArgb), width: 1),
              ),
              child: Text(
                'Code: $promoCode',
                style: TextStyle(
                  color: Color(tokens.accentColorArgb),
                  fontSize: 11,
                  fontWeight: FontWeight.w700,
                ),
              ),
            ),
          ],
          if (products.isNotEmpty) ...[
            SizedBox(height: tokens.layout.gap * 0.75),
            Wrap(
              key: const Key('adsos_native_products'),
              spacing: 6,
              runSpacing: 6,
              children: products.take(3).map((AdsosProductItem item) {
                final titlePart = item.title.isNotEmpty ? item.title : item.skuId;
                final pricePart = item.price != null ? ' · ${item.price}' : '';
                final discPart = item.discountText != null ? ' (${item.discountText})' : '';
                return Container(
                  padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
                  decoration: BoxDecoration(
                    color: Color(tokens.bgColorArgb),
                    borderRadius: BorderRadius.circular(8),
                    border: Border.all(color: Color(tokens.borderColorArgb), width: 1),
                  ),
                  child: Text(
                    '$titlePart$pricePart$discPart',
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(
                      color: Color(tokens.textColorArgb),
                      fontSize: 11,
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                );
              }).toList(),
            ),
          ],
          SizedBox(height: tokens.layout.gap),
          GestureDetector(
            key: const Key('adsos_native_cta'),
            onTap: _handleCtaTap,
            child: Container(
              padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8),
              decoration: BoxDecoration(
                color: Color(tokens.ctaBgColorArgb),
                borderRadius: BorderRadius.circular(999),
              ),
              child: Text(
                cta,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(
                  color: Color(tokens.ctaTextColorArgb),
                  fontSize: 13,
                  fontWeight: FontWeight.w600,
                ),
              ),
            ),
          ),
        ],
      );
    }

    return LayoutBuilder(
      builder: (BuildContext context, BoxConstraints constraints) {
        final isWide = (constraints.maxWidth.isFinite && constraints.maxWidth >= 480) ||
            tokens.layout.direction == 'row';
        return ClipRRect(
          borderRadius: BorderRadius.circular(tokens.cornerRadius),
          child: Container(
            decoration: BoxDecoration(
              color: Color(tokens.bgColorArgb),
              borderRadius: BorderRadius.circular(tokens.cornerRadius),
              border: Border.all(color: Color(tokens.borderColorArgb), width: 1),
              boxShadow: const <BoxShadow>[
                BoxShadow(
                  color: Color(0x140F172A),
                  blurRadius: 10,
                  offset: Offset(0, 3),
                ),
              ],
            ),
            child: Stack(
              children: [
                GestureDetector(
                  behavior: HitTestBehavior.opaque,
                  onTap: _handleCtaTap,
                  child: Padding(
                    padding: EdgeInsets.all(tokens.padding),
                    child: isWide
                        ? Row(
                            key: const Key('adsos_native_wide_row'),
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              SizedBox(
                                width: 160,
                                child: _buildMediaBox(imageUrl, sponsor, tokens, height: 112),
                              ),
                              SizedBox(width: tokens.layout.gap + 4),
                              Expanded(child: buildCopyColumn()),
                            ],
                          )
                        : Column(
                            key: const Key('adsos_native_narrow_col'),
                            crossAxisAlignment: CrossAxisAlignment.stretch,
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              _buildMediaBox(imageUrl, sponsor, tokens, height: 120),
                              SizedBox(height: tokens.layout.gap),
                              buildCopyColumn(),
                            ],
                          ),
                  ),
                ),
                if (!_feedbackOpen && !_feedbackSubmitted)
                  Positioned(
                    top: 8,
                    right: showClose ? 48 : 8,
                    child: GestureDetector(
                      key: const Key('adsos_native_pill'),
                      onTap: () => setState(() => _feedbackOpen = true),
                      child: Container(
                        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                        decoration: BoxDecoration(
                          color: Color(tokens.badgeBgColorArgb),
                          borderRadius: BorderRadius.circular(999),
                          border: Border.all(color: const Color(0x2EFFFFFF), width: 0.75),
                        ),
                        child: Text(
                          showAi
                              ? '$badgeLabel · ⓘ · ${aiText.isNotEmpty ? aiText : (i18n['aiLabel'] ?? 'AI')}'
                              : '$badgeLabel · ⓘ',
                          style: TextStyle(
                            color: Color(tokens.badgeTextColorArgb),
                            fontSize: 10,
                            fontWeight: FontWeight.w600,
                          ),
                        ),
                      ),
                    ),
                  ),
                if (showClose && !_feedbackOpen && !_feedbackSubmitted)
                  Positioned(
                    top: 2,
                    right: 2,
                    child: GestureDetector(
                      key: const Key('adsos_native_close'),
                      behavior: HitTestBehavior.opaque,
                      onTap: _handleClose,
                      child: SizedBox(
                        width: 44,
                        height: 44,
                        child: Align(
                          alignment: Alignment.topRight,
                          child: Padding(
                            padding: const EdgeInsets.only(top: 6, right: 6),
                            child: Container(
                              width: 20,
                              height: 20,
                              alignment: Alignment.center,
                              decoration: BoxDecoration(
                                color: const Color(0xBF0F172A),
                                borderRadius: BorderRadius.circular(10),
                              ),
                              child: const Text(
                                '×',
                                style: TextStyle(
                                  color: Color(0xFFF8FAFC),
                                  fontSize: 12,
                                  fontWeight: FontWeight.w700,
                                ),
                              ),
                            ),
                          ),
                        ),
                      ),
                    ),
                  ),
                if (_feedbackOpen || _feedbackSubmitted)
                  Positioned.fill(
                    child: Container(
                      key: const Key('adsos_native_feedback_overlay'),
                      color: const Color(0xF00F172A),
                      padding: const EdgeInsets.all(14),
                      alignment: Alignment.center,
                      child: _feedbackSubmitted
                          ? const Text(
                              'Ad closed · Feedback received ✓',
                              style: TextStyle(
                                color: Color(0xFFF8FAFC),
                                fontSize: 13,
                                fontWeight: FontWeight.w600,
                              ),
                            )
                          : Wrap(
                              spacing: 8,
                              runSpacing: 8,
                              alignment: WrapAlignment.center,
                              children: [
                                _buildOverlayChip(
                                  'Mute this ad',
                                  () => _handleFeedback('not_interested', 'mute'),
                                  key: const Key('adsos_native_mute_btn'),
                                ),
                                _buildOverlayChip(
                                  i18n['reportOrMute'] ?? 'Report ad',
                                  () => _handleFeedback('misleading', 'report'),
                                ),
                                if (showWhy)
                                  _buildOverlayChip(
                                    i18n['whyThisAd'] ?? 'Why this ad',
                                    _handleWhyThisAd,
                                    accent: true,
                                  ),
                                if (showDns)
                                  _buildOverlayChip(
                                    i18n['doNotSell'] ?? 'Do Not Sell',
                                    _handleDoNotSell,
                                  ),
                                _buildOverlayChip(
                                  'Cancel',
                                  () => setState(() => _feedbackOpen = false),
                                ),
                              ],
                            ),
                    ),
                  ),
              ],
            ),
          ),
        );
      },
    );
  }
}
