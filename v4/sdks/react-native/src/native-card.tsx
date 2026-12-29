import React, { useEffect, useRef, useState } from 'react';
import { Image, Linking, Pressable, ScrollView, Text, View, useColorScheme } from 'react-native';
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
  const systemScheme = typeof useColorScheme === 'function' ? useColorScheme() : 'light';

  useEffect(() => {
    if (externalDecision) {
      setDecision(externalDecision);
      setClosed(false);
      renderedRef.current = false;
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

  useEffect(() => {
    // Emit impression for text-only native cards (no imageUrl) that have no <Image onLoad>
    if (!closed && decision && !decision.imageUrl && !renderedRef.current) {
      renderedRef.current = true;
      mountedAtRef.current = Date.now();
      if (config) void trackImpression(config, decision, true);
    }
  }, [closed, decision, config]);

  if (closed || !decision || isCreativeHidden(decision)) {
    return null;
  }

  const zc = resolveZoneControls(decision);
  const tokens = resolveStyleTokens(decision.style, { theme: systemScheme === 'dark' ? 'dark' : 'light', zoneControls: zc });
  const fontStyle = tokens.fontFamily ? { fontFamily: tokens.fontFamily } : {};
  const layout = resolveStyleLayout(decision.style);
  const i18n = COMPLIANCE_I18N_LABELS[locale] || COMPLIANCE_I18N_LABELS.en;
  const adBadgeText = decision.compliance?.ad_label_text || i18n.adLabel;
  const showClose = Boolean(decision.compliance?.one_click_close_required || zc.closeable === true);
  const sponsorName = decision.sponsor || decision.sponsorName || decision.brandName || i18n.adLabel;
  const initials = sponsorName.replace(/[^A-Za-z0-9\u4e00-\u9fff]/g, '').slice(0, 2).toUpperCase() || 'AD';
  const ctaText = decision.cta || (locale.startsWith('zh') ? '立即了解' : 'Learn More');
  const promoCode = String(decision.promoCode || decision.promo_code || '').trim().slice(0, 40);
  const dpaProducts = Array.isArray(decision.products)
    ? decision.products.filter((p) => p && typeof p === 'object' && (p as Record<string, unknown>).inStock !== false && (p as Record<string, unknown>).outOfStock !== true)
    : [];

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
          <Pressable onPress={handlePress} style={{ width: '100%', height: 184 }}>
            <Image
              source={{ uri: decision.imageUrl }}
              style={{ width: '100%', height: 184 }}
              resizeMode="cover"
              onLoad={emitImpression}
              onError={handleAssetError}
            />
          </Pressable>
          <Pressable
            onPress={() => setShowFeedback((v) => !v)}
            testID="adsos-native-corner-pill"
            style={{
              position: 'absolute',
              top: 6,
              right: showClose ? 36 : 6,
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
          <Pressable onPress={handlePress} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1 }}>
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
              <Text numberOfLines={1} style={[{ color: tokens.textColor, fontSize: 13, fontWeight: '700' }, fontStyle]}>
                {sponsorName}
              </Text>
              <Text numberOfLines={1} style={[{ color: tokens.mutedColor, fontSize: 11 }, fontStyle]}>
                {decision.compliance?.ai_generated ? (decision.compliance.ai_disclosure_text || i18n.aiLabel) : adBadgeText}
              </Text>
            </View>
          </Pressable>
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
        <Pressable key={`${blk}_${idx}`} onPress={handlePress}>
          <Text
            numberOfLines={2}
            style={[{ color: tokens.textColor, fontSize: 16, fontWeight: '700', lineHeight: 22 }, fontStyle]}
          >
            {decision.title || sponsorName}
          </Text>
        </Pressable>
      );
    }
    if ((blk === 'body' || blk === 'text') && decision.body) {
      return (
        <Pressable key={`${blk}_${idx}`} onPress={handlePress}>
          <Text
            numberOfLines={2}
            style={[{ color: tokens.mutedColor, fontSize: 13, lineHeight: 19 }, fontStyle]}
          >
            {decision.body}
          </Text>
        </Pressable>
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
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Text style={{ color: tokens.ctaText, fontSize: 13, fontWeight: '700', textAlign: 'center' }}>{ctaText}</Text>
          </Pressable>
        </View>
      );
    }
    return null;
  };

  const isRowLayout = layout.direction === 'row' && Boolean(decision.imageUrl) && dpaProducts.length === 0;
  const nonMediaBlocks = layout.blocks.filter((b) => b !== 'media' && b !== 'image');

  const handleClose = () => {
    setShowFeedback(false);
    setClosed(true);
    if (config && !renderedRef.current) {
      void releaseOnNoRender(config, decision, 'user_closed');
    }
    onClose?.();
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
      {showClose && (
        <Pressable
          onPress={handleClose}
          testID="adsos-native-close"
          hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
          accessibilityRole="button"
          accessibilityLabel="Close ad"
          style={{
            position: 'absolute',
            top: 6,
            right: 6,
            zIndex: 15,
            width: 24,
            height: 24,
            borderRadius: 12,
            backgroundColor: tokens.badgeBg,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Text style={[{ color: tokens.badgeText, fontSize: 13, fontWeight: '700' }, fontStyle]}>×</Text>
        </Pressable>
      )}
      {isRowLayout ? (
        <View
          style={{
            flexDirection: 'row',
            gap: layout.gapNum,
            alignItems: 'center',
          }}
        >
          <View style={{ width: '40%', maxWidth: 148, height: 96, borderRadius: Math.max(8, tokens.borderRadiusNum - 2), overflow: 'hidden', backgroundColor: tokens.theme === 'dark' ? '#1e293b' : '#f1f5f9', position: 'relative' }}>
            <Pressable onPress={handlePress} style={{ width: '100%', height: 96 }}>
              <Image
                source={{ uri: decision.imageUrl }}
                style={{ width: '100%', height: 96 }}
                resizeMode="contain"
                onLoad={emitImpression}
                onError={handleAssetError}
              />
            </Pressable>
            <Pressable
              onPress={() => setShowFeedback((v) => !v)}
              testID="adsos-native-corner-pill"
              style={{
                position: 'absolute',
                top: 4,
                left: 4,
                backgroundColor: tokens.badgeBg,
                paddingHorizontal: 6,
                paddingVertical: 2,
                borderRadius: 999,
              }}
            >
              <Text style={[{ color: tokens.badgeText, fontSize: 9, fontWeight: '600' }, fontStyle]}>{`${adBadgeText} · ⓘ`}</Text>
            </Pressable>
          </View>
          <View style={{ flex: 1, minWidth: 0, gap: Math.max(4, layout.gapNum - 2) }}>
            {nonMediaBlocks.map((blk, i) => renderBlock(blk, i))}
          </View>
        </View>
      ) : (
        <View
          style={{
            flexDirection: 'column',
            gap: layout.gapNum,
            alignItems: layout.align,
          }}
        >
          {layout.blocks.map((blk, i) => renderBlock(blk, i))}
        </View>
      )}

      {dpaProducts.length > 0 && (
        <ScrollView
          horizontal
          testID="adsos-native-dpa-carousel"
          showsHorizontalScrollIndicator={false}
          style={{ marginTop: 10 }}
          contentContainerStyle={{ gap: 10 }}
        >
          {dpaProducts.map((prod, idx) => {
            const pImg = prod.imageUrl || prod.image_url || '';
            const pTitle = prod.title || prod.skuId || prod.sku_id || `Item ${idx + 1}`;
            const pPrice = prod.price != null ? String(prod.price) : '';
            const pOrig = prod.originalPrice ?? prod.original_price ?? prod.msrp;
            const pDisc = prod.discountText || prod.discount_text || '';
            const rawPUrl = String(prod.landingUrl || prod.landing_url || '').trim();
            const safePUrl = /^https?:\/\//i.test(rawPUrl) ? rawPUrl : '';
            return (
              <Pressable
                key={String(prod.skuId || prod.sku_id || prod.id || idx)}
                onPress={() => {
                  const clickPlan = resolveDualTrackClick(decision);
                  const target = safePUrl || (clickPlan ? clickPlan.url : resolveSafeLanding(decision));
                  const bypassesRedirectTracker = Boolean(safePUrl && clickPlan && !clickPlan.shouldPostAsyncClick);
                  if (config && (!clickPlan || clickPlan.shouldPostAsyncClick || bypassesRedirectTracker)) {
                    void trackClick(config, decision, { visibleRatioBps: 10000, pageVisible: true });
                  }
                  if (target && onOpenLanding) onOpenLanding(target);
                  else if (target) void Linking.openURL(target);
                }}
                style={{
                  width: 144,
                  flexShrink: 0,
                  borderRadius: 10,
                  borderWidth: 1,
                  borderColor: tokens.borderColor,
                  backgroundColor: tokens.bgColor,
                  overflow: 'hidden',
                }}
              >
                <View style={{ width: '100%', height: 96, backgroundColor: tokens.borderColor, position: 'relative' }}>
                  {pImg ? (
                    <Image source={{ uri: pImg }} style={{ width: '100%', height: 96 }} resizeMode="contain" onLoad={emitImpression} />
                  ) : null}
                  {Boolean(pDisc) && (
                    <View style={{ position: 'absolute', top: 6, left: 6, backgroundColor: '#dc2626', paddingHorizontal: 6, paddingVertical: 2, borderRadius: 999 }}>
                      <Text style={[{ color: '#ffffff', fontSize: 10, fontWeight: '800' }, fontStyle]}>{pDisc}</Text>
                    </View>
                  )}
                </View>
                <View style={{ padding: 8, gap: 4 }}>
                  <Text numberOfLines={2} style={[{ color: tokens.textColor, fontSize: 12, fontWeight: '700' }, fontStyle]}>{pTitle}</Text>
                  <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 6 }}>
                    {Boolean(pPrice) && <Text style={[{ color: tokens.textColor, fontSize: 13, fontWeight: '800' }, fontStyle]}>{pPrice}</Text>}
                    {pOrig != null && <Text style={[{ color: tokens.mutedColor, fontSize: 10, textDecorationLine: 'line-through' }, fontStyle]}>{String(pOrig)}</Text>}
                  </View>
                </View>
              </Pressable>
            );
          })}
        </ScrollView>
      )}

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
          <View style={{ width: '100%', backgroundColor: tokens.surfaceColor, borderColor: tokens.borderColor, borderWidth: 1, borderRadius: 12, padding: 14, gap: 8 }}>
            <Text style={[{ color: tokens.textColor, fontSize: 13, fontWeight: '700' }, fontStyle]}>{`${adBadgeText} · ${i18n.reportOrMute}`}</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {Boolean(decision.compliance?.why_this_ad_url) && (
                <Pressable onPress={handleWhy} style={{ backgroundColor: tokens.bgColor, borderColor: tokens.borderColor, borderWidth: 1, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8 }}>
                  <Text style={[{ color: tokens.textColor, fontSize: 12, fontWeight: '600' }, fontStyle]}>{i18n.whyThisAd}</Text>
                </Pressable>
              )}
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
  );
}
