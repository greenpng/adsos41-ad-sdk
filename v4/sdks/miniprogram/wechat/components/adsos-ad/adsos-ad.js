'use strict';
const sdk = require('../../index.js');
const {
  requestAd,
  trackEvent,
  reportAd,
  releaseReservation,
  resolveDualTrackClick,
  resolveSafeLanding,
  COMPLIANCE_I18N_LABELS
} = sdk;
const trackVastComplete = typeof sdk.trackVastComplete === 'function' ? sdk.trackVastComplete : async () => ({ status: 204 });
const resolveZoneControls = typeof sdk.resolveZoneControls === 'function' ? sdk.resolveZoneControls : () => ({});
const resolveRewardDisplay = typeof sdk.resolveRewardDisplay === 'function'
  ? sdk.resolveRewardDisplay
  : (_dec, loc) => {
      const isZh = String(loc || 'zh-CN').indexOf('zh') === 0;
      return {
        hasPolicy: false,
        rewardAmount: 0,
        rewardItem: '',
        rewardLabel: '',
        formatWatching: (rem) => (isZh ? ('观看 ' + rem + 's 解锁奖励') : ('Reward in ' + rem + 's')),
        formatUnlocked: () => (isZh ? '已解锁奖励 ✓' : 'Reward Unlocked ✓')
      };
    };
const recordCreativeClickHide = typeof sdk.recordCreativeClickHide === 'function' ? sdk.recordCreativeClickHide : () => false;
const isCreativeHidden = typeof sdk.isCreativeHidden === 'function' ? sdk.isCreativeHidden : () => false;
const buildStyleVarString = typeof sdk.buildStyleVarString === 'function' ? sdk.buildStyleVarString : () => '';
const resolvePresentation = typeof sdk.resolvePresentation === 'function' ? sdk.resolvePresentation : () => 'banner';

const FEEDBACK_REASONS = [
  { code: 'misleading', action: 'report', label: '误导 / 虚假宣传' },
  { code: 'irrelevant', action: 'report', label: '不感兴趣' },
  { code: 'repetitive', action: 'mute', label: '屏蔽此广告' },
  { code: 'offensive', action: 'report', label: '内容不适' }
];

