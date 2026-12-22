<template>
  <view v-if="passbackHtml && !closed" class="adsos-banner adsos-passback" :style="{ width: width + 'px', height: height + 'px' }">
    <rich-text :nodes="passbackHtml" />
  </view>
  <view
    v-else-if="decision && !closed"
    class="adsos-banner"
    :style="{ width: width + 'px', height: height + 'px' }"
    @tap="handleClick"
  >
    <view v-if="decision.compliance" class="adsos-compliance-bar">
      <text
        v-if="decision.compliance.ad_label_required || decision.compliance.ad_label_text"
        class="adsos-ad-label"
      >{{ decision.compliance.ad_label_text || localizedLabels.adLabel }}</text>
      <text
        v-if="decision.compliance.ai_generated"
        class="adsos-ai-label"
      >{{ decision.compliance.ai_disclosure_text || localizedLabels.aiLabel }}</text>
      <text
        v-if="decision.compliance.why_this_ad_required && decision.compliance.why_this_ad_url"
        class="adsos-why-link"
        @tap.stop="handleWhyThisAd"
      >{{ localizedLabels.whyThisAd }}</text>
      <text
        v-if="decision.compliance.do_not_sell_link"
        class="adsos-dns-link"
        @tap.stop="handleDoNotSell"
      >{{ localizedLabels.doNotSell }}</text>
      <text
        class="adsos-report-link"
        @tap.stop="handleReportMute"
      >{{ localizedLabels.reportOrMute }}</text>
      <text
        v-if="decision.compliance.one_click_close_required"
        class="adsos-close-btn"
        @tap.stop="handleClose"
      >×</text>
    </view>
    <image
      v-if="decision.imageUrl"
      :src="decision.imageUrl"
      mode="aspectFit"
      class="adsos-banner-img"
      :style="{ width: width + 'px', height: height + 'px' }"
      @load="onImageLoad"
      @error="onImageError"
    />
    <view v-else class="adsos-banner-fallback">
      <text class="adsos-banner-title">{{ decision.title || 'Sponsored' }}</text>
    </view>
  </view>
</template>

<script>
// AdsOS 4.0 uni-app banner component targeting /v1/ad/request, /v1/events/batch,
// /v1/vast, /v1/reservations/release, /v1/public/ad-feedback, /v1/public/cmp/receipt.
// Gates impression emission strictly on @load (releasing holds on @error), renders
// sanitized passback HTML with zero billing beacons, uses uni.createIntersectionObserver
// for real viewport visibility ratios, and tracks uni.onAppShow/onAppHide foreground state.
const adsos = require('./adsos.js');

