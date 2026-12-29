import React, { useEffect, useRef, useState } from 'react';
import { AppState, Image, Linking, Modal, Pressable, SafeAreaView, ScrollView, Text, View, useColorScheme } from 'react-native';
import {
  AdsosRnConfig,
  COMPLIANCE_I18N_LABELS,
  Decision,
  recordCreativeClickHide,
  reportAdFeedback,
  resolveDualTrackClick,
  resolveRewardDisplay,
  resolveSafeLanding,
  resolveStyleTokens,
  resolveZoneControls,
  trackClick,
  trackImpression,
  trackVastCompleteWithResult,
} from './index';

export type RewardedState = 'watching' | 'verifying' | 'granted' | 'rejected';

export interface RewardGrantPayload {
  amount: number;
  label: string;
}

export interface AdsosRewardedModalProps {
  visible: boolean;
  decision: Decision | null;
  config?: AdsosRnConfig;
  locale?: string;
  durationSec?: number;
  rewardAmount?: number;
  rewardLabel?: string;
  inline?: boolean;
  initialCompleted?: boolean;
  onUserEarnedReward?: (decision: Decision, reward: RewardGrantPayload) => void;
  onRewardRejected?: (decision: Decision, reason: string) => void;
  onClose?: (completed: boolean) => void;
  onOpenLanding?: (url: string) => void;
  onReportFeedback?: (decision: Decision, reasonCode: string, action: string) => void;
}

/**
 * AdsOS 4.1 React Native commercial rewarded ad modal (RN + RN-Web compatible).
 * Features frosted dark backdrop, golden reward countdown capsule -> "Reward Unlocked ✓",
 * 44x44 circular close button, post-view End-Card, and onUserEarnedReward callback.
 */
