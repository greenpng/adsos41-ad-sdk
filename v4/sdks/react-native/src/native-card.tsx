import React, { useEffect, useRef, useState } from 'react';
import { Image, Linking, Pressable, Text, View } from 'react-native';
import {
  AdRequestInput,
  AdsosRnConfig,
  COMPLIANCE_I18N_LABELS,
  Decision,
  isCreativeHidden,
  recordCreativeClickHide,
  releaseOnNoRender,
  reportAdFeedback,
  requestAd,
  resolveDualTrackClick,
  resolveSafeLanding,
  resolveStyleLayout,
  resolveStyleTokens,
  resolveZoneControls,
  trackClick,
  trackImpression,
} from './index';

export interface AdsosNativeCardProps {
  decision?: Decision | null;
  config?: AdsosRnConfig;
  input?: AdRequestInput;
  locale?: string;
  maxWidth?: number;
  onFilled?: (decision: Decision) => void;
  onOpenLanding?: (url: string) => void;
  onWhyThisAd?: (url: string) => void;
  onReportFeedback?: (decision: Decision, reasonCode: string, action: string) => void;
  onClose?: () => void;
}

/**
 * AdsOS 4.1 React Native commercial editorial native feed card (RN + RN-Web compatible).
 * Supports adsos.ad-style/v1 L1 color/radius tokens and L2 declarative block ordering.
 */
