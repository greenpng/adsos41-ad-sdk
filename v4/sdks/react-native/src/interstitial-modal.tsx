import React, { useEffect, useRef, useState } from 'react';
import { Image, Linking, Modal, Pressable, SafeAreaView, ScrollView, Text, View, useColorScheme } from 'react-native';
import {
  AdsosRnConfig,
  COMPLIANCE_I18N_LABELS,
  Decision,
  recordCreativeClickHide,
  releaseOnNoRender,
  reportAdFeedback,
  resolveDualTrackClick,
  resolveSafeLanding,
  resolveStyleTokens,
  resolveZoneControls,
  trackClick,
  trackImpression,
} from './index';

export interface AdsosInterstitialModalProps {
  visible: boolean;
  decision: Decision | null;
  config?: AdsosRnConfig;
  locale?: string;
  countdownSec?: number;
  inline?: boolean;
  onClose?: () => void;
  onOpenLanding?: (url: string) => void;
  onReportFeedback?: (decision: Decision, reasonCode: string, action: string) => void;
}

/**
 * AdsOS 4.1 React Native commercial interstitial modal (RN + RN-Web compatible).
 * Features frosted dark backdrop, rounded card, L1 tokens, countdown -> 44x44 circular close button.
 */
export function AdsosInterstitialModal(props: AdsosInterstitialModalProps) {
  const {
    visible,
    decision,
    config,
    locale = 'en',
    countdownSec = 5,
    inline = false,
    onClose,
    onOpenLanding,
    onReportFeedback,
  } = props;

  const zc = resolveZoneControls(decision);
  const oneClickClose = Boolean(decision?.compliance?.one_click_close_required === true);
  const initialSec = oneClickClose ? 0 : Math.max(0, Math.floor(zc.closeDelaySec ?? decision?.countdownSec ?? countdownSec));
  const [remaining, setRemaining] = useState(initialSec);
  const [showFeedback, setShowFeedback] = useState(false);
  const renderedRef = useRef(false);
  const systemScheme = typeof useColorScheme === 'function' ? useColorScheme() : 'light';

  const emitImpression = () => {
    if (renderedRef.current || !decision) return;
    renderedRef.current = true;
    if (config) {
      void trackImpression(config, decision, true);
    }
  };

  useEffect(() => {
    if (!visible || !decision) return;
    renderedRef.current = false;
    const zcNow = resolveZoneControls(decision);
    const reqImmediateClose = Boolean(decision.compliance?.one_click_close_required === true);
    const sec = reqImmediateClose ? 0 : Math.max(0, Math.floor(zcNow.closeDelaySec ?? decision.countdownSec ?? countdownSec));
    setRemaining(sec);
    setShowFeedback(false);
    // Gate impression on <Image onLoad> when imageUrl is present so broken image renders release instead of billing.
    if (!decision.imageUrl) {
      emitImpression();
    }
    if (sec <= 0) return;
    const id = setInterval(() => {
      setRemaining((prev) => {
        if (prev <= 1) {
          clearInterval(id);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(id);
  }, [visible, decision?.requestId, countdownSec, config]);

  if (!visible || !decision) return null;

  const tokens = resolveStyleTokens(decision.style, { theme: systemScheme === 'dark' ? 'dark' : 'light', zoneControls: zc });
  const fontStyle = tokens.fontFamily ? { fontFamily: tokens.fontFamily } : {};
  const i18n = COMPLIANCE_I18N_LABELS[locale] || COMPLIANCE_I18N_LABELS.en;
  const adBadgeText = decision.compliance?.ad_label_text || i18n.adLabel;
  const sponsorName = decision.sponsor || decision.sponsorName || decision.brandName || i18n.adLabel;
  const initials = sponsorName.replace(/[^A-Za-z0-9\u4e00-\u9fff]/g, '').slice(0, 2).toUpperCase() || 'AD';
  const ctaText = decision.cta || (locale.startsWith('zh') ? '立即了解' : 'Learn More');
  const promoCode = String(decision.promoCode || decision.promo_code || '').trim().slice(0, 40);
  const canClose = oneClickClose || remaining <= 0;

  const handleCtaPress = () => {
    const clickPlan = resolveDualTrackClick(decision);
    if (config && (!clickPlan || clickPlan.shouldPostAsyncClick)) {
      void trackClick(config, decision, { visibleRatioBps: 10000, pageVisible: true });
    }
    const target = clickPlan ? clickPlan.url : resolveSafeLanding(decision);
    if (recordCreativeClickHide(decision)) {
      onClose?.();
    }
    if (!target) return;
    if (onOpenLanding) onOpenLanding(target);
    else void Linking.openURL(target);
  };

  const handleClosePress = () => {
    if (!canClose) return;
    onClose?.();
  };

  const handleReport = (reasonCode: 'misleading' | 'repetitive', action: 'report' | 'mute') => {
    setShowFeedback(false);
    if (config) {
      void reportAdFeedback(config, { decision, reasonCode, action });
    }
    onReportFeedback?.(decision, reasonCode, action);
    onClose?.();
  };

  const heroAspectRatio =
    decision.width && decision.height && decision.width > 0 && decision.height > 0
      ? decision.width / decision.height
      : 1.2;

  const content = (
    <SafeAreaView
      testID="adsos-interstitial-backdrop"
      style={{
        flex: 1,
        width: '100%',
        height: '100%',
        backgroundColor: 'rgba(2, 6, 23, 0.84)',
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
        testID="adsos-interstitial-card"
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
        {/* Dedicated dark topbar holding AdChoices left and countdown/44x44 close right (0px overlay on creative) */}
        <View
          testID="adsos-interstitial-topbar"
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            paddingHorizontal: 12,
            paddingVertical: 8,
            backgroundColor: '#0f172a',
            borderBottomWidth: 1,
            borderBottomColor: 'rgba(255, 255, 255, 0.12)',
          }}
        >
          <Pressable
            onPress={() => setShowFeedback((v) => !v)}
            testID="adsos-interstitial-adchoices"
            style={{
              paddingHorizontal: 8,
              paddingVertical: 4,
              borderRadius: 999,
              backgroundColor: tokens.badgeBg,
            }}
          >
            <Text style={{ color: tokens.badgeText, fontSize: 11, fontWeight: '600' }}>{`${adBadgeText} · ⓘ`}</Text>
          </Pressable>

          {canClose ? (
            <Pressable
              onPress={handleClosePress}
              testID="adsos-interstitial-close"
              accessibilityRole="button"
              accessibilityLabel="Close interstitial ad"
              style={{
                width: 44,
                height: 44,
                borderRadius: 22,
                minWidth: 44,
                minHeight: 44,
                flexShrink: 0,
                backgroundColor: 'rgba(255, 255, 255, 0.14)',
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
              testID="adsos-interstitial-countdown"
              style={{
                width: 44,
                height: 44,
                borderRadius: 22,
                minWidth: 44,
                minHeight: 44,
                flexShrink: 0,
                backgroundColor: 'rgba(15, 23, 42, 0.88)',
                borderWidth: 2,
                borderColor: '#f8fafc',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Text style={{ color: '#f8fafc', fontSize: 13, fontWeight: '800' }}>{`${remaining}s`}</Text>
            </View>
          )}
        </View>

        <View
          style={{
            position: 'relative',
            width: '100%',
            aspectRatio: heroAspectRatio,
            maxHeight: 300,
            backgroundColor: '#0f172a',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          {decision.imageUrl ? (
            <Image
              source={{ uri: decision.imageUrl }}
              style={{ width: '100%', height: '100%' }}
              resizeMode="contain"
              onLoad={emitImpression}
              onError={() => {
                if (config && !renderedRef.current) void releaseOnNoRender(config, decision, 'asset_load_error');
              }}
            />
          ) : (
            <View style={{ width: '100%', height: 180, alignItems: 'center', justifyContent: 'center', padding: 16 }}>
              <Text style={[{ color: '#f8fafc', fontSize: 18, fontWeight: '800', textAlign: 'center' }, fontStyle]}>
                {decision.title || sponsorName}
              </Text>
            </View>
          )}
        </View>

        <View style={{ padding: 16, gap: 10 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            {decision.iconUrl ? (
              <Image source={{ uri: decision.iconUrl }} style={{ width: 40, height: 40, borderRadius: 20 }} resizeMode="cover" />
            ) : (
              <View
                style={{
                  width: 40,
                  height: 40,
                  borderRadius: 20,
                  backgroundColor: tokens.ctaBg,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Text style={{ color: tokens.ctaText, fontSize: 14, fontWeight: '800' }}>{initials}</Text>
              </View>
            )}
            <View style={{ flex: 1 }}>
              <Text numberOfLines={2} style={{ color: tokens.textColor, fontSize: 16, fontWeight: '700' }}>
                {decision.title || sponsorName}
              </Text>
              <Text numberOfLines={1} style={{ color: tokens.mutedColor, fontSize: 12 }}>
                {sponsorName}
              </Text>
            </View>
          </View>
          {Boolean(decision.body) && (
            <Text numberOfLines={3} style={{ color: tokens.mutedColor, fontSize: 13, lineHeight: 19 }}>
              {decision.body}
            </Text>
          )}
          {Boolean(promoCode) && (
            <View
              testID="adsos-promo-code-pill"
              style={{
                alignSelf: 'flex-start',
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
            testID="adsos-interstitial-cta"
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
            <Text style={{ color: tokens.ctaText, fontSize: 14, fontWeight: '700' }}>{ctaText}</Text>
          </Pressable>
        </View>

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
