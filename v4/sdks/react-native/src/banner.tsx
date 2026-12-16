import React, { useEffect, useRef, useState } from 'react';
import { AppState, Dimensions, Image, Linking, Pressable, Text, View } from 'react-native';
import {
  AdRequestInput,
  AdsosRnConfig,
  COMPLIANCE_I18N_LABELS,
  computeRectVisibilityBps,
  Decision,
  releaseOnNoRender,
  reportAdFeedback,
  requestAd,
  resolveDualTrackClick,
  resolveSafeLanding,
  trackClick,
  trackImpression,
  trackViewability,
} from './index';

export interface AdsosBannerProps {
  config: AdsosRnConfig;
  input: AdRequestInput;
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
 * AdsOS 4.0 React Native lifecycle-aware banner view.
 * Gates impression emission strictly on <Image onLoad> / view layout completion
 * (calling /v1/reservations/release on <Image onError> or unmount before render),
 * renders sanitized passback HTML with zero billing beacons when passback == true,
 * measures real measureInWindow viewport intersection across AppState foreground ticks,
 * tracks clicks + safe landing URLs, and exposes Ad / Why this ad / Do Not Sell /
 * Report-Mute / Close controls.
 */
export function AdsosBanner(props: AdsosBannerProps) {
  const {
    config, input, locale = 'en', width = 320, height = 50, requireViewportPixelForImpression = false,
    onFilled, onPassback, onNoFill, onError, onOpenLanding, onWhyThisAd, onDoNotSell, onReportFeedback, onClose,
  } = props;
  const [decision, setDecision] = useState<Decision | null>(null);
  const [passbackHtml, setPassbackHtml] = useState<string | null>(null);
  const [closed, setClosed] = useState(false);
  const viewRef = useRef<View | null>(null);
  const assetLoadedRef = useRef(false);
  const renderedRef = useRef(false);
  const renderFailedRef = useRef(false);
  const passbackRef = useRef(false);
  const anchoredRef = useRef(false);
  const visibleAtRef = useRef<number | null>(null);
  const continuousStartRef = useRef<number | null>(null);
  const lastRatioRef = useRef(0);
  const decisionRef = useRef<Decision | null>(null);
  const activeRef = useRef(true);
  const pollerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const stopPoller = () => {
    if (pollerRef.current) {
      clearInterval(pollerRef.current);
      pollerRef.current = null;
    }
  };

  const requiresPixelGate = (current: Decision) =>
    requireViewportPixelForImpression || String(current.format || '').toLowerCase() === 'native_feed';

  const emitGatedImpression = (current: Decision) => {
    if (renderedRef.current || renderFailedRef.current || passbackRef.current) return;
    renderedRef.current = true;
    visibleAtRef.current = Date.now();
    void trackImpression(config, current, true);
  };

  const sampleViewability = (current: Decision) => {
    if (!assetLoadedRef.current || renderFailedRef.current || passbackRef.current) return;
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
    void releaseOnNoRender(config, current, reason);
  };

  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      activeRef.current = state === 'active';
      if (!activeRef.current) {
        continuousStartRef.current = null;
      }
    });
    return () => {
      sub.remove();
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    setClosed(false);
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
        if (!res.filled || !res.decision) {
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
  }, [config, input.siteId, input.zoneId]);

  const handlePress = () => {
    const current = decisionRef.current;
    if (!current || passbackRef.current) return;
    const elapsed = visibleAtRef.current ? Math.max(0, Date.now() - visibleAtRef.current) : undefined;
    const clickPlan = resolveDualTrackClick(current);
    if (!clickPlan || clickPlan.shouldPostAsyncClick) {
      void trackClick(config, current, {
        visibleRatioBps: lastRatioRef.current,
        timeToClickMs: elapsed,
        pageVisible: activeRef.current,
      });
    }
    const target = clickPlan ? clickPlan.url : resolveSafeLanding(current);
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
    if (decision) onDoNotSell?.(decision);
  };

  const handleReportMute = () => {
    const current = decisionRef.current;
    if (!current) return;
    setClosed(true);
    stopPoller();
    void reportAdFeedback(config, {
      decision: current,
      brandId: input.brandId,
      siteId: input.siteId,
      zoneId: input.zoneId,
      publisherId: input.publisherId,
      userKey: input.userKey,
      reasonCode: 'misleading',
      action: 'report',
    });
    onReportFeedback?.(current, 'misleading', 'report');
  };

  const handleClose = () => {
    setClosed(true);
    if (decisionRef.current && !renderedRef.current && !renderFailedRef.current && !passbackRef.current) {
      void releaseOnNoRender(config, decisionRef.current, 'user_closed');
    }
    onClose?.();
  };

  if (closed) {
    return <View style={{ width, height }} />;
  }

  if (passbackHtml !== null) {
    return (
      <View testID="adsos-passback" style={{ width, height, justifyContent: 'center', alignItems: 'center', overflow: 'hidden' }}>
        <Text numberOfLines={3}>{passbackHtml.replace(/<[^>]+>/g, ' ').trim()}</Text>
      </View>
    );
  }

  if (!decision) {
    return <View style={{ width, height }} />;
  }

  const hasImage = Boolean(decision.imageUrl);
  const comp = decision.compliance;
  const i18n = COMPLIANCE_I18N_LABELS[locale] || COMPLIANCE_I18N_LABELS.en;
  const showAdLabel = Boolean(comp && (comp.ad_label_required || comp.ad_label_text));
  const showAi = Boolean(comp && comp.ai_generated);
  const showWhy = Boolean(comp && comp.why_this_ad_required && comp.why_this_ad_url);
  const showDns = Boolean(comp && comp.do_not_sell_link);
  const showClose = Boolean(comp && comp.one_click_close_required);

  return (
    <View ref={viewRef} collapsable={false} style={{ width, height, position: 'relative' }}>
      <Pressable onPress={handlePress} style={{ width, height, overflow: 'hidden' }} accessibilityRole="link">
        {hasImage ? (
          <Image
            source={{ uri: decision.imageUrl }}
            style={{ width, height }}
            resizeMode="contain"
            onLoad={() => handleAssetRendered(decision)}
            onError={() => handleAssetError(decision, 'asset_load_error')}
          />
        ) : (
          <View
            style={{ width, height, justifyContent: 'center', alignItems: 'center' }}
            onLayout={() => handleAssetRendered(decision)}
          >
            <Text numberOfLines={2}>{decision.title || 'Sponsored'}</Text>
          </View>
        )}
      </Pressable>
      {comp && (
        <View
          style={{
            position: 'absolute',
            top: 2,
            right: 2,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 6,
            paddingHorizontal: 6,
            paddingVertical: 2,
            borderRadius: 4,
            backgroundColor: 'rgba(15, 23, 42, 0.8)',
          }}
        >
          {showAdLabel && (
            <Text style={{ color: '#fff', fontSize: 10 }}>
              {comp?.ad_label_text || i18n.adLabel}
            </Text>
          )}
          {showAi && (
            <Text style={{ color: '#cbd5e1', fontSize: 10 }}>
              {comp?.ai_disclosure_text || i18n.aiLabel}
            </Text>
          )}
          {showWhy && (
            <Pressable onPress={handleWhyThisAd} accessibilityRole="link">
              <Text style={{ color: '#38bdf8', fontSize: 10 }}>{i18n.whyThisAd}</Text>
            </Pressable>
          )}
          {showDns && (
            <Pressable onPress={handleDoNotSell} accessibilityRole="button">
              <Text style={{ color: '#cbd5e1', fontSize: 10 }}>{i18n.doNotSell}</Text>
            </Pressable>
          )}
          <Pressable onPress={handleReportMute} accessibilityRole="button" accessibilityLabel="Report or mute ad">
            <Text style={{ color: '#cbd5e1', fontSize: 10 }}>{i18n.reportOrMute}</Text>
          </Pressable>
          {showClose && (
            <Pressable onPress={handleClose} accessibilityRole="button" accessibilityLabel="Close ad">
              <Text style={{ color: '#fff', fontSize: 12 }}>×</Text>
            </Pressable>
          )}
        </View>
      )}
    </View>
  );
}
