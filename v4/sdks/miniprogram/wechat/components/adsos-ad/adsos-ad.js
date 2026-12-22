'use strict';
const {
  requestAd,
  trackEvent,
  reportAd,
  releaseReservation,
  resolveDualTrackClick,
  resolveSafeLanding,
  COMPLIANCE_I18N_LABELS
} = require('../../index.js');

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
    locale: { type: String, value: 'zh-CN' },
    consent: {
      type: Object,
      value: { region: 'PIPL', piplConsent: false, piplCrossBorderConsent: false }
    }
  },
  data: {
    visible: true,
    decision: null,
    passbackHtml: '',
    rendered: false,
    renderFailed: false,
    feedbackSubmitted: false,
    showFeedbackSheet: false,
    visibleRatioBps: 0,
    localConsentOverride: null,
    adLabel: COMPLIANCE_I18N_LABELS['zh-CN'].adLabel,
    whyThisAdLabel: COMPLIANCE_I18N_LABELS['zh-CN'].whyThisAd,
    doNotSellLabel: COMPLIANCE_I18N_LABELS['zh-CN'].doNotSell,
    reportOrMuteLabel: COMPLIANCE_I18N_LABELS['zh-CN'].reportOrMute,
    feedbackSubmittedLabel: COMPLIANCE_I18N_LABELS['zh-CN'].feedbackSubmitted
  },
  lifetimes: {
    ready() {
      this.loadAd();
    },
    detached() {
      this.cleanupObservers();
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
    async loadAd() {
      if (!this.data.endpoint || !this.data.zoneId) return;
      this.cleanupObservers();
      this._assetLoaded = false;
      this._renderedAtMs = 0;
      this._anchored = false;
      this._continuousStartMs = 0;
      this.setData({ visible: true, rendered: false, renderFailed: false, passbackHtml: '', feedbackSubmitted: false });
      const res = await requestAd(this.buildCfg(), {
        siteId: this.data.siteId,
        zoneId: this.data.zoneId,
        publisherId: this.data.publisherId,
        consent: this.resolveConsent()
      });
      if (res.passback) {
        this.setData({ decision: null, passbackHtml: res.passbackHtml || '' });
        this.triggerEvent('passback', { passbackHtml: res.passbackHtml || '' });
        return;
      }
      if (res.filled && res.decision) {
        const pack = COMPLIANCE_I18N_LABELS[this.data.locale] || COMPLIANCE_I18N_LABELS['zh-CN'];
        const lbl = (res.decision.compliance && res.decision.compliance.ad_label_text) || pack.adLabel;
        this.setData({
          decision: res.decision,
          adLabel: lbl,
          whyThisAdLabel: pack.whyThisAd,
          doNotSellLabel: pack.doNotSell,
          reportOrMuteLabel: pack.reportOrMute,
          feedbackSubmittedLabel: pack.feedbackSubmitted
        });
        // Rich-text / text-only creatives have no bindload event; confirm render after setData callback.
        if (!res.decision.imageUrl && !res.decision.videoUrl) {
          this.onAssetLoad();
        }
      }
    },
    requiresPixelGate(decision) {
      return Boolean(this.data.requireViewportPixelForImpression) ||
        String((decision && decision.format) || '').toLowerCase() === 'native_feed';
    },
    emitGatedImpression() {
      if (!this.data.decision || this.data.rendered || this.data.renderFailed || this.data.passbackHtml) return;
      this._renderedAtMs = Date.now();
      this.setData({ rendered: true });
      void trackEvent(this.buildCfg(), this.data.decision, 'impression', { rendered: true });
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
      this.setData({ renderFailed: true });
      void releaseReservation(this.buildCfg(), this.data.decision, 'asset_load_error');
    },
    startIntersectionObserver() {
      this.cleanupObservers();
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
        this.cleanupObservers();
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
      if (!clickPlan || clickPlan.shouldPostAsyncClick) {
        void trackEvent(this.buildCfg(), this.data.decision, 'click', {
          timeToClickMs: elapsed,
          visibleRatioBps: this.data.visibleRatioBps,
          pageVisible: true
        });
      }
      const target = clickPlan ? clickPlan.url : resolveSafeLanding(this.data.decision);
      if (target) {
        this.triggerEvent('navigate', { url: target });
        if (typeof wx !== 'undefined' && typeof wx.navigateTo === 'function' && target.startsWith('/')) {
          wx.navigateTo({ url: target });
        }
      }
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
      this.setData({ localConsentOverride: nextConsent, consent: nextConsent });
      if (this.data.decision) this.triggerEvent('donotsell', { decision: this.data.decision, consent: nextConsent });
    },
    onOpenFeedback() {
      if (typeof wx !== 'undefined' && typeof wx.showActionSheet === 'function') {
        wx.showActionSheet({
          itemList: FEEDBACK_REASONS.map((r) => r.label),
          success: (res) => {
            const pick = FEEDBACK_REASONS[res.tapIndex] || FEEDBACK_REASONS[0];
            void this.submitFeedback(pick.code, pick.action);
          }
        });
        return;
      }
      this.setData({ showFeedbackSheet: !this.data.showFeedbackSheet });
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
      this.cleanupObservers();
      if (this.data.decision && !this.data.rendered && !this.data.renderFailed && !this.data.passbackHtml) {
        void releaseReservation(this.buildCfg(), this.data.decision, 'user_closed');
      }
      this.setData({ visible: false });
      this.triggerEvent('close');
    },
    cleanupObservers() {
      if (this._viewTimer) {
        clearInterval(this._viewTimer);
        this._viewTimer = null;
      }
      if (this._io) {
        this._io.disconnect();
        this._io = null;
      }
    }
  }
});