Component({
  properties: {
    endpoint: { type: String, value: '' },
    eventsOrigin: { type: String, value: '' },
    brandId: { type: String, value: '' },
    siteId: { type: String, value: '' },
    zoneId: { type: String, value: '' },
    publisherId: { type: String, value: '' },
    presentation: { type: String, value: '' },
    countdownSec: { type: Number, value: 0 },
    width: { type: Number, value: 0 },
    height: { type: Number, value: 0 },
    locale: { type: String, value: 'zh-CN' },
    requireViewportPixelForImpression: { type: Boolean, value: false },
    consent: {
      type: Object,
      value: { region: 'PIPL', piplConsent: false, piplCrossBorderConsent: false }
    }
  },
  data: {
    visible: true,
    decision: null,
    presentationMode: 'banner',
    imageMode: 'aspectFit',
    mediaWrapStyle: '',
    styleVars: buildStyleVarString(null),
    slotSizeStyle: '',
    passbackHtml: '',
    rendered: false,
    renderFailed: false,
    feedbackSubmitted: false,
    showFeedbackSheet: false,
    visibleRatioBps: 0,
    countdownRemaining: 0,
    canCloseModal: true,
    rewardState: 'watching',
    rewardUnlocked: false,
    showEndCard: false,
    rewardCapsuleText: '',
    promoCode: '',
    videoMuted: true,
    ctaText: '立即查看',
    sponsorName: '精选推荐',
    brandInitials: 'AD',
    localConsentOverride: null,
    adLabel: COMPLIANCE_I18N_LABELS['zh-CN'].adLabel,
    whyThisAdLabel: COMPLIANCE_I18N_LABELS['zh-CN'].whyThisAd,
    doNotSellLabel: COMPLIANCE_I18N_LABELS['zh-CN'].doNotSell,
    reportOrMuteLabel: COMPLIANCE_I18N_LABELS['zh-CN'].reportOrMute,
    feedbackSubmittedLabel: COMPLIANCE_I18N_LABELS['zh-CN'].feedbackSubmitted,
    closeAdLabel: COMPLIANCE_I18N_LABELS['zh-CN'].closeAd
  },
  lifetimes: {
    ready() {
      this._foreground = true;
      this._detached = false;
      this._verifying = false;
      if (typeof wx !== 'undefined') {
        this._onAppShow = () => { this._foreground = true; };
        this._onAppHide = () => { this._foreground = false; this._continuousStartMs = 0; };
        if (typeof wx.onAppShow === 'function') wx.onAppShow(this._onAppShow);
        if (typeof wx.onAppHide === 'function') wx.onAppHide(this._onAppHide);
      }
      this.loadAd();
    },
    detached() {
      this._detached = true;
      this._verifying = false;
      this.cleanupObservers();
      if (typeof wx !== 'undefined') {
        if (this._onAppShow && typeof wx.offAppShow === 'function') wx.offAppShow(this._onAppShow);
        if (this._onAppHide && typeof wx.offAppHide === 'function') wx.offAppHide(this._onAppHide);
      }
      if (this.data.decision && !this.data.rendered && !this.data.renderFailed && !this.data.passbackHtml) {
        void releaseReservation(this.buildCfg(), this.data.decision, 'component_detached');
      }
    }
  },
  methods: {
    buildCfg() {
      return { endpoint: this.data.endpoint, eventsOrigin: this.data.eventsOrigin, brandId: this.data.brandId };
    },
    resolveConsent() {
      const defaults = { region: 'PIPL', piplConsent: false, piplCrossBorderConsent: false };
      const propConsent = (this.data && this.data.consent && typeof this.data.consent === 'object') ? this.data.consent : {};
      const override = (this.data && this.data.localConsentOverride && typeof this.data.localConsentOverride === 'object') ? this.data.localConsentOverride : {};
      return Object.assign({}, defaults, propConsent, override);
    },
    formatRewardCapsule(remaining, unlocked, decOverride) {
      const rp = resolveRewardDisplay(decOverride || this.data.decision, this.data.locale);
      return unlocked ? rp.formatUnlocked() : rp.formatWatching(remaining);
    },
    applyDecision(dec) {
      if (!dec) return;
      if (isCreativeHidden(dec)) {
        this.setData({ visible: false, decision: null });
        return;
      }
      const pack = COMPLIANCE_I18N_LABELS[this.data.locale] || COMPLIANCE_I18N_LABELS['zh-CN'];
      const isZh = String(this.data.locale || 'zh-CN').indexOf('zh') === 0;
      const mode = resolvePresentation(dec, this.data.presentation);
      const zc = resolveZoneControls(dec);
      const lbl = (dec.compliance && dec.compliance.ad_label_text) || pack.adLabel;
      const styleVars = buildStyleVarString(dec.style || null, { zoneControls: zc });
      const w = Number(this.data.width || dec.width || 0);
      const h = Number(this.data.height || dec.height || 0);
      const dw = Number(dec.width || w || 0);
      const dh = Number(dec.height || h || 0);
      const isWideBanner = (dw > 0 && dh > 0 && (dw / dh) > 2.1) || /^(?:320x50|728x90|468x60|970x90)$/i.test(String(dec.format || ''));
      const imageMode = (mode === 'banner' || isWideBanner) ? 'aspectFit' : 'aspectFill';
      const mediaWrapStyle = (mode !== 'banner' && isWideBanner && dw > 0 && dh > 0)
        ? ('height:auto;min-height:50px;aspect-ratio:' + dw + '/' + dh + ';')
        : '';
      const slotSizeStyle = mode === 'banner' && w > 0 && h > 0 ? ('width:' + w + 'px;height:' + h + 'px;') : '';
      const rawSponsor = String(dec.sponsor || dec.sponsorName || dec.brandName || (isZh ? '精选品牌' : 'Sponsored'));
      const initials = rawSponsor.replace(/[^A-Za-z0-9\u4e00-\u9fff]/g, '').slice(0, 2).toUpperCase() || 'AD';
      const zcCloseDelay = zc.closeDelaySec != null ? zc.closeDelaySec : null;
      const defaultCountdown = mode === 'rewarded'
        ? Math.max(1, Number(this.data.countdownSec || dec.durationSec || 15))
        : (mode === 'interstitial'
          ? Math.max(0, Number(zcCloseDelay != null ? zcCloseDelay : (this.data.countdownSec || dec.countdownSec || 5)))
          : (zcCloseDelay != null ? zcCloseDelay : 0));
      const canCloseModal = defaultCountdown <= 0;
      const promoCode = String(dec.promoCode || dec.promo_code || '').trim().slice(0, 40);
      const videoMuted = zc.videoStartMuted != null ? Boolean(zc.videoStartMuted) : true;

      this.setData({
        decision: dec,
        presentationMode: mode,
        imageMode: imageMode,
        mediaWrapStyle: mediaWrapStyle,
        styleVars: styleVars,
        slotSizeStyle: slotSizeStyle,
        adLabel: lbl,
        whyThisAdLabel: pack.whyThisAd,
        doNotSellLabel: pack.doNotSell,
        reportOrMuteLabel: pack.reportOrMute,
        feedbackSubmittedLabel: pack.feedbackSubmitted,
        closeAdLabel: pack.closeAd,
        ctaText: String(dec.cta || (isZh ? '立即了解' : 'Learn More')),
        sponsorName: rawSponsor,
        brandInitials: initials,
        promoCode: promoCode,
        videoMuted: videoMuted,
        countdownRemaining: defaultCountdown,
        canCloseModal: canCloseModal,
        rewardState: 'watching',
        rewardUnlocked: false,
        showEndCard: false,
        rewardCapsuleText: mode === 'rewarded' ? this.formatRewardCapsule(defaultCountdown, false, dec) : ''
      });

      if (defaultCountdown > 0) {
        this.startModalCountdown();
      }
      if (!dec.imageUrl && !dec.videoUrl) {
        this.onAssetLoad();
      }
    },
    setForeground(active) {
      this._foreground = Boolean(active);
      if (!this._foreground) this._continuousStartMs = 0;
    },
    startModalCountdown() {
      if (this._countdownTimer) {
        clearInterval(this._countdownTimer);
        this._countdownTimer = null;
      }
      if (this.data.countdownRemaining <= 0) {
        this.setData({ canCloseModal: true });
        return;
      }
      this._countdownTimer = setInterval(() => {
        this.tickCountdown();
      }, 1000);
    },
    tickCountdown() {
      if (!this.data.decision || !this.data.visible || this.data.renderFailed) return;
      if (this._foreground === false) return;
      if (this.data.presentationMode === 'rewarded' && (this.data.decision.videoUrl || this.data.decision.imageUrl) && !this._assetLoaded) return;
      const next = Math.max(0, Number(this.data.countdownRemaining || 0) - 1);
      if (next <= 0) {
        if (this._countdownTimer) {
          clearInterval(this._countdownTimer);
          this._countdownTimer = null;
        }
        if (this.data.presentationMode === 'rewarded') {
          this.unlockReward();
        } else {
          this.setData({ countdownRemaining: 0, canCloseModal: true });
        }
        return;
      }
      this.setData({
        countdownRemaining: next,
        rewardCapsuleText: this.data.presentationMode === 'rewarded' ? this.formatRewardCapsule(next, false) : ''
      });
    },
    onVideoEnded() {
      if (this.data.presentationMode === 'rewarded' && !this.data.renderFailed) {
        this.unlockReward();
      }
    },
    unlockReward() {
      if (!this.data.decision || !this.data.visible || this._detached || this._verifying || this.data.rewardUnlocked || this.data.rewardState === 'verifying' || this.data.renderFailed) return;
      this._verifying = true;
      if (this._countdownTimer) {
        clearInterval(this._countdownTimer);
        this._countdownTimer = null;
      }
      const dec = this.data.decision;
      const activeReqId = dec.requestId;
      const rp = resolveRewardDisplay(dec, this.data.locale);
      const cfg = this.buildCfg();
      const isStillValid = () => Boolean(
        !this._detached &&
        this.data.visible &&
        !this.data.renderFailed &&
        !this.data.rewardUnlocked &&
        this.data.decision &&
        this.data.decision.requestId === activeReqId
      );
      const finishGrant = () => {
        if (!isStillValid()) return;
        this.setData({
          countdownRemaining: 0,
          canCloseModal: true,
          rewardState: 'granted',
          rewardUnlocked: true,
          showEndCard: true,
          rewardCapsuleText: this.formatRewardCapsule(0, true, dec)
        });
        this.triggerEvent('reward', {
          decision: dec,
          rewardUnlocked: true,
          rewardAmount: rp.rewardAmount,
          rewardItem: rp.rewardItem,
          rewardLabel: rp.rewardLabel
        });
      };
      if (!cfg.endpoint) {
        this._verifying = false;
        finishGrant();
        return;
      }
      const isZh = String(this.data.locale || 'zh-CN').indexOf('zh') === 0;
      this.setData({
        countdownRemaining: 0,
        rewardState: 'verifying',
        rewardCapsuleText: isZh ? '奖励验证中…' : 'Verifying reward…'
      });
      const eventType = dec.videoUrl ? 'vast_complete' : 'reward_complete';
      return Promise.resolve(trackVastComplete(cfg, dec, 10000, eventType)).then((res) => {
        this._verifying = false;
        if (!isStillValid()) return;
        if (!res || res.rewardClaimed !== true) {
          this.setData({
            canCloseModal: true,
            rewardState: 'rejected',
            rewardUnlocked: false,
            rewardCapsuleText: isZh ? '奖励未发放' : 'Reward unavailable'
          });
          this.triggerEvent('rewardrejected', { decision: dec, reason: (res && res.rewardStatus) || ('http_' + ((res && res.status) || 0)) });
          return;
        }
        finishGrant();
      }).catch(() => {
        this._verifying = false;
        if (!isStillValid()) return;
        this.setData({
          canCloseModal: true,
          rewardState: 'rejected',
          rewardUnlocked: false,
          rewardCapsuleText: isZh ? '奖励未发放' : 'Reward unavailable'
        });
        this.triggerEvent('rewardrejected', { decision: dec, reason: 'network_error' });
      });
    },
    async loadAd() {
      if (!this.data.endpoint || !this.data.zoneId) return;
      this.cleanupObservers();
      this._detached = false;
      this._verifying = false;
      this._assetLoaded = false;
      this._renderedAtMs = 0;
      this._anchored = false;
      this._continuousStartMs = 0;
      this.setData({
        visible: true,
        rendered: false,
        renderFailed: false,
        passbackHtml: '',
        feedbackSubmitted: false,
        showFeedbackSheet: false,
        rewardUnlocked: false,
        showEndCard: false
      });
      const res = await requestAd(this.buildCfg(), {
        siteId: this.data.siteId,
        zoneId: this.data.zoneId,
        publisherId: this.data.publisherId,
        presentation: this.data.presentation || undefined,
        consent: this.resolveConsent()
      });
      if (res.passback) {
        this.setData({ decision: null, passbackHtml: res.passbackHtml || '' });
        this.triggerEvent('passback', { passbackHtml: res.passbackHtml || '' });
        return;
      }
      if (res.filled && res.decision) {
        this.applyDecision(res.decision);
      }
    },
    requiresPixelGate(decision) {
      const zc = resolveZoneControls(decision);
      return Boolean(this.data.requireViewportPixelForImpression) ||
        Boolean(zc.appNativeRequireViewport1px) ||
        String((decision && decision.format) || '').toLowerCase() === 'native_feed';
    },
    emitGatedImpression() {
      if (!this.data.decision || this.data.rendered || this.data.renderFailed || this.data.passbackHtml) return;
      this._renderedAtMs = Date.now();
      this.setData({ rendered: true });
      const cfg = this.buildCfg();
      if (cfg.endpoint) {
        void trackEvent(cfg, this.data.decision, 'impression', { rendered: true }).catch(() => {});
      }
    },
    onAssetLoad() {
      if (!this.data.decision || this._assetLoaded || this.data.renderFailed || this.data.passbackHtml) return;
      this._assetLoaded = true;
      if (!this.requiresPixelGate(this.data.decision) || this.data.visibleRatioBps > 0) {
        this.emitGatedImpression();
      }
      this.startIntersectionObserver();
    },
    onAssetError() {
      if (!this.data.decision || this.data.renderFailed || this.data.rendered || this.data.passbackHtml) return;
      const patch = { renderFailed: true };
      if (this.data.presentationMode === 'rewarded') {
        patch.rewardState = 'rejected';
        patch.canCloseModal = true;
        if (this._countdownTimer) {
          clearInterval(this._countdownTimer);
          this._countdownTimer = null;
        }
      }
      this.setData(patch);
      if (this.data.presentationMode === 'rewarded') {
        this.triggerEvent('rewardrejected', { decision: this.data.decision, reason: 'asset_load_error' });
      }
      void releaseReservation(this.buildCfg(), this.data.decision, 'asset_load_error');
    },
    startIntersectionObserver() {
      this.cleanupViewabilityObservers();
      if (typeof wx !== 'undefined' && typeof this.createIntersectionObserver === 'function') {
        const io = this.createIntersectionObserver({ thresholds: [0, 0.5, 1] });
        io.relativeToViewport().observe('.adsos-mp-ad', (res) => {
          const ratioBps = Math.max(0, Math.min(10000, Math.round((res.intersectionRatio || 0) * 10000)));
          this.setData({ visibleRatioBps: ratioBps });
          this.evaluateViewability(ratioBps);
        });
        this._io = io;
      }
      this._viewTimer = setInterval(() => {
        this.evaluateViewability(this.data.visibleRatioBps);
      }, 200);
    },
    evaluateViewability(ratioBps) {
      if (!this.data.decision || this.data.renderFailed || this.data.passbackHtml) return;
      if (!this.data.rendered) {
        if (this._assetLoaded && ratioBps > 0) {
          this.emitGatedImpression();
        } else {
          return;
        }
      }
      if (ratioBps < 5000) {
        this._continuousStartMs = 0;
        return;
      }
      const isVideo = String(this.data.decision.kind || '').toLowerCase() === 'video' || Boolean(this.data.decision.videoUrl);
      const minVisibleMs = isVideo ? 2000 : 1000;
      const now = Date.now();
      if (!this._anchored) {
        this._anchored = true;
        this._continuousStartMs = now;
        void trackEvent(this.buildCfg(), this.data.decision, 'viewability', {
          visibleRatioBps: ratioBps,
          continuousVisibleMs: 0,
          pageVisible: true
        });
        return;
      }
      if (!this._continuousStartMs) {
        this._continuousStartMs = now;
        return;
      }
      const elapsed = now - this._continuousStartMs;
      if (elapsed >= minVisibleMs) {
        this.cleanupViewabilityObservers();
        void trackEvent(this.buildCfg(), this.data.decision, 'viewability', {
          visibleRatioBps: ratioBps,
          continuousVisibleMs: elapsed,
          pageVisible: true
        });
      }
    },
    onTap() {
      if (!this.data.decision || this.data.passbackHtml) return;
      const elapsed = this._renderedAtMs > 0 ? Math.max(0, Date.now() - this._renderedAtMs) : 0;
      const clickPlan = resolveDualTrackClick(this.data.decision);
      const cfg = this.buildCfg();
      if (cfg.endpoint && (!clickPlan || clickPlan.shouldPostAsyncClick)) {
        void trackEvent(cfg, this.data.decision, 'click', {
          timeToClickMs: elapsed,
          visibleRatioBps: this.data.visibleRatioBps,
          pageVisible: true
        }).catch(() => {});
      }
      const target = clickPlan ? clickPlan.url : resolveSafeLanding(this.data.decision);
      if (recordCreativeClickHide(this.data.decision)) {
        this.cleanupObservers();
        this.setData({ visible: false });
      }
      if (target) {
        this.triggerEvent('navigate', { url: target });
        if (typeof wx !== 'undefined' && typeof wx.navigateTo === 'function' && target.startsWith('/')) {
          wx.navigateTo({ url: target });
        }
      }
    },
    onCopyPromo() {
      const code = this.data.promoCode;
      if (!code) return;
      if (typeof wx !== 'undefined' && typeof wx.setClipboardData === 'function') {
        wx.setClipboardData({ data: code });
      }
      this.triggerEvent('promocopy', { promoCode: code });
    },
    onWhyThisAd() {
      const url = this.data.decision && this.data.decision.compliance && this.data.decision.compliance.why_this_ad_url;
      if (url && (url.indexOf('https://') === 0 || url.indexOf('http://') === 0)) {
        this.triggerEvent('whythisad', { url });
      }
    },
    onDoNotSell() {
      const nextConsent = Object.assign({}, this.resolveConsent(), {
        doNotSell: true,
        piplConsent: false,
        piplCrossBorderConsent: false
      });
      this.setData({ localConsentOverride: nextConsent, consent: nextConsent, showFeedbackSheet: false });
      if (this.data.decision) this.triggerEvent('donotsell', { decision: this.data.decision, consent: nextConsent });
    },
    onOpenFeedback() {
      if (typeof wx !== 'undefined' && typeof wx.showActionSheet === 'function' && this.data.presentationMode === 'banner') {
        this.setData({ showFeedbackSheet: !this.data.showFeedbackSheet });
        return;
      }
      this.setData({ showFeedbackSheet: !this.data.showFeedbackSheet });
    },
    onDismissFeedback() {
      this.setData({ showFeedbackSheet: false });
    },
    onSelectFeedback(e) {
      const ds = (e && e.currentTarget && e.currentTarget.dataset) || {};
      void this.submitFeedback(ds.reason || 'misleading', ds.action || 'report');
    },
    async submitFeedback(reasonCode, action) {
      if (!this.data.decision) return;
      this.cleanupObservers();
      await reportAd(this.buildCfg(), {
        decision: this.data.decision,
        siteId: this.data.siteId,
        zoneId: this.data.zoneId,
        publisherId: this.data.publisherId,
        reasonCode: reasonCode || 'misleading',
        action: action || 'report'
      });
      this.setData({ visible: false, showFeedbackSheet: false, feedbackSubmitted: true });
      this.triggerEvent('feedback', { reasonCode, action });
    },
    onClose() {
      if ((this.data.presentationMode === 'interstitial' || this.data.presentationMode === 'rewarded') && !this.data.canCloseModal) {
        return;
      }
      this.cleanupObservers();
      this._verifying = false;
      if (this.data.decision && !this.data.rendered && !this.data.renderFailed && !this.data.passbackHtml) {
        void releaseReservation(this.buildCfg(), this.data.decision, 'user_closed');
      }
      this.setData({ visible: false, showFeedbackSheet: false });
      this.triggerEvent('close', { completed: this.data.rewardUnlocked });
    },
    cleanupViewabilityObservers() {
      if (this._viewTimer) {
        clearInterval(this._viewTimer);
        this._viewTimer = null;
      }
      if (this._io) {
        this._io.disconnect();
        this._io = null;
      }
    },
    cleanupObservers() {
      this.cleanupViewabilityObservers();
      if (this._countdownTimer) {
        clearInterval(this._countdownTimer);
        this._countdownTimer = null;
      }
    }
  }
});