export function AdsosRewardedModal(props: AdsosRewardedModalProps) {
  const {
    visible,
    decision,
    config,
    locale = 'en',
    durationSec = 15,
    rewardAmount = 100,
    rewardLabel = 'Coins',
    inline = false,
    initialCompleted = false,
    onUserEarnedReward,
    onRewardRejected,
    onClose,
    onOpenLanding,
    onReportFeedback,
  } = props;

  const totalSec = Math.max(1, Math.floor(decision?.durationSec ?? durationSec));
  const [remaining, setRemaining] = useState(initialCompleted ? 0 : totalSec);
  const [rewardState, setRewardState] = useState<RewardedState>(initialCompleted ? 'granted' : 'watching');
  const [unlocked, setUnlocked] = useState(initialCompleted);
  const [muted, setMuted] = useState(true);
  const [showFeedback, setShowFeedback] = useState(false);
  const systemScheme = typeof useColorScheme === 'function' ? useColorScheme() : 'light';
  const rewardSentRef = useRef(false);
  const appActiveRef = useRef(true);
  const mediaFailedRef = useRef(false);
  // Gate media readiness strictly on imageUrl (when only videoUrl is present without native Video player,
  // do NOT deadlock countdown waiting for an unmounted <Image onLoad>!).
  const mediaReadyRef = useRef(Boolean(!decision?.imageUrl));
  const activeEffectRef = useRef(true);
  const activeRequestIdRef = useRef<string | undefined>(decision?.requestId);

  const verifyAndGrantReward = async (current: Decision) => {
    if (rewardSentRef.current || mediaFailedRef.current || !activeEffectRef.current) return;
    rewardSentRef.current = true;
    const reqId = current.requestId;
    setRemaining(0);
    if (config) {
      setRewardState('verifying');
      try {
        const eventType = current.videoUrl ? 'vast_complete' : 'reward_complete';
        const res = await trackVastCompleteWithResult(config, current, 10000, eventType);
        if (!activeEffectRef.current || mediaFailedRef.current || activeRequestIdRef.current !== reqId) return;
        if (!res.rewardClaimed) {
          setRewardState('rejected');
          setUnlocked(false);
          onRewardRejected?.(current, res.rewardStatus || `http_${res.status}`);
          return;
        }
      } catch (_) {
        if (!activeEffectRef.current || mediaFailedRef.current || activeRequestIdRef.current !== reqId) return;
        setRewardState('rejected');
        setUnlocked(false);
        onRewardRejected?.(current, 'network_error');
        return;
      }
    }
    if (!activeEffectRef.current || mediaFailedRef.current || activeRequestIdRef.current !== reqId) return;
    setRewardState('granted');
    setUnlocked(true);
    const rp = resolveRewardDisplay(current, locale);
    onUserEarnedReward?.(current, {
      amount: rp.hasPolicy && rp.rewardAmount > 0 ? rp.rewardAmount : (current.rewardAmount ?? rewardAmount),
      label: rp.hasPolicy && rp.rewardItem ? rp.rewardItem : (current.rewardLabel ?? rewardLabel),
    });
  };

  useEffect(() => {
    if (!visible || !decision) {
      activeEffectRef.current = false;
      return;
    }
    activeEffectRef.current = true;
    activeRequestIdRef.current = decision.requestId;
    rewardSentRef.current = false;
    mediaFailedRef.current = false;
    mediaReadyRef.current = Boolean(!decision.imageUrl);
    appActiveRef.current = !AppState || !AppState.currentState || AppState.currentState === 'active';
    const zcInit = resolveZoneControls(decision);
    setMuted(zcInit.videoStartMuted != null ? Boolean(zcInit.videoStartMuted) : true);
    setShowFeedback(false);
    if (config) {
      void trackImpression(config, decision, true);
    }
    if (initialCompleted) {
      void verifyAndGrantReward(decision);
      return () => {
        activeEffectRef.current = false;
      };
    }
    const sec = Math.max(1, Math.floor(decision.durationSec ?? durationSec));
    setRemaining(sec);
    setRewardState('watching');
    setUnlocked(false);
    const sub = AppState && typeof AppState.addEventListener === 'function'
      ? AppState.addEventListener('change', (nextState: string) => {
          appActiveRef.current = nextState === 'active';
        })
      : null;
    const id = setInterval(() => {
      if (!activeEffectRef.current || !appActiveRef.current || mediaFailedRef.current || !mediaReadyRef.current) return;
      setRemaining((prev) => {
        if (prev <= 1) {
          clearInterval(id);
          void verifyAndGrantReward(decision);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => {
      activeEffectRef.current = false;
      clearInterval(id);
      sub?.remove?.();
    };
  }, [visible, decision?.requestId, durationSec, initialCompleted, config]);

  if (!visible || !decision) return null;

  const zc = resolveZoneControls(decision);
  const tokens = resolveStyleTokens(decision.style, { theme: systemScheme === 'dark' ? 'dark' : 'light', zoneControls: zc });
  const fontStyle = tokens.fontFamily ? { fontFamily: tokens.fontFamily } : {};
  const i18n = COMPLIANCE_I18N_LABELS[locale] || COMPLIANCE_I18N_LABELS.en;
  const isZh = locale.startsWith('zh');
  const adBadgeText = decision.compliance?.ad_label_text || i18n.adLabel;
  const sponsorName = decision.sponsor || decision.sponsorName || decision.brandName || i18n.adLabel;
  const initials = sponsorName.replace(/[^A-Za-z0-9\u4e00-\u9fff]/g, '').slice(0, 2).toUpperCase() || 'AD';
  const ctaText = decision.cta || (isZh ? '立即领取' : 'Install & Claim');
  const promoCode = String(decision.promoCode || decision.promo_code || '').trim().slice(0, 40);
  const oneClickClose = Boolean(decision.compliance?.one_click_close_required === true);
  // NEVER trap the user in the modal when reward is rejected or media failed!
  const canClose = unlocked || rewardState === 'rejected' || oneClickClose;
  const progressPct = Math.max(0, Math.min(100, ((totalSec - remaining) / totalSec) * 100));
  const rp = resolveRewardDisplay(decision, locale);
  const capsuleText = rewardState === 'verifying'
    ? (isZh ? '奖励验证中…' : 'Verifying reward…')
    : (rewardState === 'rejected'
        ? (isZh ? '奖励未发放' : 'Reward unavailable')
        : (unlocked ? rp.formatUnlocked() : rp.formatWatching(remaining)));

  const handleCtaPress = () => {
    const clickPlan = resolveDualTrackClick(decision);
    if (config && (!clickPlan || clickPlan.shouldPostAsyncClick)) {
      void trackClick(config, decision, { visibleRatioBps: 10000, pageVisible: true });
    }
    const target = clickPlan ? clickPlan.url : resolveSafeLanding(decision);
    if (recordCreativeClickHide(decision)) {
      onClose?.(unlocked);
    }
    if (!target) return;
    if (onOpenLanding) onOpenLanding(target);
    else void Linking.openURL(target);
  };

  const handleClosePress = () => {
    if (!canClose) return;
    onClose?.(unlocked);
  };

  const handleReport = (reasonCode: 'misleading' | 'repetitive', action: 'report' | 'mute') => {
    setShowFeedback(false);
    if (config) {
      void reportAdFeedback(config, { decision, reasonCode, action });
    }
    onReportFeedback?.(decision, reasonCode, action);
    onClose?.(unlocked);
  };

  const content = (
    <SafeAreaView
      testID="adsos-rewarded-backdrop"
      style={{
        flex: 1,
        width: '100%',
        height: '100%',
        backgroundColor: 'rgba(2, 6, 23, 0.86)',
      }}
    >
      <ScrollView
        contentContainerStyle={{
          flexGrow: 1,
          justifyContent: 'center',
          alignItems: 'center',
          padding: 20,
        }}
      >
      <View
        testID="adsos-rewarded-card"
        style={{
          position: 'relative',
          width: '100%',
          maxWidth: 360,
          borderRadius: Math.max(14, tokens.borderRadiusNum),
          backgroundColor: tokens.surfaceColor,
          borderColor: tokens.borderColor,
          borderWidth: 1,
          overflow: 'hidden',
        }}
      >
        {/* Top bar: Reward capsule (gold->green) + mute + AdChoices + 44x44 circular close */}
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            paddingHorizontal: 12,
            paddingVertical: 10,
            backgroundColor: '#0f172a',
            gap: 8,
          }}
        >
          <View
            testID="adsos-rewarded-capsule"
            style={{
              backgroundColor: unlocked ? '#047857' : tokens.rewardBg,
              paddingHorizontal: 10,
              paddingVertical: 6,
              borderRadius: 999,
              flexShrink: 1,
              minWidth: 0,
            }}
          >
            <Text numberOfLines={1} style={[{ color: unlocked ? '#ffffff' : tokens.rewardText, fontSize: 12, fontWeight: '800' }, fontStyle]}>{capsuleText}</Text>
          </View>

          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 0 }}>
            <Pressable
              onPress={() => setMuted((m) => !m)}
              testID="adsos-rewarded-mute"
              accessibilityRole="button"
              accessibilityLabel={muted ? 'Unmute audio' : 'Mute audio'}
              hitSlop={{ top: 4, bottom: 4, left: 4, right: 4 }}
              style={{
                width: 44,
                height: 44,
                borderRadius: 22,
                minWidth: 44,
                minHeight: 44,
                flexShrink: 0,
                backgroundColor: 'rgba(30, 41, 59, 0.92)',
                borderWidth: 1,
                borderColor: 'rgba(255, 255, 255, 0.25)',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Text style={{ color: '#f8fafc', fontSize: 13 }}>{muted ? '🔇' : '🔊'}</Text>
            </Pressable>
            <Pressable
              onPress={() => setShowFeedback((v) => !v)}
              testID="adsos-rewarded-adchoices"
              style={{
                paddingHorizontal: 8,
                paddingVertical: 4,
                borderRadius: 999,
                flexShrink: 0,
                backgroundColor: tokens.badgeBg,
              }}
            >
              <Text style={[{ color: tokens.badgeText, fontSize: 10, fontWeight: '600' }, fontStyle]}>{`${adBadgeText} · ⓘ`}</Text>
            </Pressable>
            {canClose ? (
              <Pressable
                onPress={handleClosePress}
                testID="adsos-rewarded-close"
                accessibilityRole="button"
                accessibilityLabel="Close rewarded ad"
                style={{
                  width: 44,
                  height: 44,
                  borderRadius: 22,
                  minWidth: 44,
                  minHeight: 44,
                  flexShrink: 0,
                  backgroundColor: 'rgba(30, 41, 59, 0.95)',
                  borderWidth: 1.5,
                  borderColor: 'rgba(255, 255, 255, 0.35)',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Text style={{ color: '#ffffff', fontSize: 22, fontWeight: '700', lineHeight: 24 }}>×</Text>
              </Pressable>
            ) : (
              <View
                testID="adsos-rewarded-countdown"
                style={{
                  width: 44,
                  height: 44,
                  borderRadius: 22,
                  minWidth: 44,
                  minHeight: 44,
                  flexShrink: 0,
                  backgroundColor: 'rgba(30, 41, 59, 0.95)',
                  borderWidth: 2,
                  borderColor: tokens.rewardBg,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Text style={{ color: '#f8fafc', fontSize: 12, fontWeight: '800' }}>{`${remaining}s`}</Text>
              </View>
            )}
          </View>
        </View>

        {/* Post-view End-Card once unlocked, or active creative stage while watching */}
        {unlocked ? (
          <View
            testID="adsos-rewarded-endcard"
            style={{
              padding: 24,
              alignItems: 'center',
              gap: 12,
              backgroundColor: tokens.surfaceColor,
            }}
          >
            {decision.iconUrl || decision.imageUrl ? (
              <Image
                source={{ uri: decision.iconUrl || decision.imageUrl }}
                style={{ width: 72, height: 72, borderRadius: 18, backgroundColor: tokens.theme === 'dark' ? '#0f172a' : '#f1f5f9' }}
                resizeMode={decision.iconUrl ? 'cover' : 'contain'}
              />
            ) : (
              <View
                style={{
                  width: 72,
                  height: 72,
                  borderRadius: 18,
                  backgroundColor: tokens.ctaBg,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Text style={[{ color: tokens.ctaText, fontSize: 24, fontWeight: '800' }, fontStyle]}>{initials}</Text>
              </View>
            )}
            <Text style={[{ color: tokens.textColor, fontSize: 18, fontWeight: '800', textAlign: 'center' }, fontStyle]}>
              {decision.title || sponsorName}
            </Text>
            <Text style={[{ color: tokens.mutedColor, fontSize: 13, textAlign: 'center', lineHeight: 19 }, fontStyle]}>
              {decision.body || sponsorName}
            </Text>
            {Boolean(promoCode) && (
              <View
                testID="adsos-promo-code-pill"
                style={{
                  backgroundColor: '#fef3c7',
                  borderColor: '#d97706',
                  borderWidth: 1,
                  paddingHorizontal: 10,
                  paddingVertical: 4,
                  borderRadius: 999,
                }}
              >
                <Text style={{ color: '#0f172a', fontSize: 11, fontWeight: '800' }}>{`Code: ${promoCode}`}</Text>
              </View>
            )}
            <Pressable
              onPress={handleCtaPress}
              testID="adsos-rewarded-cta"
              style={{
                width: '100%',
                backgroundColor: tokens.ctaBg,
                paddingVertical: 12,
                paddingHorizontal: 18,
                borderRadius: 999,
                alignItems: 'center',
                justifyContent: 'center',
                marginTop: 4,
              }}
            >
              <Text style={[{ color: tokens.ctaText, fontSize: 14, fontWeight: '700' }, fontStyle]}>{ctaText}</Text>
            </Pressable>
          </View>
        ) : (
          <View>
            <View style={{ width: '100%', height: 210, backgroundColor: '#020617', justifyContent: 'center', alignItems: 'center', position: 'relative' }}>
              {decision.imageUrl ? (
                <Image
                  source={{ uri: decision.imageUrl }}
                  style={{ width: '100%', height: 210 }}
                  resizeMode="contain"
                  onLoad={() => { mediaReadyRef.current = true; }}
                  onError={() => {
                    mediaFailedRef.current = true;
                    mediaReadyRef.current = false;
                    setRewardState('rejected');
                    onRewardRejected?.(decision, 'media_error');
                  }}
                />
              ) : (
                <Text style={[{ color: '#f8fafc', fontSize: 16, fontWeight: '700', paddingHorizontal: 16, textAlign: 'center' }, fontStyle]}>
                  {decision.title || sponsorName}
                </Text>
              )}
              <View style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 4, backgroundColor: 'rgba(255,255,255,0.22)' }}>
                <View style={{ height: 4, width: `${progressPct.toFixed(1)}%` as `${number}%`, backgroundColor: '#f59e0b' }} />
              </View>
            </View>
            <View style={{ padding: 14, gap: 10 }}>
              <Text style={[{ color: tokens.textColor, fontSize: 15, fontWeight: '700' }, fontStyle]}>
                {decision.title || sponsorName}
              </Text>
              <Pressable
                onPress={handleCtaPress}
                style={{
                  width: '100%',
                  backgroundColor: tokens.ctaBg,
                  paddingVertical: 10,
                  borderRadius: 999,
                  alignItems: 'center',
                }}
              >
                <Text style={[{ color: tokens.ctaText, fontSize: 13, fontWeight: '700' }, fontStyle]}>{ctaText}</Text>
              </Pressable>
            </View>
          </View>
        )}

        {showFeedback && (
          <View
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              right: 0,
              bottom: 0,
              zIndex: 30,
              backgroundColor: 'rgba(15, 23, 42, 0.90)',
              justifyContent: 'center',
              alignItems: 'center',
              padding: 16,
            }}
          >
            <View style={{ width: '100%', backgroundColor: tokens.surfaceColor, borderColor: tokens.borderColor, borderWidth: 1, borderRadius: 12, padding: 14, gap: 10 }}>
              <Text style={[{ color: tokens.textColor, fontSize: 13, fontWeight: '700' }, fontStyle]}>{`${adBadgeText} · ${i18n.reportOrMute}`}</Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                <Pressable onPress={() => handleReport('misleading', 'report')} style={{ backgroundColor: tokens.bgColor, borderColor: tokens.borderColor, borderWidth: 1, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8 }}>
                  <Text style={[{ color: tokens.textColor, fontSize: 12, fontWeight: '600' }, fontStyle]}>{i18n.reportOrMute}</Text>
                </Pressable>
                <Pressable onPress={() => handleReport('repetitive', 'mute')} style={{ backgroundColor: tokens.bgColor, borderColor: tokens.borderColor, borderWidth: 1, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8 }}>
                  <Text style={[{ color: tokens.textColor, fontSize: 12, fontWeight: '600' }, fontStyle]}>{i18n.closeAd}</Text>
                </Pressable>
                <Pressable onPress={() => setShowFeedback(false)} style={{ backgroundColor: tokens.ctaBg, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8 }}>
                  <Text style={[{ color: tokens.ctaText, fontSize: 12, fontWeight: '700' }, fontStyle]}>✕</Text>
                </Pressable>
              </View>
            </View>
          </View>
        )}
      </View>
      </ScrollView>
    </SafeAreaView>
  );

  if (inline || typeof Modal === 'undefined') {
    return content;
  }

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={handleClosePress}>
      {content}
    </Modal>
  );
}
