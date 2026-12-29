import 'dart:async';
import 'dart:math' as math;
import 'package:flutter/widgets.dart';
import 'adsos.dart';

/// Reward payload delivered strictly once upon rewarded ad completion.
class AdsosRewardItem {
  final String type;
  final int amount;

  const AdsosRewardItem({this.type = 'coins', this.amount = 1});

  @override
  bool operator ==(Object other) =>
      identical(this, other) ||
      other is AdsosRewardItem && other.type == type && other.amount == amount;

  @override
  int get hashCode => Object.hash(type, amount);
}

/// Rewarded ad verification state machine (`watching -> verifying -> granted | rejected`).
enum AdsosRewardState { watching, verifying, granted, rejected }

/// AdsOS 4.1 Flutter commercial full-screen Rewarded Ad widget.
/// Features top-left dynamic reward capsule ("Watch Xs for Reward" -> golden "Reward Unlocked ✓"),
/// circular `44×44` mute toggle + `44×44` close button, branded post-play End-Card,
/// foreground pause via `WidgetsBindingObserver`, media-error gating, server verification,
/// and strict single-fire `onUserEarnedReward`.
/// Built exclusively with `package:flutter/widgets.dart` primitives (zero Material dependency).
class AdsosRewardedAd extends StatefulWidget {
  final AdsosClient client;
  final Map<String, dynamic> decision;
  final String locale;
  final int durationSeconds;
  final AdsosRewardItem? rewardItem;
  final bool? initiallyMuted;
  final bool darkMode;
  final bool verifyRewardWithServer;
  final void Function(AdsosRewardItem reward)? onUserEarnedReward;
  final void Function(String reason)? onRewardRejected;
  final void Function(Uri target)? onOpenLanding;
  final VoidCallback? onDismissed;
  final VoidCallback? onShown;

  const AdsosRewardedAd({
    super.key,
    required this.client,
    required this.decision,
    this.locale = 'en',
    this.durationSeconds = 15,
    this.rewardItem,
    this.initiallyMuted,
    this.darkMode = true,
    this.verifyRewardWithServer = true,
    this.onUserEarnedReward,
    this.onRewardRejected,
    this.onOpenLanding,
    this.onDismissed,
    this.onShown,
  });

  @override
  State<AdsosRewardedAd> createState() => _AdsosRewardedAdState();
}

