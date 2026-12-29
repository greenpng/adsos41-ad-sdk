import React, { useEffect, useRef, useState } from 'react';
import { AppState, Dimensions, Image, Linking, Pressable, ScrollView, Text, View, useColorScheme } from 'react-native';
import {
  AdRequestInput,
  AdsosRnConfig,
  COMPLIANCE_I18N_LABELS,
  computeRectVisibilityBps,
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
  trackViewability,
} from './index';
import { AdsosNativeCard } from './native-card';
import { AdsosInterstitialModal } from './interstitial-modal';
import { AdsosRewardedModal } from './rewarded-modal';

export {
  AdsosNativeCard,
  AdsosInterstitialModal,
  AdsosRewardedModal,
  resolveStyleTokens,
  resolveStyleLayout,
};

export interface AdsosBannerProps {
  config?: AdsosRnConfig;
  input?: AdRequestInput;
  initialDecision?: Decision | null;
  locale?: string;
  width?: number;
  height?: number;
  requireViewportPixelForImpression?: boolean;
  onFilled?: (decision: Decision) => void;
  onPassback?: (passbackHtml: string) => void;
  onNoFill?: () => void;
  onError?: (err: unknown) => void;
  onOpenLanding?: (url: string) => void;
  onWhyThisAd?: (url: string) => void;
  onDoNotSell?: (decision: Decision) => void;
  onReportFeedback?: (decision: Decision, reasonCode: string, action: string) => void;
  onClose?: () => void;
}

/**
 * AdsOS 4.1 React Native lifecycle-aware commercial banner view (RN + RN-Web compatible).
 * Renders exact width x height with 0px height inflation, in-frame translucent corner
 * AdChoices pill (Ad · ⓘ), and in-slot feedback card overlay.
 * Gates impression emission strictly on <Image onLoad> / view layout completion
 * (calling /v1/reservations/release on <Image onError> or unmount before render).
 */
