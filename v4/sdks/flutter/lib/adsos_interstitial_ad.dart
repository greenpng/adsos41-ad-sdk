import 'dart:async';
import 'dart:math' as math;
import 'package:flutter/widgets.dart';
import 'adsos.dart';

class _CountdownRingPainter extends CustomPainter {
  final double progress;
  final Color trackColor;
  final Color arcColor;

  const _CountdownRingPainter({
    required this.progress,
    required this.trackColor,
    required this.arcColor,
  });

  @override
  void paint(Canvas canvas, Size size) {
    final center = Offset(size.width / 2, size.height / 2);
    final radius = math.min(size.width, size.height) / 2 - 2.5;
    final trackPaint = Paint()
      ..color = trackColor
      ..style = PaintingStyle.stroke
      ..strokeWidth = 2.5;
    canvas.drawCircle(center, radius, trackPaint);

    final arcPaint = Paint()
      ..color = arcColor
      ..style = PaintingStyle.stroke
      ..strokeCap = StrokeCap.round
      ..strokeWidth = 2.5;
    final sweep = 2 * math.pi * progress.clamp(0.0, 1.0);
    canvas.drawArc(
      Rect.fromCircle(center: center, radius: radius),
      -math.pi / 2,
      sweep,
      false,
      arcPaint,
    );
  }

  @override
  bool shouldRepaint(_CountdownRingPainter oldDelegate) {
    return oldDelegate.progress != progress ||
        oldDelegate.trackColor != trackColor ||
        oldDelegate.arcColor != arcColor;
  }
}

/// AdsOS 4.1 Flutter commercial full-screen Interstitial Ad widget.
/// Features translucent dark scrim, 16px rounded presentation stage, `CustomPaint` circular
/// countdown ring unlocking a `44×44` close button, branded End-Card, and full tracking.
/// Built exclusively with `package:flutter/widgets.dart` primitives (zero Material dependency).
class AdsosInterstitialAd extends StatefulWidget {
  final AdsosClient client;
  final Map<String, dynamic> decision;
  final String locale;
  final int? countdownSeconds;
  final bool darkMode;
  final void Function(Uri target)? onOpenLanding;
  final VoidCallback? onDismissed;
  final VoidCallback? onShown;

  const AdsosInterstitialAd({
    super.key,
    required this.client,
    required this.decision,
    this.locale = 'en',
    this.countdownSeconds,
    this.darkMode = false,
    this.onOpenLanding,
    this.onDismissed,
    this.onShown,
  });

  @override
  State<AdsosInterstitialAd> createState() => _AdsosInterstitialAdState();
}

class _AdsosInterstitialAdState extends State<AdsosInterstitialAd> {
  late int _totalCountdown;
  late int _remainingCountdown;
  Timer? _timer;
  DateTime? _shownAt;
  bool _dismissed = false;
  bool _feedbackOpen = false;
  bool _feedbackSubmitted = false;