class _AdsosRewardedAdState extends State<AdsosRewardedAd> with WidgetsBindingObserver {
  late int _totalSeconds;
  late int _remainingSeconds;
  late bool _muted;
  late AdsosRewardItem _resolvedReward;
  late bool _hasDecisionRewardPolicy;
  AdsosRewardState _rewardState = AdsosRewardState.watching;
  bool _rewardEarned = false;
  bool _mediaFailed = false;
  bool _appActive = true;
  bool _dismissed = false;
  bool _feedbackOpen = false;
  bool _feedbackSubmitted = false;
  Timer? _timer;
  DateTime? _shownAt;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    final zc = AdsosZoneControls.parse(widget.decision['zoneControls'] ?? widget.decision['zone_controls']);
    final rp = AdsosRewardPolicy.parse(widget.decision['rewardPolicy'] ?? widget.decision['reward_policy']);
    _hasDecisionRewardPolicy = rp != null;
    if (widget.rewardItem != null) {
      _resolvedReward = widget.rewardItem!;
    } else if (rp != null) {
      _resolvedReward = AdsosRewardItem(type: rp.rewardItem, amount: rp.rewardAmount);
    } else {
      _resolvedReward = const AdsosRewardItem();
    }
    _totalSeconds = math.max(1, widget.durationSeconds);
    _remainingSeconds = _totalSeconds;
    _muted = widget.initiallyMuted ?? (zc?.videoStartMuted ?? false);
    _shownAt = DateTime.now();

    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted) return;
      widget.onShown?.call();
      unawaited(
        widget.client.trackImpressionWithAnchor(widget.decision, rendered: true).then<void>((_) {}).catchError((Object _) {}),
      );
    });

    _timer = Timer.periodic(const Duration(seconds: 1), (Timer t) {
      if (!mounted) {
        t.cancel();
        return;
      }
      if (!_appActive || !widget.client.isForeground || _mediaFailed) {
        return;
      }
      var shouldVerify = false;
      setState(() {
        if (_remainingSeconds > 0) {
          _remainingSeconds -= 1;
        }
        if (_remainingSeconds <= 0) {
          t.cancel();
          _timer = null;
          if (!_rewardEarned && _rewardState == AdsosRewardState.watching) {
            if (widget.verifyRewardWithServer) {
              _rewardState = AdsosRewardState.verifying;
              shouldVerify = true;
            } else {
              _rewardState = AdsosRewardState.granted;
              _rewardEarned = true;
              shouldVerify = true;
            }
          }
        }
      });
      if (shouldVerify) {
        if (widget.verifyRewardWithServer) {
          unawaited(_verifyAndGrantReward());
        } else {
          unawaited(widget.client.trackRewardComplete(widget.decision).catchError((Object _) => <String, dynamic>{}));
          widget.onUserEarnedReward?.call(_resolvedReward);
        }
      }
    });
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    _appActive = state == AppLifecycleState.resumed;
  }

  void handleMediaError({bool posterOnly = false}) {
    if (_mediaFailed || _rewardEarned) return;
    _timer?.cancel();
    _timer = null;
    _verifyAttemptSeq++;
    _activeVerifyKey = null;
    setState(() {
      _mediaFailed = true;
      _rewardState = AdsosRewardState.rejected;
    });
    widget.onRewardRejected?.call(posterOnly ? 'poster_only' : 'media_error');
  }

  bool _verifying = false;
  int _verifyAttemptSeq = 0;
  final String _mountToken = 'mount_${DateTime.now().microsecondsSinceEpoch}';
  String? _activeVerifyKey;

  String _decisionRequestId() {
    final raw = widget.decision['requestId'] ?? widget.decision['request_id'];
    return raw == null ? '' : raw.toString().trim();
  }

  Future<void> _verifyAndGrantReward() async {
    if (_verifying || _dismissed || _mediaFailed || _rewardEarned) return;
    _verifying = true;
    final rawReqId = _decisionRequestId();
    final attemptSeq = ++_verifyAttemptSeq;
    final activeKey = rawReqId.isNotEmpty ? rawReqId : '${_mountToken}_$attemptSeq';
    _activeVerifyKey = activeKey;
    try {
      final res = await widget.client.trackRewardComplete(widget.decision);
      final reqMatches = rawReqId.isEmpty || _decisionRequestId() == rawReqId;
      if (!mounted || _dismissed || _mediaFailed || _rewardEarned || _activeVerifyKey != activeKey || !reqMatches) return;
      if (res['rewardClaimed'] == true) {
        setState(() {
          _rewardState = AdsosRewardState.granted;
          _rewardEarned = true;
        });
        widget.onUserEarnedReward?.call(_resolvedReward);
      } else {
        setState(() {
          _rewardState = AdsosRewardState.rejected;
        });
        widget.onRewardRejected?.call((res['rewardStatus'] as String?) ?? 'server_rejected');
      }
    } catch (_) {
      final reqMatches = rawReqId.isEmpty || _decisionRequestId() == rawReqId;
      if (!mounted || _dismissed || _mediaFailed || _rewardEarned || _activeVerifyKey != activeKey || !reqMatches) return;
      setState(() {
        _rewardState = AdsosRewardState.rejected;
      });
      widget.onRewardRejected?.call('network_error');
    } finally {
      if (_activeVerifyKey == activeKey) {
        _verifying = false;
      }
    }
  }

  void _toggleMute() {
    setState(() => _muted = !_muted);
  }

  void _handleClose() {
    if (_dismissed) return;
    _timer?.cancel();
    _timer = null;
    _verifyAttemptSeq++;
    _activeVerifyKey = null;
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
    _verifyAttemptSeq++;
    _activeVerifyKey = null;
    WidgetsBinding.instance.removeObserver(this);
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
    final imageUrl = ((widget.decision['imageUrl'] as String?) ?? '').trim();
    final videoUrl = ((widget.decision['videoUrl'] as String?) ?? '').trim();
    final isZh = widget.locale.toLowerCase().startsWith('zh');
    final rewardLabel = _hasDecisionRewardPolicy
        ? '+${_resolvedReward.amount} ${_resolvedReward.type}'
        : (isZh ? '奖励' : 'Reward');
    final comp = widget.decision['compliance'] as Map<String, dynamic>?;
    final i18n = AdsosClient.complianceI18nLabels[widget.locale] ?? AdsosClient.complianceI18nLabels['en']!;
    final rawAdLabel = (comp?['ad_label_text'] as String? ?? '').trim();
    final badgeLabel = rawAdLabel.isNotEmpty ? rawAdLabel : (i18n['adLabel'] ?? 'Ad');

    final sponsor = ((widget.decision['sponsor'] as String?) ?? '').trim().isNotEmpty
        ? (widget.decision['sponsor'] as String).trim()
        : (i18n['adLabel'] ?? 'Sponsored');
    final title = ((widget.decision['title'] as String?) ?? '').trim().isNotEmpty
        ? (widget.decision['title'] as String).trim()
        : (isZh ? '激励视频广告' : 'Rewarded Video');
    final body = ((widget.decision['body'] as String?) ?? '').trim().isNotEmpty
        ? (widget.decision['body'] as String).trim()
        : (isZh ? '观看完整广告即可领取专属奖励' : 'Watch through to unlock your in-app reward.');
    final cta = ((widget.decision['cta'] as String?) ?? '').trim().isNotEmpty
        ? (widget.decision['cta'] as String).trim()
        : tokens.ctaLabel;

    final unlocked = _rewardEarned || _rewardState == AdsosRewardState.granted;
    final capsuleLabel = _rewardState == AdsosRewardState.verifying
        ? (isZh ? '正在验证 $rewardLabel…' : 'Verifying $rewardLabel…')
        : (_rewardState == AdsosRewardState.rejected
            ? (isZh ? '$rewardLabel 不可用' : '$rewardLabel Unavailable')
            : (unlocked
                ? (isZh ? '$rewardLabel 已解锁 ✓' : '$rewardLabel Unlocked ✓')
                : (isZh ? '观看 ${_remainingSeconds}s 领 $rewardLabel' : 'Watch ${_remainingSeconds}s for $rewardLabel')));
    final progress = ((_totalSeconds - _remainingSeconds) / _totalSeconds).clamp(0.0, 1.0);

    return SizedBox.expand(
      child: Container(
        color: const Color(0xE6020617),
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
                          color: Color(0x73000000),
                          blurRadius: 34,
                          offset: Offset(0, 16),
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
                              // Constrained non-overlapping topbar: reward capsule (Flexible) + mute + close (44x44)
                              Container(
                                color: const Color(0xFF0F172A),
                                padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
                                child: Row(
                                  children: [
                                    Flexible(
                                      child: Container(
                                        key: const Key('adsos_rewarded_capsule'),
                                        padding: const EdgeInsets.symmetric(horizontal: 11, vertical: 6),
                                        decoration: BoxDecoration(
                                          color: unlocked ? const Color(0xFF10B981) : const Color(0xFFF59E0B),
                                          borderRadius: BorderRadius.circular(999),
                                        ),
                                        child: Text(
                                          capsuleLabel,
                                          maxLines: 1,
                                          overflow: TextOverflow.ellipsis,
                                          style: TextStyle(
                                            color: unlocked ? const Color(0xFF052E16) : const Color(0xFF0F172A),
                                            fontSize: 11.5,
                                            fontWeight: FontWeight.w800,
                                            fontFamily: ff,
                                          ),
                                        ),
                                      ),
                                    ),
                                    const SizedBox(width: 6),
                                    GestureDetector(
                                      key: const Key('adsos_rewarded_mute'),
                                      behavior: HitTestBehavior.opaque,
                                      onTap: _toggleMute,
                                      child: SizedBox(
                                        width: 44,
                                        height: 44,
                                        child: Center(
                                          child: Container(
                                            width: 34,
                                            height: 34,
                                            alignment: Alignment.center,
                                            decoration: BoxDecoration(
                                              color: const Color(0xCC1E293B),
                                              shape: BoxShape.circle,
                                              border: Border.all(color: const Color(0x33FFFFFF), width: 1),
                                            ),
                                            child: Text(
                                              _muted ? '🔇' : '🔊',
                                              style: const TextStyle(fontSize: 14),
                                            ),
                                          ),
                                        ),
                                      ),
                                    ),
                                    GestureDetector(
                                      key: const Key('adsos_rewarded_close'),
                                      behavior: HitTestBehavior.opaque,
                                      onTap: _handleClose,
                                      child: SizedBox(
                                        width: 44,
                                        height: 44,
                                        child: Center(
                                          child: Container(
                                            width: 34,
                                            height: 34,
                                            alignment: Alignment.center,
                                            decoration: BoxDecoration(
                                              color: const Color(0xCC1E293B),
                                              shape: BoxShape.circle,
                                              border: Border.all(color: const Color(0x33FFFFFF), width: 1),
                                            ),
                                            child: const Text(
                                              '×',
                                              style: TextStyle(
                                                color: Color(0xFFF8FAFC),
                                                fontSize: 18,
                                                fontWeight: FontWeight.w700,
                                              ),
                                            ),
                                          ),
                                        ),
                                      ),
                                    ),
                                  ],
                                ),
                              ),
                              if (!unlocked)
                                Container(
                                  height: 224,
                                  color: const Color(0xFF020617),
                                  child: Stack(
                                    children: [
                                      Positioned.fill(
                                        child: imageUrl.isNotEmpty
                                            ? Image.network(
                                                imageUrl,
                                                fit: BoxFit.contain,
                                                width: double.infinity,
                                                height: 224,
                                                errorBuilder: (_, __, ___) {
                                                  WidgetsBinding.instance.addPostFrameCallback((_) {
                                                    handleMediaError(posterOnly: false);
                                                  });
                                                  return Center(
                                                    child: Padding(
                                                      padding: const EdgeInsets.symmetric(horizontal: 20),
                                                      child: Text(
                                                        title,
                                                        textAlign: TextAlign.center,
                                                        maxLines: 2,
                                                        overflow: TextOverflow.ellipsis,
                                                        style: TextStyle(
                                                          color: const Color(0xFFF8FAFC),
                                                          fontSize: 16,
                                                          fontWeight: FontWeight.w700,
                                                          fontFamily: ff,
                                                        ),
                                                      ),
                                                    ),
                                                  );
                                                },
                                              )
                                            : Center(
                                                child: Padding(
                                                  padding: const EdgeInsets.symmetric(horizontal: 20),
                                                  child: Column(
                                                    mainAxisSize: MainAxisSize.min,
                                                    children: [
                                                      Text(
                                                        title,
                                                        textAlign: TextAlign.center,
                                                        maxLines: 2,
                                                        overflow: TextOverflow.ellipsis,
                                                        style: TextStyle(
                                                          color: const Color(0xFFF8FAFC),
                                                          fontSize: 17,
                                                          fontWeight: FontWeight.w700,
                                                          fontFamily: ff,
                                                        ),
                                                      ),
                                                      const SizedBox(height: 6),
                                                      Text(
                                                        videoUrl.isNotEmpty
                                                            ? (_muted ? (isZh ? '视频静音播放中' : 'Video muted') : (isZh ? '视频播放中' : 'Video playing'))
                                                            : (_muted ? 'Audio muted' : 'Audio playing'),
                                                        key: const Key('adsos_rewarded_audio_state'),
                                                        style: TextStyle(
                                                          color: const Color(0xFFCBD5E1),
                                                          fontSize: 11.5,
                                                          fontFamily: ff,
                                                        ),
                                                      ),
                                                    ],
                                                  ),
                                                ),
                                              ),
                                      ),
                                      if (imageUrl.isNotEmpty)
                                        Positioned(
                                          right: 10,
                                          bottom: 12,
                                          child: Container(
                                            padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                                            decoration: BoxDecoration(
                                              color: const Color(0xCC0F172A),
                                              borderRadius: BorderRadius.circular(999),
                                            ),
                                            child: Text(
                                              _muted ? 'Audio muted' : 'Audio playing',
                                              key: const Key('adsos_rewarded_audio_state'),
                                              style: TextStyle(
                                                color: const Color(0xFFE2E8F0),
                                                fontSize: 10.5,
                                                fontWeight: FontWeight.w600,
                                                fontFamily: ff,
                                              ),
                                            ),
                                          ),
                                        ),
                                      Positioned(
                                        left: 0,
                                        right: 0,
                                        bottom: 0,
                                        child: Container(
                                          height: 4,
                                          color: const Color(0x2EFFFFFF),
                                          alignment: Alignment.centerLeft,
                                          child: FractionallySizedBox(
                                            widthFactor: progress,
                                            child: Container(color: const Color(0xFFF59E0B)),
                                          ),
                                        ),
                                      ),
                                    ],
                                  ),
                                ),
                              Padding(
                                key: unlocked ? const Key('adsos_rewarded_endcard') : const Key('adsos_rewarded_footer'),
                                padding: const EdgeInsets.fromLTRB(18, 16, 18, 36),
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.stretch,
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              if (unlocked) ...[
                                Align(
                                  alignment: Alignment.centerLeft,
                                  child: Container(
                                    padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                                    decoration: BoxDecoration(
                                      color: const Color(0xFF047857),
                                      borderRadius: BorderRadius.circular(999),
                                      border: Border.all(color: const Color(0xFF34D399), width: 1),
                                    ),
                                    child: Text(
                                      '+${_resolvedReward.amount} ${_resolvedReward.type}',
                                      style: const TextStyle(
                                        color: Color(0xFFFFFFFF),
                                        fontSize: 12,
                                        fontWeight: FontWeight.w700,
                                      ),
                                    ),
                                  ),
                                ),
                                const SizedBox(height: 10),
                              ],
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
                              const SizedBox(height: 4),
                              Text(
                                title,
                                maxLines: 2,
                                overflow: TextOverflow.ellipsis,
                                style: TextStyle(
                                  color: Color(tokens.textColorArgb),
                                  fontSize: 18,
                                  fontWeight: FontWeight.w700,
                                ),
                              ),
                              const SizedBox(height: 6),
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
                                    key: const Key('adsos_rewarded_promo'),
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
                              const SizedBox(height: 14),
                              GestureDetector(
                                key: const Key('adsos_rewarded_cta'),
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
                    left: 12,
                    bottom: 8,
                    child: GestureDetector(
                      key: const Key('adsos_rewarded_adchoices'),
                      onTap: () => setState(() => _feedbackOpen = !_feedbackOpen),
                      child: Container(
                        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                        decoration: BoxDecoration(
                          color: Color(tokens.badgeBgColorArgb),
                          borderRadius: BorderRadius.circular(999),
                        ),
                        child: Text(
                          '$badgeLabel · ⓘ',
                          style: TextStyle(
                            color: Color(tokens.badgeTextColorArgb),
                            fontSize: 10,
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
                        key: const Key('adsos_rewarded_feedback_overlay'),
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
                                    key: const Key('adsos_rewarded_feedback_done_close'),
                                    onTap: _handleClose,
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
                                      _verifyAttemptSeq++;
                                      _activeVerifyKey = null;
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
                                      _verifyAttemptSeq++;
                                      _activeVerifyKey = null;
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