export function AdsosNativeCard(props: AdsosNativeCardProps) {
  const {
    decision: externalDecision = null,
    config,
    input,
    locale = 'en',
    maxWidth = 360,
    onFilled,
    onOpenLanding,
    onWhyThisAd,
    onReportFeedback,
    onClose,
  } = props;

  const [decision, setDecision] = useState<Decision | null>(externalDecision);
  const [closed, setClosed] = useState(false);
  const [showFeedback, setShowFeedback] = useState(false);
  const renderedRef = useRef(false);
  const mountedAtRef = useRef(Date.now());

  useEffect(() => {
    if (externalDecision) {
      setDecision(externalDecision);
      setClosed(false);
      return;
    }
    if (!config || !input) return;
    let cancelled = false;
    requestAd(config, input)
      .then((res) => {
        if (cancelled) return;
        if (res.filled && res.decision) {
          setDecision(res.decision);
          onFilled?.(res.decision);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [externalDecision, config, input?.siteId, input?.zoneId]);

  if (closed || !decision || isCreativeHidden(decision)) {
    return null;
  }

  const zc = resolveZoneControls(decision);
  const tokens = resolveStyleTokens(decision.style, { zoneControls: zc });
  const layout = resolveStyleLayout(decision.style);
  const i18n = COMPLIANCE_I18N_LABELS[locale] || COMPLIANCE_I18N_LABELS.en;
  const adBadgeText = decision.compliance?.ad_label_text || i18n.adLabel;
  const sponsorName = decision.sponsor || decision.sponsorName || decision.brandName || i18n.adLabel;
  const initials = sponsorName.replace(/[^A-Za-z0-9\u4e00-\u9fff]/g, '').slice(0, 2).toUpperCase() || 'AD';
  const ctaText = decision.cta || (locale.startsWith('zh') ? '立即了解' : 'Learn More');
  const promoCode = String(decision.promoCode || decision.promo_code || '').trim().slice(0, 40);

  const emitImpression = () => {
    if (renderedRef.current) return;
    renderedRef.current = true;
    mountedAtRef.current = Date.now();
    if (config) void trackImpression(config, decision, true);
  };

  const handleAssetError = () => {
    if (config && !renderedRef.current) {
      void releaseOnNoRender(config, decision, 'asset_load_error');
    }
  };

  const handlePress = () => {
    const clickPlan = resolveDualTrackClick(decision);
    if (config && (!clickPlan || clickPlan.shouldPostAsyncClick)) {
      void trackClick(config, decision, {
        visibleRatioBps: 10000,
        timeToClickMs: Math.max(0, Date.now() - mountedAtRef.current),
        pageVisible: true,
      });
    }
    const target = clickPlan ? clickPlan.url : resolveSafeLanding(decision);
    if (recordCreativeClickHide(decision)) {
      setClosed(true);
    }
    if (!target) return;
    if (onOpenLanding) onOpenLanding(target);
    else void Linking.openURL(target);
  };

  const handleReport = (reasonCode: 'misleading' | 'repetitive', action: 'report' | 'mute') => {
    setShowFeedback(false);
    setClosed(true);
    if (config) {
      void reportAdFeedback(config, {
        decision,
        siteId: input?.siteId,
        zoneId: input?.zoneId,
        publisherId: input?.publisherId,
        reasonCode,
        action,
      });
    }
    onReportFeedback?.(decision, reasonCode, action);
    onClose?.();
  };

  const handleWhy = () => {
    const url = decision.compliance?.why_this_ad_url || '';
    if (url.startsWith('https://') || url.startsWith('http://')) {
      setShowFeedback(false);
      if (onWhyThisAd) onWhyThisAd(url);
      else if (onOpenLanding) onOpenLanding(url);
      else void Linking.openURL(url);
    }
  };

  const renderBlock = (blk: string, idx: number) => {
    if ((blk === 'media' || blk === 'image') && decision.imageUrl) {
      return (
        <View
          key={`${blk}_${idx}`}
          style={{
            position: 'relative',
            width: '100%',
            height: 184,
            borderRadius: Math.max(8, tokens.borderRadiusNum - 2),
            overflow: 'hidden',
            backgroundColor: tokens.borderColor,
          }}
        >
          <Image
            source={{ uri: decision.imageUrl }}
            style={{ width: '100%', height: 184 }}
            resizeMode="cover"
            onLoad={emitImpression}
            onError={handleAssetError}
          />
          <Pressable
            onPress={() => setShowFeedback((v) => !v)}
            testID="adsos-native-corner-pill"
            style={{
              position: 'absolute',
              top: 6,
              right: 6,
              paddingHorizontal: 8,
              paddingVertical: 3,
              borderRadius: 999,
              backgroundColor: tokens.badgeBg,
            }}
          >
            <Text style={{ color: tokens.badgeText, fontSize: 10, fontWeight: '600' }}>
              {`${adBadgeText} · ⓘ`}
            </Text>
          </Pressable>
        </View>
      );
    }
    if (blk === 'sponsor' || blk === 'badge') {
      return (
        <View key={`${blk}_${idx}`} style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1 }}>
            {decision.iconUrl ? (
              <Image source={{ uri: decision.iconUrl }} style={{ width: 36, height: 36, borderRadius: 18 }} resizeMode="cover" />
            ) : (
              <View
                style={{
                  width: 36,
                  height: 36,
                  borderRadius: 18,
                  backgroundColor: tokens.ctaBg,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Text style={{ color: tokens.ctaText, fontSize: 13, fontWeight: '800' }}>{initials}</Text>
              </View>
            )}
            <View style={{ flex: 1 }}>
              <Text numberOfLines={1} style={{ color: tokens.textColor, fontSize: 13, fontWeight: '700' }}>
                {sponsorName}
              </Text>
              <Text numberOfLines={1} style={{ color: tokens.mutedColor, fontSize: 11 }}>
                {decision.compliance?.ai_generated ? (decision.compliance.ai_disclosure_text || i18n.aiLabel) : adBadgeText}
              </Text>
            </View>
          </View>
          {!decision.imageUrl && (
            <Pressable
              onPress={() => setShowFeedback((v) => !v)}
              style={{
                paddingHorizontal: 8,
                paddingVertical: 3,
                borderRadius: 999,
                backgroundColor: tokens.badgeBg,
              }}
            >
              <Text style={{ color: tokens.badgeText, fontSize: 10, fontWeight: '600' }}>{`${adBadgeText} · ⓘ`}</Text>
            </Pressable>
          )}
        </View>
      );
    }
    if (blk === 'title') {
      return (
        <Text
          key={`${blk}_${idx}`}
          numberOfLines={2}
          style={{ color: tokens.textColor, fontSize: 16, fontWeight: '700', lineHeight: 22 }}
        >
          {decision.title || sponsorName}
        </Text>
      );
    }
    if ((blk === 'body' || blk === 'text') && decision.body) {
      return (
        <Text
          key={`${blk}_${idx}`}
          numberOfLines={2}
          style={{ color: tokens.mutedColor, fontSize: 13, lineHeight: 19 }}
        >
          {decision.body}
        </Text>
      );
    }
    if (blk === 'cta') {
      return (
        <View
          key={`${blk}_${idx}`}
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            marginTop: 4,
            paddingTop: 8,
            borderTopWidth: 1,
            borderTopColor: tokens.borderColor,
          }}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1 }}>
            {promoCode ? (
              <View
                testID="adsos-promo-code-pill"
                style={{
                  backgroundColor: '#fef3c7',
                  borderColor: '#d97706',
                  borderWidth: 1,
                  paddingHorizontal: 8,
                  paddingVertical: 3,
                  borderRadius: 999,
                }}
              >
                <Text style={{ color: '#0f172a', fontSize: 11, fontWeight: '800' }}>{`Code: ${promoCode}`}</Text>
              </View>
            ) : (
              <Text style={{ color: tokens.mutedColor, fontSize: 11, fontWeight: '600' }}>{adBadgeText}</Text>
            )}
          </View>
          <Pressable
            onPress={handlePress}
            testID="adsos-native-cta"
            style={{
              backgroundColor: tokens.ctaBg,
              paddingHorizontal: 16,
              paddingVertical: 8,
              borderRadius: 999,
            }}
          >
            <Text style={{ color: tokens.ctaText, fontSize: 13, fontWeight: '700' }}>{ctaText}</Text>
          </Pressable>
        </View>
      );
    }
    return null;
  };

  return (
    <View
      testID="adsos-native-card"
      style={{
        position: 'relative',
        width: '100%',
        maxWidth,
        backgroundColor: tokens.surfaceColor,
        borderColor: tokens.borderColor,
        borderWidth: 1,
        borderRadius: tokens.borderRadiusNum,
        padding: tokens.paddingNum,
        overflow: 'hidden',
      }}
    >
      <Pressable
        onPress={handlePress}
        style={{
          flexDirection: layout.direction,
          gap: layout.gapNum,
          alignItems: layout.align,
        }}
      >
        {layout.blocks.map((blk, i) => renderBlock(blk, i))}
      </Pressable>

      {showFeedback && (
        <View
          testID="adsos-native-feedback"
          style={{
            position: 'absolute',
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            zIndex: 20,
            backgroundColor: 'rgba(15, 23, 42, 0.90)',
            justifyContent: 'center',
            alignItems: 'center',
            padding: 16,
          }}
        >
          <View style={{ width: '100%', backgroundColor: '#ffffff', borderRadius: 12, padding: 14, gap: 8 }}>
            <Text style={{ color: '#0f172a', fontSize: 13, fontWeight: '700' }}>{`${adBadgeText} · ${i18n.reportOrMute}`}</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {Boolean(decision.compliance?.why_this_ad_url) && (
                <Pressable onPress={handleWhy} style={{ backgroundColor: '#f1f5f9', paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8 }}>
                  <Text style={{ color: '#0f172a', fontSize: 12, fontWeight: '600' }}>{i18n.whyThisAd}</Text>
                </Pressable>
              )}
              <Pressable onPress={() => handleReport('misleading', 'report')} style={{ backgroundColor: '#f1f5f9', paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8 }}>
                <Text style={{ color: '#0f172a', fontSize: 12, fontWeight: '600' }}>{i18n.reportOrMute}</Text>
              </Pressable>
              <Pressable onPress={() => handleReport('repetitive', 'mute')} style={{ backgroundColor: '#f1f5f9', paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8 }}>
                <Text style={{ color: '#0f172a', fontSize: 12, fontWeight: '600' }}>{i18n.closeAd}</Text>
              </Pressable>
              <Pressable onPress={() => setShowFeedback(false)} style={{ backgroundColor: tokens.ctaBg, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8 }}>
                <Text style={{ color: tokens.ctaText, fontSize: 12, fontWeight: '700' }}>✕</Text>
              </Pressable>
            </View>
          </View>
        </View>
      )}
    </View>
  );
}