  @override
  void initState() {
    super.initState();
    final comp = widget.decision['compliance'] as Map<String, dynamic>?;
    final oneClickClose = comp != null && comp['one_click_close_required'] == true;
    final tokens = AdsosStyleTokens.resolveForDecision(widget.decision, systemDark: widget.darkMode);
    _totalCountdown = oneClickClose ? 0 : math.max(0, widget.countdownSeconds ?? tokens.countdownSeconds);
    _remainingCountdown = _totalCountdown;
    _shownAt = DateTime.now();

    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted) return;
      widget.onShown?.call();
      unawaited(
        widget.client.trackImpressionWithAnchor(widget.decision, rendered: true).then<void>((_) {}).catchError((Object _) {}),
      );
    });

    if (_remainingCountdown > 0) {
      _timer = Timer.periodic(const Duration(seconds: 1), (Timer t) {
        if (!mounted) {
          t.cancel();
          return;
        }
        setState(() {
          if (_remainingCountdown > 0) {
            _remainingCountdown -= 1;
          }
          if (_remainingCountdown <= 0) {
            t.cancel();
            _timer = null;
          }
        });
      });
    }
  }

  void _handleClose() {
    if (_remainingCountdown > 0 || _dismissed) return;
    _timer?.cancel();
    _timer = null;
    setState(() => _dismissed = true);
    widget.onDismissed?.call();
  }

  void _handleCtaTap() {
    final elapsed = _shownAt != null ? math.max(0, DateTime.now().difference(_shownAt!).inMilliseconds) : 0;
    final clickPlan = widget.client.resolveDualTrackClick(widget.decision);
    if (clickPlan == null || clickPlan['shouldPostAsyncClick'] == true) {
      unawaited(widget.client.trackClick(
        widget.decision,
        timeToClickMs: elapsed,
        visibleRatioBps: 10000,
        pageVisible: widget.client.isForeground,
      ).catchError((Object _) => 0));
    }
    final target = (clickPlan?['url'] as Uri?) ?? widget.client.resolveSafeLanding(widget.decision);
    if (target != null) {
      widget.onOpenLanding?.call(target);
    }
  }

  @override
  void dispose() {
    _timer?.cancel();
    _timer = null;
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    if (_dismissed) return const SizedBox.shrink();
    final platformDark = widget.darkMode || MediaQuery.maybePlatformBrightnessOf(context) == Brightness.dark;
    final tokens = AdsosStyleTokens.resolveForDecision(widget.decision, systemDark: platformDark);
    final ff = tokens.fontFamily.isNotEmpty ? tokens.fontFamily : null;
    final promoCode = AdsosStyleTokens.extractPromoCode(widget.decision);
    final comp = widget.decision['compliance'] as Map<String, dynamic>?;
    final i18n = AdsosClient.complianceI18nLabels[widget.locale] ?? AdsosClient.complianceI18nLabels['en']!;
    final rawAdLabel = (comp?['ad_label_text'] as String? ?? '').trim();
    final badgeLabel = rawAdLabel.isNotEmpty ? rawAdLabel : (i18n['adLabel'] ?? 'Ad');

    final sponsor = ((widget.decision['sponsor'] as String?) ?? '').trim().isNotEmpty
        ? (widget.decision['sponsor'] as String).trim()
        : (i18n['adLabel'] ?? 'Sponsored');
    final title = ((widget.decision['title'] as String?) ?? '').trim().isNotEmpty
        ? (widget.decision['title'] as String).trim()
        : 'Featured Experience';
    final body = ((widget.decision['body'] as String?) ?? '').trim().isNotEmpty
        ? (widget.decision['body'] as String).trim()
        : 'Explore this curated offer from our partner.';
    final cta = ((widget.decision['cta'] as String?) ?? '').trim().isNotEmpty
        ? (widget.decision['cta'] as String).trim()
        : tokens.ctaLabel;
    final imageUrl = (widget.decision['imageUrl'] as String? ?? '').trim();

    final unlocked = _remainingCountdown <= 0;
    final progress = _totalCountdown <= 0
        ? 1.0
        : ((_totalCountdown - _remainingCountdown) / _totalCountdown).clamp(0.0, 1.0);

    return SizedBox.expand(
      child: Container(
        color: const Color(0xD9020617),
        child: SafeArea(
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 18),
            child: Center(
              child: ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: 380),
                child: ClipRRect(
                  borderRadius: BorderRadius.circular(16),
                  child: Container(
                    decoration: BoxDecoration(
                      color: Color(tokens.bgColorArgb),
                      borderRadius: BorderRadius.circular(16),
                      border: Border.all(color: Color(tokens.borderColorArgb), width: 1),
                      boxShadow: const <BoxShadow>[
                        BoxShadow(
                          color: Color(0x66000000),
                          blurRadius: 32,
                          offset: Offset(0, 14),
                        ),
                      ],
                    ),
                    child: Stack(
                      children: [
                        SingleChildScrollView(
                          child: Column(
                            mainAxisSize: MainAxisSize.min,
                            crossAxisAlignment: CrossAxisAlignment.stretch,
                            children: [
                              Container(
                                height: 196,
                                color: const Color(0xFF1E293B),
                                alignment: Alignment.center,
                                child: imageUrl.isNotEmpty
                                    ? Image.network(
                                        imageUrl,
                                        fit: BoxFit.contain,
                                        width: double.infinity,
                                        height: 196,
                                        errorBuilder: (_, __, ___) => Padding(
                                          padding: const EdgeInsets.symmetric(horizontal: 20),
                                          child: Text(
                                            sponsor,
                                            textAlign: TextAlign.center,
                                            style: TextStyle(
                                              color: const Color(0xFFE2E8F0),
                                              fontSize: 18,
                                              fontWeight: FontWeight.w700,
                                              fontFamily: ff,
                                            ),
                                          ),
                                        ),
                                      )
                                    : Padding(
                                        padding: const EdgeInsets.symmetric(horizontal: 20),
                                        child: Text(
                                          sponsor,
                                          textAlign: TextAlign.center,
                                          style: TextStyle(
                                            color: const Color(0xFFE2E8F0),
                                            fontSize: 18,
                                            fontWeight: FontWeight.w700,
                                            fontFamily: ff,
                                          ),
                                        ),
                                      ),
                              ),
                        Padding(
                          key: unlocked ? const Key('adsos_interstitial_endcard') : const Key('adsos_interstitial_stage'),
                          padding: const EdgeInsets.all(18),
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.stretch,
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              Text(
                                sponsor.toUpperCase(),
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: TextStyle(
                                  color: Color(tokens.mutedTextColorArgb),
                                  fontSize: 11,
                                  fontWeight: FontWeight.w600,
                                  letterSpacing: 0.5,
                                ),
                              ),
                              const SizedBox(height: 6),
                              Text(
                                title,
                                maxLines: 2,
                                overflow: TextOverflow.ellipsis,
                                style: TextStyle(
                                  color: Color(tokens.textColorArgb),
                                  fontSize: 19,
                                  fontWeight: FontWeight.w700,
                                  height: 1.25,
                                ),
                              ),
                              const SizedBox(height: 8),
                              Text(
                                body,
                                maxLines: 3,
                                overflow: TextOverflow.ellipsis,
                                style: TextStyle(
                                  color: Color(tokens.mutedTextColorArgb),
                                  fontSize: 13.5,
                                  height: 1.4,
                                ),
                              ),
                              if (promoCode.isNotEmpty) ...[
                                const SizedBox(height: 10),
                                Align(
                                  alignment: Alignment.centerLeft,
                                  child: Container(
                                    key: const Key('adsos_interstitial_promo'),
                                    padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                                    decoration: BoxDecoration(
                                      color: const Color(0xFFFEF3C7),
                                      borderRadius: BorderRadius.circular(999),
                                      border: Border.all(color: const Color(0xFFD97706), width: 1),
                                    ),
                                    child: Text(
                                      'Code: $promoCode',
                                      style: const TextStyle(
                                        color: Color(0xFF0F172A),
                                        fontSize: 11.5,
                                        fontWeight: FontWeight.w700,
                                      ),
                                    ),
                                  ),
                                ),
                              ],
                              const SizedBox(height: 16),
                              GestureDetector(
                                key: const Key('adsos_interstitial_cta'),
                                onTap: _handleCtaTap,
                                child: Container(
                                  padding: const EdgeInsets.symmetric(vertical: 12, horizontal: 20),
                                  alignment: Alignment.center,
                                  decoration: BoxDecoration(
                                    color: Color(tokens.ctaBgColorArgb),
                                    borderRadius: BorderRadius.circular(999),
                                  ),
                                  child: Text(
                                    cta,
                                    style: TextStyle(
                                      color: Color(tokens.ctaTextColorArgb),
                                      fontSize: 14.5,
                                      fontWeight: FontWeight.w700,
                                    ),
                                  ),
                                ),
                              ),
                            ],
                          ),
                        ),
                      ],
                    ),
                  ),
                  Positioned(
                    top: 12,
                    left: 12,
                    child: GestureDetector(
                      key: const Key('adsos_interstitial_adchoices'),
                      onTap: () => setState(() => _feedbackOpen = !_feedbackOpen),
                      child: Container(
                        padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 4),
                        decoration: BoxDecoration(
                          color: Color(tokens.badgeBgColorArgb),
                          borderRadius: BorderRadius.circular(999),
                          border: Border.all(color: const Color(0x2EFFFFFF), width: 0.75),
                        ),
                        child: Text(
                          '$badgeLabel · ⓘ',
                          style: TextStyle(
                            color: Color(tokens.badgeTextColorArgb),
                            fontSize: 10.5,
                            fontWeight: FontWeight.w600,
                            fontFamily: ff,
                          ),
                        ),
                      ),
                    ),
                  ),
                  if (_feedbackOpen || _feedbackSubmitted)
                    Positioned.fill(
                      child: Container(
                        key: const Key('adsos_interstitial_feedback_overlay'),
                        color: const Color(0xF00F172A),
                        padding: const EdgeInsets.all(18),
                        alignment: Alignment.center,
                        child: _feedbackSubmitted
                            ? Column(
                                mainAxisSize: MainAxisSize.min,
                                children: [
                                  const Text(
                                    'Ad closed · Feedback received ✓',
                                    style: TextStyle(color: Color(0xFFF8FAFC), fontSize: 13, fontWeight: FontWeight.w600),
                                  ),
                                  const SizedBox(height: 12),
                                  GestureDetector(
                                    key: const Key('adsos_interstitial_feedback_done_close'),
                                    onTap: () {
                                      _timer?.cancel();
                                      _timer = null;
                                      setState(() => _dismissed = true);
                                      widget.onDismissed?.call();
                                    },
                                    child: Container(
                                      padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 10),
                                      decoration: BoxDecoration(
                                        color: Color(tokens.ctaBgColorArgb),
                                        borderRadius: BorderRadius.circular(999),
                                      ),
                                      child: Text(
                                        i18n['closeAd'] ?? 'Close',
                                        style: TextStyle(color: Color(tokens.ctaTextColorArgb), fontSize: 13, fontWeight: FontWeight.w700),
                                      ),
                                    ),
                                  ),
                                ],
                              )
                            : Wrap(
                                spacing: 8,
                                runSpacing: 8,
                                alignment: WrapAlignment.center,
                                children: [
                                  GestureDetector(
                                    onTap: () {
                                      _timer?.cancel();
                                      _timer = null;
                                      setState(() {
                                        _feedbackOpen = false;
                                        _feedbackSubmitted = true;
                                        _dismissed = true;
                                      });
                                      unawaited(widget.client.reportAdFeedback(
                                        decision: widget.decision,
                                        reasonCode: 'repetitive',
                                        action: 'mute',
                                      ).catchError((Object _) => 0));
                                      widget.onDismissed?.call();
                                    },
                                    child: Container(
                                      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 11),
                                      decoration: BoxDecoration(
                                        color: const Color(0x22FFFFFF),
                                        borderRadius: BorderRadius.circular(999),
                                      ),
                                      child: Text(
                                        i18n['muteAd'] ?? 'Mute ad',
                                        style: const TextStyle(color: Color(0xFFF8FAFC), fontSize: 12, fontWeight: FontWeight.w600),
                                      ),
                                    ),
                                  ),
                                  GestureDetector(
                                    onTap: () {
                                      _timer?.cancel();
                                      _timer = null;
                                      setState(() {
                                        _feedbackOpen = false;
                                        _feedbackSubmitted = true;
                                        _dismissed = true;
                                      });
                                      unawaited(widget.client.reportAdFeedback(
                                        decision: widget.decision,
                                        reasonCode: 'misleading',
                                        action: 'report',
                                      ).catchError((Object _) => 0));
                                      widget.onDismissed?.call();
                                    },
                                    child: Container(
                                      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 11),
                                      decoration: BoxDecoration(
                                        color: const Color(0x22FFFFFF),
                                        borderRadius: BorderRadius.circular(999),
                                      ),
                                      child: Text(
                                        i18n['reportOrMute'] ?? 'Report ad',
                                        style: const TextStyle(color: Color(0xFFF8FAFC), fontSize: 12, fontWeight: FontWeight.w600),
                                      ),
                                    ),
                                  ),
                                  GestureDetector(
                                    onTap: () => setState(() => _feedbackOpen = false),
                                    child: Container(
                                      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 11),
                                      decoration: BoxDecoration(
                                        color: Color(tokens.ctaBgColorArgb),
                                        borderRadius: BorderRadius.circular(999),
                                      ),
                                      child: Text(
                                        i18n['closeAd'] ?? 'Cancel',
                                        style: TextStyle(color: Color(tokens.ctaTextColorArgb), fontSize: 12, fontWeight: FontWeight.w600),
                                      ),
                                    ),
                                  ),
                                ],
                              ),
                      ),
                    ),
                  Positioned(
                    top: 8,
                    right: 8,
                    child: GestureDetector(
                      key: const Key('adsos_interstitial_close'),
                      behavior: HitTestBehavior.opaque,
                      onTap: _handleClose,
                      child: SizedBox(
                        width: 44,
                        height: 44,
                        child: CustomPaint(
                          painter: _CountdownRingPainter(
                            progress: progress,
                            trackColor: const Color(0x38FFFFFF),
                            arcColor: unlocked ? const Color(0xFF38BDF8) : const Color(0xFFF8FAFC),
                          ),
                          child: Center(
                            child: Container(
                              width: 34,
                              height: 34,
                              alignment: Alignment.center,
                              decoration: const BoxDecoration(
                                color: Color(0xCC0F172A),
                                shape: BoxShape.circle,
                              ),
                              child: Text(
                                unlocked ? '×' : '${_remainingCountdown}s',
                                style: TextStyle(
                                  color: const Color(0xFFF8FAFC),
                                  fontSize: unlocked ? 18 : 11.5,
                                  fontWeight: FontWeight.w700,
                                ),
                              ),
                            ),
                          ),
                        ),
                      ),
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
            ),
          ),
        ),
      ),
    );
  }
}