export default {
  name: 'AdsosBanner',
  props: {
    endpoint: { type: String, required: true },
    eventsOrigin: { type: String, default: '' },
    brandId: { type: String, default: '' },
    siteId: { type: String, required: true },
    zoneId: { type: String, required: true },
    publisherId: { type: String, default: '' },
    locale: { type: String, default: 'en' },
    attestation: { type: Object, default: null },
    consent: { type: Object, default: () => ({ region: 'NONE' }) },
    width: { type: Number, default: 320 },
    height: { type: Number, default: 50 },
    requireViewportPixelForImpression: { type: Boolean, default: false },
  },
  data() {
    return {
      decision: null,
      passbackHtml: '',
      closed: false,
      assetLoaded: false,
      rendered: false,
      renderFailed: false,
      foreground: true,
      anchored: false,
      visibleRatioBps: 0,
      visibleAt: 0,
      continuousStart: 0,
      viewTimer: null,
      intersectionObserver: null,
    };
  },
  computed: {
    localizedLabels() {
      const packs = adsos.COMPLIANCE_I18N_LABELS || {};
      return packs[this.locale] || packs.en || {
        adLabel: 'Sponsored', whyThisAd: 'Why this ad', doNotSell: 'Do Not Sell My Info',
        aiLabel: 'AI-generated', reportOrMute: 'Report / Mute', closeAd: 'Close',
      };
    },
  },
  mounted() {
    if (typeof uni !== 'undefined') {
      if (typeof uni.onAppShow === 'function') {
        uni.onAppShow(this.onAppShowHandler);
      }
      if (typeof uni.onAppHide === 'function') {
        uni.onAppHide(this.onAppHideHandler);
      }
    }
    this.loadAd();
  },
  beforeUnmount() {
    this.cleanup();
  },
  beforeDestroy() {
    this.cleanup();
  },
  methods: {
    onAppShowHandler() {
      this.foreground = true;
    },
    onAppHideHandler() {
      this.foreground = false;
      this.continuousStart = 0;
    },
    buildConfig() {
      const brandId = (this.brandId || '').trim();
      const eventsOrigin = (this.eventsOrigin || '').trim();
      return {
        endpoint: this.endpoint,
        eventsOrigin,
        brandId,
        request(opts) {
          return new Promise((resolve, reject) => {
            const hdr = Object.assign({ 'Content-Type': 'application/json' }, opts.header || {});
            if (brandId && !hdr['X-AdsOS-Brand-ID']) hdr['X-AdsOS-Brand-ID'] = brandId;
            uni.request({
              url: opts.url,
              method: opts.method || 'POST',
              header: hdr,
              data: opts.body,
              success(res) {
                resolve({ status: res.statusCode, body: res.data });
              },
              fail: reject,
            });
          });
        },
      };
    },
    async loadAd() {
      const cfg = this.buildConfig();
      if (this.viewTimer) {
        clearInterval(this.viewTimer);
        this.viewTimer = null;
      }
      if (this.intersectionObserver) {
        this.intersectionObserver.disconnect();
        this.intersectionObserver = null;
      }
      this.closed = false;
      this.passbackHtml = '';
      this.assetLoaded = false;
      this.rendered = false;
      this.renderFailed = false;
      this.anchored = false;
      this.continuousStart = 0;
      try {
        const res = await adsos.requestAd(cfg, {
          brandId: this.brandId,
          siteId: this.siteId,
          zoneId: this.zoneId,
          publisherId: this.publisherId,
          device: {
            type: 'mobile',
            os: 'uni-app',
            language: this.locale,
            width: this.width,
            height: this.height,
            attestation: this.attestation || undefined,
          },
          consent: this.consent,
        });
        if (res.passback) {
          this.decision = null;
          this.passbackHtml = res.passbackHtml || '';
          this.$emit('passback', this.passbackHtml);
          return;
        }
        if (!res.filled || !res.decision) {
          this.decision = null;
          this.$emit('no-fill');
          return;
        }
        this.decision = res.decision;
        this.$emit('filled', res.decision);
        if (!res.decision.imageUrl) {
          this.$nextTick(() => {
            this.onImageLoad();
          });
        }
      } catch (err) {
        this.$emit('error', err);
      }
    },
    handleWhyThisAd() {
      const url = this.decision && this.decision.compliance && this.decision.compliance.why_this_ad_url;
      if (url && (url.indexOf('https://') === 0 || url.indexOf('http://') === 0)) {
        this.$emit('why-this-ad', url);
      }
    },
    handleDoNotSell() {
      if (this.decision) {
        this.$emit('do-not-sell', this.decision);
      }
    },
    async handleReportMute(reasonCode = 'misleading', action = 'report') {
      if (!this.decision) return;
      const d = this.decision;
      this.closed = true;
      await adsos.reportAdFeedback(this.buildConfig(), {
        decision: d,
        siteId: this.siteId,
        zoneId: this.zoneId,
        publisherId: this.publisherId,
        reasonCode,
        action,
      });
      this.$emit('report-feedback', { decision: d, reasonCode, action });
    },
    handleClose() {
      this.closed = true;
      if (this.decision && !this.rendered && !this.renderFailed && !this.passbackHtml) {
        void adsos.releaseOnNoRender(this.buildConfig(), this.decision, 'user_closed');
      }
      this.$emit('close');
    },
    requiresPixelGate(decision) {
      return Boolean(this.requireViewportPixelForImpression) ||
        String((decision && decision.format) || '').toLowerCase() === 'native_feed';
    },
    emitGatedImpression(cfg, decision) {
      if (this.rendered || this.renderFailed || this.passbackHtml) return;
      this.rendered = true;
      this.visibleAt = Date.now();
      void adsos.trackImpression(cfg, decision, true);
    },
    onImageLoad() {
      if (!this.decision || this.assetLoaded || this.renderFailed || this.passbackHtml) return;
      this.assetLoaded = true;
      const cfg = this.buildConfig();
      if (!this.requiresPixelGate(this.decision) || this.visibleRatioBps > 0) {
        this.emitGatedImpression(cfg, this.decision);
      }
      this.startIntersectionObserver(cfg, this.decision);
    },
    onImageError() {
      if (!this.decision || this.renderFailed || this.rendered || this.passbackHtml) return;
      this.renderFailed = true;
      void adsos.releaseOnNoRender(this.buildConfig(), this.decision, 'asset_load_error');
      this.$emit('error', new Error('asset_load_error'));
    },
    startIntersectionObserver(cfg, decision) {
      if (this.intersectionObserver) {
        this.intersectionObserver.disconnect();
        this.intersectionObserver = null;
      }
      if (typeof uni !== 'undefined' && typeof uni.createIntersectionObserver === 'function') {
        const observer = uni.createIntersectionObserver(this, { thresholds: [0, 0.3, 0.5, 1] });
        observer.relativeToViewport().observe('.adsos-banner', (res) => {
          this.visibleRatioBps = Math.max(0, Math.min(10000, Math.round((res.intersectionRatio || 0) * 10000)));
          if (this.assetLoaded && !this.rendered && this.foreground && this.visibleRatioBps > 0) {
            this.emitGatedImpression(cfg, decision);
          }
        });
        this.intersectionObserver = observer;
      }
      if (this.viewTimer) clearInterval(this.viewTimer);
      const isVideo = String(decision.kind || '').toLowerCase() === 'video' || Boolean(decision.videoUrl);
      const minVisibleMs = isVideo ? 2050 : 1050;
      this.viewTimer = setInterval(() => {
        if (!this.decision || this.decision !== decision || this.renderFailed || this.passbackHtml) {
          clearInterval(this.viewTimer);
          this.viewTimer = null;
          return;
        }
        if (!this.rendered) {
          if (this.assetLoaded && this.foreground && this.visibleRatioBps > 0) {
            this.emitGatedImpression(cfg, decision);
          } else {
            return;
          }
        }
        const minBps = this.width * this.height >= 242500 ? 3000 : 5000;
        if (!this.foreground || this.visibleRatioBps < minBps) {
          this.continuousStart = 0;
          return;
        }
        const now = Date.now();
        if (!this.anchored) {
          this.anchored = true;
          this.continuousStart = now;
          void adsos.trackViewability(cfg, decision, this.visibleRatioBps, 0, true);
          return;
        }
        if (!this.continuousStart) {
          this.continuousStart = now;
          return;
        }
        const elapsed = now - this.continuousStart;
        if (elapsed >= minVisibleMs) {
          clearInterval(this.viewTimer);
          this.viewTimer = null;
          void adsos.trackViewability(cfg, decision, this.visibleRatioBps, elapsed, true);
        }
      }, 100);
    },
    handleClick() {
      if (!this.decision || this.passbackHtml) return;
      const cfg = this.buildConfig();
      const elapsed = this.visibleAt > 0 ? Math.max(0, Date.now() - this.visibleAt) : undefined;
      const clickPlan = adsos.resolveDualTrackClick(this.decision);
      if (!clickPlan || clickPlan.shouldPostAsyncClick) {
        void adsos.trackClick(cfg, this.decision, {
          visibleRatioBps: this.visibleRatioBps,
          timeToClickMs: elapsed,
          pageVisible: this.foreground,
        });
      }
      const target = clickPlan ? clickPlan.url : adsos.resolveSafeLanding(this.decision);
      if (target) {
        this.$emit('open-landing', target);
      }
    },
    cleanup() {
      if (this.viewTimer) {
        clearInterval(this.viewTimer);
        this.viewTimer = null;
      }
      if (this.intersectionObserver) {
        this.intersectionObserver.disconnect();
        this.intersectionObserver = null;
      }
      if (typeof uni !== 'undefined') {
        if (typeof uni.offAppShow === 'function') uni.offAppShow(this.onAppShowHandler);
        if (typeof uni.offAppHide === 'function') uni.offAppHide(this.onAppHideHandler);
      }
      if (this.decision && !this.rendered && !this.renderFailed && !this.passbackHtml) {
        void adsos.releaseOnNoRender(this.buildConfig(), this.decision, 'component_destroyed');
      }
    },
  },
};
</script>

<style scoped>
.adsos-banner {
  position: relative;
  overflow: hidden;
  display: flex;
  align-items: center;
  justify-content: center;
}
.adsos-compliance-bar {
  position: absolute;
  top: 2px;
  right: 2px;
  z-index: 2;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 2px 6px;
  border-radius: 4px;
  background: rgba(15, 23, 42, 0.78);
  color: #ffffff;
  font-size: 10px;
}
.adsos-why-link {
  text-decoration: underline;
}
.adsos-close-btn {
  padding: 0 4px;
  font-weight: 700;
}
.adsos-banner-img {
  display: block;
}
.adsos-banner-title {
  font-size: 14px;
}
</style>