export function AdsosBanner(props: AdsosBannerProps) {
  const {
    config, input, initialDecision = null, locale = 'en', width = 320, height = 50,
    requireViewportPixelForImpression = false,
    onFilled, onPassback, onNoFill, onError, onOpenLanding, onWhyThisAd, onDoNotSell, onReportFeedback, onClose,
  } = props;
  const [decision, setDecision] = useState<Decision | null>(initialDecision);
  const [passbackHtml, setPassbackHtml] = useState<string | null>(null);
  const [closed, setClosed] = useState(false);
  const [showFeedback, setShowFeedback] = useState(false);
  const viewRef = useRef<View | null>(null);
  const assetLoadedRef = useRef(false);
  const renderedRef = useRef(false);
  const renderFailedRef = useRef(false);
  const passbackRef = useRef(false);
  const anchoredRef = useRef(false);
  const visibleAtRef = useRef<number | null>(null);
  const continuousStartRef = useRef<number | null>(null);
  const lastRatioRef = useRef(0);
  const decisionRef = useRef<Decision | null>(initialDecision);
  const activeRef = useRef(true);
  const pollerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const stopPoller = () => {
    if (pollerRef.current) {
      clearInterval(pollerRef.current);
      pollerRef.current = null;
    }
  };

  const requiresPixelGate = (current: Decision) =>
    requireViewportPixelForImpression ||
    Boolean(resolveZoneControls(current).appNativeRequireViewport1px) ||
    String(current.format || '').toLowerCase() === 'native_feed';

  const emitGatedImpression = (current: Decision) => {
    if (renderedRef.current || renderFailedRef.current || passbackRef.current) return;
    renderedRef.current = true;
    visibleAtRef.current = Date.now();
    if (config) {
      void trackImpression(config, current, true);
    }
  };

  const sampleViewability = (current: Decision) => {
    if (!config || !assetLoadedRef.current || renderFailedRef.current || passbackRef.current) return;
    const node = viewRef.current;
    if (!node || typeof node.measureInWindow !== 'function') return;
    node.measureInWindow((x: number, y: number, w: number, h: number) => {
      const win = Dimensions.get('window');
      const ratioBps = computeRectVisibilityBps(x, y, w, h, win.width, win.height);
      lastRatioRef.current = ratioBps;
      if (!renderedRef.current) {
        if (activeRef.current && ratioBps > 0) {
          emitGatedImpression(current);
        } else {
          return;
        }
      }
      const minBps = (current.width || width) * (current.height || height) >= 242500 ? 3000 : 5000;
      const isVideo = String(current.kind || '').toLowerCase() === 'video' || Boolean(current.videoUrl);
      const minVisibleMs = isVideo ? 2050 : 1050;
      if (!activeRef.current || ratioBps < minBps) {
        continuousStartRef.current = null;
        return;
      }
      const now = Date.now();
      if (!anchoredRef.current) {
        anchoredRef.current = true;
        continuousStartRef.current = now;
        void trackViewability(config, current, ratioBps, 0, true);
        return;
      }
      if (continuousStartRef.current === null) {
        continuousStartRef.current = now;
        return;
      }
      const elapsed = now - continuousStartRef.current;
      if (elapsed >= minVisibleMs) {
        stopPoller();
        void trackViewability(config, current, ratioBps, elapsed, true);
      }
    });
  };

  const startPoller = (current: Decision) => {
    stopPoller();
    if (!config) return;
    pollerRef.current = setInterval(() => sampleViewability(current), 100);
  };

  const handleAssetRendered = (current: Decision) => {
    if (assetLoadedRef.current || renderFailedRef.current || passbackRef.current || decisionRef.current !== current) return;
    assetLoadedRef.current = true;
    if (!requiresPixelGate(current)) {
      emitGatedImpression(current);
    }
    startPoller(current);
  };

  const handleAssetError = (current: Decision, reason = 'asset_load_error') => {
    if (renderFailedRef.current || renderedRef.current || passbackRef.current || decisionRef.current !== current) return;
    renderFailedRef.current = true;
    stopPoller();
    if (config) {
      void releaseOnNoRender(config, current, reason);
    }
  };

  useEffect(() => {
    if (!AppState || typeof AppState.addEventListener !== 'function') return;
    const sub = AppState.addEventListener('change', (state) => {
      activeRef.current = state === 'active';
      if (!activeRef.current) {
        continuousStartRef.current = null;
      }
    });
    return () => {
      sub?.remove?.();
    };
  }, []);

  useEffect(() => {
    if (initialDecision) {
      decisionRef.current = initialDecision;
      setDecision(initialDecision);
      setClosed(false);
      setShowFeedback(false);
      return;
    }
    if (!config || !input) return;
    let cancelled = false;
    setClosed(false);
    setShowFeedback(false);
    setPassbackHtml(null);
    stopPoller();
    assetLoadedRef.current = false;
    renderedRef.current = false;
    renderFailedRef.current = false;
    passbackRef.current = false;
    anchoredRef.current = false;
    visibleAtRef.current = null;
    continuousStartRef.current = null;

    requestAd(config, input)
      .then((res) => {
        if (cancelled) {
          if (res.filled && res.decision) {
            void releaseOnNoRender(config, res.decision, 'banner_unmounted');
          }
          return;
        }
        if (res.passback) {
          passbackRef.current = true;
          decisionRef.current = null;
          setDecision(null);
          setPassbackHtml(res.passbackHtml || '');
          onPassback?.(res.passbackHtml || '');
          return;
        }
        if (!res.filled || !res.decision || isCreativeHidden(res.decision)) {
          decisionRef.current = null;
          setDecision(null);
          onNoFill?.();
          return;
        }
        decisionRef.current = res.decision;
        setDecision(res.decision);
        onFilled?.(res.decision);
      })
      .catch((err) => {
        if (!cancelled) onError?.(err);
      });

    return () => {
      cancelled = true;
      stopPoller();
      if (decisionRef.current && !renderedRef.current && !renderFailedRef.current && !passbackRef.current) {
        void releaseOnNoRender(config, decisionRef.current, 'banner_unmounted');
      }
    };
  }, [config, input?.siteId, input?.zoneId, initialDecision]);

  const handlePress = () => {
    const current = decisionRef.current;
    if (!current || passbackRef.current) return;
    const elapsed = visibleAtRef.current ? Math.max(0, Date.now() - visibleAtRef.current) : undefined;
    const clickPlan = resolveDualTrackClick(current);
    if (config && (!clickPlan || clickPlan.shouldPostAsyncClick)) {
      void trackClick(config, current, {
        visibleRatioBps: lastRatioRef.current,
        timeToClickMs: elapsed,
        pageVisible: activeRef.current,
      });
    }
    const target = clickPlan ? clickPlan.url : resolveSafeLanding(current);
    if (recordCreativeClickHide(current)) {
      stopPoller();
      setClosed(true);
    }
    if (!target) return;
    if (onOpenLanding) {
      onOpenLanding(target);
    } else {
      void Linking.openURL(target);
    }
  };

  const handleWhyThisAd = () => {
    const url = decision?.compliance?.why_this_ad_url || '';
    if (url.startsWith('https://') || url.startsWith('http://')) {
      setShowFeedback(false);
      if (onWhyThisAd) {
        onWhyThisAd(url);
      } else if (onOpenLanding) {
        onOpenLanding(url);
      } else {
        void Linking.openURL(url);
      }
    }
  };

  const handleDoNotSell = () => {
    setShowFeedback(false);
    if (decision) onDoNotSell?.(decision);
  };

  const handleReportMute = (
    reasonCode: 'misleading' | 'repetitive' | 'offensive' = 'misleading',
    action: 'report' | 'mute' = 'report',
  ) => {
    const current = decisionRef.current;
    if (!current) return;
    setShowFeedback(false);
    setClosed(true);
    stopPoller();
    if (config) {
      void reportAdFeedback(config, {
        decision: current,
        brandId: input?.brandId,
        siteId: input?.siteId,
        zoneId: input?.zoneId,
        publisherId: input?.publisherId,
        userKey: input?.userKey,
        reasonCode,
        action,
      });
    }
    onReportFeedback?.(current, reasonCode, action);
  };

  const handleClose = () => {
    setShowFeedback(false);
    setClosed(true);
    if (config && decisionRef.current && !renderedRef.current && !renderFailedRef.current && !passbackRef.current) {
      void releaseOnNoRender(config, decisionRef.current, 'user_closed');
    }
    onClose?.();
  };

  const systemScheme = typeof useColorScheme === 'function' ? useColorScheme() : 'light';

  if (closed) {
    return null;
  }

  if (passbackHtml !== null) {
    return (
      <View testID="adsos-passback" style={{ width, maxWidth: '100%', height, justifyContent: 'center', alignItems: 'center', overflow: 'hidden' }}>
        <Text numberOfLines={3}>{passbackHtml.replace(/<[^>]+>/g, ' ').trim()}</Text>
      </View>
    );
  }

  if (!decision || isCreativeHidden(decision)) {
    return <View style={{ width, maxWidth: '100%', height }} />;
  }

  const zc = resolveZoneControls(decision);
  const tokens = resolveStyleTokens(decision.style, { theme: systemScheme === 'dark' ? 'dark' : 'light', zoneControls: zc });
  const fontStyle = tokens.fontFamily ? { fontFamily: tokens.fontFamily } : {};
  const hasImage = Boolean(decision.imageUrl);
  const comp = decision.compliance;
  const i18n = COMPLIANCE_I18N_LABELS[locale] || COMPLIANCE_I18N_LABELS.en;
  const adBadgeText = comp?.ad_label_text || i18n.adLabel;
  const showWhy = Boolean(comp && comp.why_this_ad_required && comp.why_this_ad_url);
  const showDns = Boolean(comp && comp.do_not_sell_link);
  const showClose = Boolean((comp && comp.one_click_close_required) || zc.closeable === true);
  const isShortStrip = height <= 60;

  return (
    <View
      ref={viewRef}
      collapsable={false}
      testID="adsos-banner-root"
      style={{
        width,
        maxWidth: '100%',
        height,
        position: 'relative',
        overflow: 'hidden',
        backgroundColor: tokens.bgColor,
        borderRadius: Math.min(8, tokens.borderRadiusNum),
      }}
    >
      <Pressable onPress={handlePress} style={{ width: '100%', height, overflow: 'hidden' }} accessibilityRole="link">
        {hasImage ? (
          <Image
            source={{ uri: decision.imageUrl }}
            style={{ width: '100%', height }}
            resizeMode="contain"
            onLoad={() => handleAssetRendered(decision)}
            onError={() => handleAssetError(decision, 'asset_load_error')}
          />
        ) : (
          <View
            style={{
              width: '100%',
              height,
              justifyContent: 'center',
              alignItems: 'center',
              paddingHorizontal: 10,
              backgroundColor: tokens.surfaceColor,
            }}
            onLayout={() => handleAssetRendered(decision)}
          >
            <Text numberOfLines={2} style={[{ color: tokens.textColor, fontSize: 13, fontWeight: '700' }, fontStyle]}>
              {decision.title || adBadgeText}
            </Text>
          </View>
        )}
      </Pressable>

      {/* In-frame translucent corner AdChoices pill (compact icon-only on <=60px strips for 0px CTA crowding) */}
      <View
        testID="adsos-banner-corner-pill"
        style={{
          position: 'absolute',
          top: isShortStrip ? 2 : 4,
          right: isShortStrip ? 2 : 4,
          zIndex: 10,
          flexDirection: 'row',
          alignItems: 'center',
          gap: isShortStrip ? 2 : 4,
          paddingHorizontal: isShortStrip ? 5 : 7,
          paddingVertical: 2,
          borderRadius: 999,
          backgroundColor: tokens.badgeBg,
        }}
      >
        <Pressable
          onPress={() => setShowFeedback((v) => !v)}
          hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
          accessibilityRole="button"
          accessibilityLabel={`${adBadgeText} · AdChoices and feedback`}
        >
          <Text style={[{ color: tokens.badgeText, fontSize: 10, fontWeight: '600' }, fontStyle]}>
            {isShortStrip ? 'ⓘ' : `${adBadgeText} · ⓘ`}
          </Text>
        </Pressable>
        {showClose && (
          <Pressable
            onPress={handleClose}
            hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
            accessibilityRole="button"
            accessibilityLabel="Close ad"
          >
            <Text style={[{ color: tokens.badgeText, fontSize: 12, fontWeight: '700', paddingHorizontal: 2 }, fontStyle]}>×</Text>
          </Pressable>
        )}
      </View>

      {/* In-slot scrollable translucent feedback card overlay (never clips chips on 320x50 strips) */}
      {showFeedback && (
        <View
          testID="adsos-banner-feedback-card"
          style={{
            position: 'absolute',
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            zIndex: 20,
            backgroundColor: 'rgba(15, 23, 42, 0.92)',
            justifyContent: 'center',
            paddingHorizontal: 6,
            paddingVertical: 4,
          }}
        >
          <ScrollView
            horizontal={isShortStrip}
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{
              flexDirection: 'row',
              flexWrap: isShortStrip ? 'nowrap' : 'wrap',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 6,
            }}
          >
          {showWhy && (
            <Pressable
              onPress={handleWhyThisAd}
              style={{ backgroundColor: '#ffffff', paddingHorizontal: 7, paddingVertical: 3, borderRadius: 6 }}
            >
              <Text style={[{ color: '#0f172a', fontSize: 10, fontWeight: '700' }, fontStyle]}>{i18n.whyThisAd}</Text>
            </Pressable>
          )}
          {showDns && (
            <Pressable
              onPress={handleDoNotSell}
              style={{ backgroundColor: '#ffffff', paddingHorizontal: 7, paddingVertical: 3, borderRadius: 6 }}
            >
              <Text style={{ color: '#0f172a', fontSize: 10, fontWeight: '700' }}>{i18n.doNotSell}</Text>
            </Pressable>
          )}
          <Pressable
            onPress={() => handleReportMute('misleading', 'report')}
            style={{ backgroundColor: '#ffffff', paddingHorizontal: 7, paddingVertical: 3, borderRadius: 6 }}
          >
            <Text style={{ color: '#0f172a', fontSize: 10, fontWeight: '700' }}>{i18n.reportOrMute}</Text>
          </Pressable>
          <Pressable
            onPress={() => handleReportMute('repetitive', 'mute')}
            style={{ backgroundColor: '#f1f5f9', paddingHorizontal: 7, paddingVertical: 3, borderRadius: 6 }}
          >
            <Text style={{ color: '#0f172a', fontSize: 10, fontWeight: '700' }}>{i18n.closeAd}</Text>
          </Pressable>
          <Pressable
            onPress={() => setShowFeedback(false)}
            style={{ backgroundColor: tokens.ctaBg, paddingHorizontal: 7, paddingVertical: 3, borderRadius: 6 }}
          >
            <Text style={{ color: tokens.ctaText, fontSize: 10, fontWeight: '700' }}>✕</Text>
          </Pressable>
          </ScrollView>
        </View>
      )}
    </View>
  );
}
