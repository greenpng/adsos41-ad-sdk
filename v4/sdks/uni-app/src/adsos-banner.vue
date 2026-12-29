<template>
  <view
    v-if="passbackHtml && !closed"
    class="adsos-banner adsos-passback"
    :style="bannerContainerStyle"
  >
    <rich-text :nodes="passbackHtml" />
  </view>

  <view
    v-else-if="decision && !closed"
    class="adsos-slot"
    :class="'adsos-mode-' + presentationMode"
    :style="rootStyle"
  >
    <!-- 1. BANNER: Exact unclipped width x height; short <=60px strips dock pill cleanly above creative (0px CTA overlap) -->
    <view v-if="presentationMode === 'banner'" class="adsos-banner-shell" :style="{ width: effectiveBannerWidth + 'px', maxWidth: '100%' }">
      <view v-if="isShortStripBanner" class="adsos-strip-topbar">
        <view class="adsos-corner-pill adsos-corner-pill-strip" @tap.stop="toggleFeedback">
          <text class="adsos-corner-label">{{ adBadgeText }} · ⓘ</text>
          <text v-if="decision.compliance && decision.compliance.ai_generated" class="adsos-ai-pill">AI</text>
          <text
            v-if="decision.compliance && decision.compliance.one_click_close_required"
            class="adsos-pill-close"
            @tap.stop="handleClose"
          >×</text>
        </view>
      </view>
      <view
        class="adsos-banner"
        :style="bannerContainerStyle"
      >
        <video
          v-if="decision.videoUrl"
          :src="decision.videoUrl"
          :poster="decision.imageUrl || ''"
          controls
          :muted="videoMuted"
          class="adsos-banner-video"
          @play="onImageLoad"
          @error="onImageError"
        />
        <image
          v-else-if="decision.imageUrl"
          :src="decision.imageUrl"
          :mode="creativeImageMode"
          class="adsos-banner-img"
          :style="bannerImgStyle"
          @tap="handleClick"
          @load="onImageLoad"
          @error="onImageError"
        />
        <view v-else class="adsos-banner-fallback" @tap="handleClick">
          <text class="adsos-banner-title">{{ decision.title || localizedLabels.adLabel }}</text>
        </view>
        <view v-if="!isShortStripBanner" class="adsos-corner-pill" @tap.stop="toggleFeedback">
          <text class="adsos-corner-label">{{ adBadgeText }} · ⓘ</text>
          <text v-if="decision.compliance && decision.compliance.ai_generated" class="adsos-ai-pill">AI</text>
          <text
            v-if="decision.compliance && decision.compliance.one_click_close_required"
            class="adsos-pill-close"
            @tap.stop="handleClose"
          >×</text>
        </view>
      </view>
    </view>

    <!-- 2. NATIVE: Editorial feed card supporting L1/L2 tokens and block ordering (2-column safe when direction==='row') -->
    <view
      v-else-if="presentationMode === 'native'"
      class="adsos-native-card"
      :class="{ 'adsos-native-card-row': isRowNativeLayout }"
      :style="nativeCardStyle"
    >
      <template v-if="isRowNativeLayout">
        <view
          v-if="decision.videoUrl || decision.imageUrl"
          class="adsos-native-media-wrap adsos-native-media-row"
          :style="nativeMediaWrapStyle"
        >
          <video
            v-if="decision.videoUrl"
            :src="decision.videoUrl"
            :poster="decision.imageUrl || ''"
            controls
            :muted="videoMuted"
            class="adsos-native-video"
            @play="onImageLoad"
            @error="onImageError"
          />
          <image
            v-else
            :src="decision.imageUrl"
            :mode="creativeImageMode"
            class="adsos-native-img"
            :style="nativeMediaImgStyle"
            @tap="handleClick"
            @load="onImageLoad"
            @error="onImageError"
          />
          <view class="adsos-corner-pill" @tap.stop="toggleFeedback">
            <text class="adsos-corner-label">{{ adBadgeText }} · ⓘ</text>
          </view>
        </view>
        <view class="adsos-native-copy-col" @tap="handleClick">
          <template v-for="(blk, idx) in nonMediaLayoutBlocks" :key="blk + '_row_' + idx">
            <view v-if="blk === 'sponsor' || blk === 'badge'" class="adsos-native-head">
              <image v-if="decision.iconUrl" :src="decision.iconUrl" mode="aspectFill" class="adsos-avatar-img" />
              <view v-else class="adsos-avatar"><text>{{ brandInitials }}</text></view>
              <view class="adsos-native-meta">
                <text class="adsos-sponsor">{{ sponsorName }}</text>
                <text v-if="decision.compliance && decision.compliance.ai_generated" class="adsos-ai-text">
                  {{ decision.compliance.ai_disclosure_text || localizedLabels.aiLabel }}
                </text>
              </view>
              <view v-if="!decision.imageUrl && !decision.videoUrl" class="adsos-corner-pill adsos-corner-pill-inline" @tap.stop="toggleFeedback">
                <text class="adsos-corner-label">{{ adBadgeText }} · ⓘ</text>
              </view>
            </view>
            <text v-else-if="blk === 'title'" class="adsos-native-title">{{ decision.title || sponsorName }}</text>
            <text v-else-if="(blk === 'body' || blk === 'text') && decision.body" class="adsos-native-body">{{ decision.body }}</text>
            <view v-else-if="blk === 'cta'" class="adsos-native-footer">
              <view v-if="promoCode" class="adsos-promo-pill" @tap.stop="handleCopyPromo"><text>Code: {{ promoCode }}</text></view>
              <text v-else class="adsos-native-ad-tag">{{ adBadgeText }}</text>
              <view class="adsos-cta-pill"><text>{{ ctaText }}</text></view>
            </view>
          </template>
        </view>
      </template>
      <template v-else v-for="(blk, idx) in layoutConfig.blocks" :key="blk + '_' + idx">
        <view
          v-if="(blk === 'media' || blk === 'image' || blk === 'video') && (decision.videoUrl || decision.imageUrl)"
          class="adsos-native-media-wrap"
          :style="nativeMediaWrapStyle"
        >
          <video
            v-if="decision.videoUrl"
            :src="decision.videoUrl"
            :poster="decision.imageUrl || ''"
            controls
            :muted="videoMuted"
            class="adsos-native-video"
            @play="onImageLoad"
            @error="onImageError"
          />
          <image
            v-else
            :src="decision.imageUrl"
            :mode="creativeImageMode"
            class="adsos-native-img"
            :style="nativeMediaImgStyle"
            @tap="handleClick"
            @load="onImageLoad"
            @error="onImageError"
          />
          <view class="adsos-corner-pill" @tap.stop="toggleFeedback">
            <text class="adsos-corner-label">{{ adBadgeText }} · ⓘ</text>
          </view>
        </view>
        <view v-else-if="blk === 'sponsor' || blk === 'badge'" class="adsos-native-head" @tap="handleClick">
          <image v-if="decision.iconUrl" :src="decision.iconUrl" mode="aspectFill" class="adsos-avatar-img" />
          <view v-else class="adsos-avatar"><text>{{ brandInitials }}</text></view>
          <view class="adsos-native-meta">
            <text class="adsos-sponsor">{{ sponsorName }}</text>
            <text v-if="decision.compliance && decision.compliance.ai_generated" class="adsos-ai-text">
              {{ decision.compliance.ai_disclosure_text || localizedLabels.aiLabel }}
            </text>
          </view>
          <view v-if="!decision.imageUrl && !decision.videoUrl" class="adsos-corner-pill adsos-corner-pill-inline" @tap.stop="toggleFeedback">
            <text class="adsos-corner-label">{{ adBadgeText }} · ⓘ</text>
          </view>
        </view>
        <text v-else-if="blk === 'title'" class="adsos-native-title" @tap="handleClick">{{ decision.title || sponsorName }}</text>
        <text v-else-if="(blk === 'body' || blk === 'text') && decision.body" class="adsos-native-body" @tap="handleClick">{{ decision.body }}</text>
        <view v-else-if="blk === 'cta'" class="adsos-native-footer" @tap="handleClick">
          <view v-if="promoCode" class="adsos-promo-pill" @tap.stop="handleCopyPromo"><text>Code: {{ promoCode }}</text></view>
          <text v-else class="adsos-native-ad-tag">{{ adBadgeText }}</text>
          <view class="adsos-cta-pill"><text>{{ ctaText }}</text></view>
        </view>
      </template>
    </view>

    <!-- 3. DPA: Dynamic Product Ads horizontal scroll-view carousel -->
    <view v-else-if="presentationMode === 'dpa'" class="adsos-dpa-wrap">
      <view class="adsos-dpa-header">
        <view class="adsos-dpa-brand-row">
          <view class="adsos-avatar"><text>{{ brandInitials }}</text></view>
          <view class="adsos-dpa-brand-copy">
            <text class="adsos-dpa-title">{{ decision.title || sponsorName }}</text>
            <text class="adsos-sponsor">{{ sponsorName }}</text>
          </view>
        </view>
        <view class="adsos-corner-pill adsos-corner-pill-inline" @tap.stop="toggleFeedback">
          <text class="adsos-corner-label">{{ adBadgeText }} · ⓘ</text>
        </view>
      </view>
      <scroll-view scroll-x="true" class="adsos-dpa-scroll">
        <view class="adsos-dpa-track">
          <view
            v-for="(item, pIdx) in dpaProducts"
            :key="item.sku || item.id || pIdx"
            class="adsos-dpa-card"
            @tap.stop="handleProductClick(item)"
          >
            <view class="adsos-dpa-img-wrap">
              <image
                v-if="item.imageUrl"
                :src="item.imageUrl"
                mode="aspectFit"
                class="adsos-dpa-img"
                @load="onImageLoad"
                @error="onImageError"
              />
              <view v-else class="adsos-dpa-img-fallback"><text>{{ item.initials }}</text></view>
              <text v-if="item.discountLabel" class="adsos-dpa-discount">{{ item.discountLabel }}</text>
            </view>
            <view class="adsos-dpa-body">
              <text class="adsos-dpa-sku-title">{{ item.title }}</text>
              <view class="adsos-dpa-price-row">
                <text class="adsos-dpa-price">{{ item.price }}</text>
                <text v-if="item.msrp" class="adsos-dpa-msrp">{{ item.msrp }}</text>
              </view>
              <view class="adsos-cta-pill adsos-dpa-cta"><text>{{ item.cta || ctaText }}</text></view>
            </view>
          </view>
        </view>
      </scroll-view>
    </view>

    <!-- 4. INTERSTITIAL: Frosted dark modal card with countdown -> 44x44 circular close -->
    <view v-else-if="presentationMode === 'interstitial'" class="adsos-modal-backdrop">
      <view class="adsos-modal-card">
        <view class="adsos-modal-hero" :style="nativeMediaWrapStyle">
          <video
            v-if="decision.videoUrl"
            :src="decision.videoUrl"
            :poster="decision.imageUrl || ''"
            :controls="false"
            autoplay
            :muted="videoMuted"
            class="adsos-modal-video"
            @play="onImageLoad"
            @error="onImageError"
          />
          <image
            v-else-if="decision.imageUrl"
            :src="decision.imageUrl"
            :mode="creativeImageMode"
            class="adsos-modal-img"
            :style="nativeMediaImgStyle"
            @tap="handleClick"
            @load="onImageLoad"
            @error="onImageError"
          />
          <view class="adsos-corner-pill adsos-corner-pill-left" @tap.stop="toggleFeedback">
            <text class="adsos-corner-label">{{ adBadgeText }} · ⓘ</text>
          </view>
          <view v-if="canCloseModal" class="adsos-modal-close" @tap.stop="handleClose">
            <text class="adsos-close-glyph">×</text>
          </view>
          <view v-else class="adsos-countdown-pill">
            <text>{{ countdownRemaining }}s</text>
          </view>
        </view>
        <view class="adsos-modal-body" @tap="handleClick">
          <text class="adsos-modal-title">{{ decision.title || sponsorName }}</text>
          <text v-if="decision.body" class="adsos-native-body">{{ decision.body }}</text>
          <view v-if="promoCode" class="adsos-promo-pill" @tap.stop="handleCopyPromo"><text>Code: {{ promoCode }}</text></view>
          <view class="adsos-cta-pill adsos-cta-pill-full"><text>{{ ctaText }}</text></view>
        </view>
      </view>
    </view>

    <!-- 5. REWARDED: Frosted video/card modal with golden reward countdown capsule & post-view End-Card -->
    <view v-else-if="presentationMode === 'rewarded'" class="adsos-modal-backdrop">
      <view class="adsos-modal-card adsos-rewarded-card">
        <view class="adsos-reward-topbar">
          <view class="adsos-reward-capsule" :class="{ 'adsos-reward-unlocked': rewardUnlocked }">
            <text>{{ rewardCapsuleText }}</text>
          </view>
          <view class="adsos-reward-actions">
            <view class="adsos-corner-pill adsos-corner-pill-inline" @tap.stop="toggleFeedback">
              <text class="adsos-corner-label">{{ adBadgeText }} · ⓘ</text>
            </view>
            <view v-if="canCloseModal" class="adsos-modal-close adsos-modal-close-inline" @tap.stop="handleClose">
              <text class="adsos-close-glyph">×</text>
            </view>
          </view>
        </view>
        <view v-if="showEndCard" class="adsos-endcard" @tap="handleClick">
          <image v-if="decision.iconUrl" :src="decision.iconUrl" mode="aspectFill" class="adsos-endcard-icon" />
          <view v-else class="adsos-endcard-monogram"><text>{{ brandInitials }}</text></view>
          <text class="adsos-endcard-title">{{ decision.title || sponsorName }}</text>
          <text class="adsos-endcard-sub">{{ decision.body || sponsorName }}</text>
          <view v-if="promoCode" class="adsos-promo-pill" @tap.stop="handleCopyPromo"><text>Code: {{ promoCode }}</text></view>
          <view class="adsos-cta-pill adsos-cta-pill-full"><text>{{ ctaText }}</text></view>
        </view>
        <template v-else>
          <view class="adsos-modal-hero">
            <video
              v-if="decision.videoUrl"
              :src="decision.videoUrl"
              :poster="decision.imageUrl || ''"
              :controls="false"
              autoplay
              :muted="videoMuted"
              class="adsos-modal-video"
              @play="onImageLoad"
              @ended="onVideoEnded"
              @error="onImageError"
            />
            <image
              v-else-if="decision.imageUrl"
              :src="decision.imageUrl"
              :mode="creativeImageMode"
              class="adsos-modal-img"
              :style="nativeMediaImgStyle"
              @tap="handleClick"
              @load="onImageLoad"
              @error="onImageError"
            />
            <view v-if="decision.videoUrl" class="adsos-modal-mute" @tap.stop="toggleVideoMute">
              <text>{{ videoMuted ? '🔇' : '🔊' }}</text>
            </view>
          </view>
          <view class="adsos-modal-body" @tap="handleClick">
            <text class="adsos-modal-title">{{ decision.title || sponsorName }}</text>
            <view class="adsos-cta-pill adsos-cta-pill-full"><text>{{ ctaText }}</text></view>
          </view>
        </template>
      </view>
    </view>

    <!-- Translucent feedback overlay (uses fixed modal sheet on short banners so 50px overflow:hidden never clips controls) -->
    <view
      v-if="showFeedback"
      class="adsos-feedback-overlay"
      :class="{ 'adsos-feedback-overlay-modal': presentationMode === 'banner' && effectiveBannerHeight <= 90 }"
      @tap.stop="showFeedback = false"
    >
      <view class="adsos-feedback-card" @tap.stop>
        <text class="adsos-feedback-title">{{ adBadgeText }} · {{ localizedLabels.reportOrMute }}</text>
        <view class="adsos-feedback-actions">
          <text
            v-if="decision.compliance && decision.compliance.why_this_ad_required && decision.compliance.why_this_ad_url"
            class="adsos-fb-chip"
            @tap.stop="handleWhyThisAd"
          >{{ localizedLabels.whyThisAd }}</text>
          <text
            v-if="decision.compliance && decision.compliance.do_not_sell_link"
            class="adsos-fb-chip"
            @tap.stop="handleDoNotSell"
          >{{ localizedLabels.doNotSell }}</text>
          <text class="adsos-fb-chip" @tap.stop="handleReportMute('misleading', 'report')">{{ localizedLabels.reportAd || localizedLabels.reportOrMute }}</text>
          <text class="adsos-fb-chip" @tap.stop="handleReportMute('repetitive', 'mute')">{{ localizedLabels.muteAd || 'Mute ad' }}</text>
          <text class="adsos-fb-cancel" @tap.stop="showFeedback = false">{{ localizedLabels.closeAd }}</text>
        </view>
      </view>
    </view>
  </view>
</template>

<script>
// AdsOS 4.1 uni-app multi-format commercial ad component supporting banner (0px clipping),
// native editorial card, DPA horizontal product carousel, interstitial modal, and rewarded
// video/end-card with adsos.ad-style/v1 L1/L2 tokens.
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
    presentation: { type: String, default: '' },
    countdownSec: { type: Number, default: 0 },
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
      showFeedback: false,
      assetLoaded: false,
      rendered: false,
      renderFailed: false,
      foreground: true,
      anchored: false,
      visibleRatioBps: 0,
      visibleAt: 0,
      continuousStart: 0,
      viewTimer: null,
      countdownTimer: null,
      countdownRemaining: 0,
      canCloseModal: true,
      rewardState: 'watching',
      rewardUnlocked: false,
      showEndCard: false,
      videoMutedOverride: null,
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
    presentationMode() {
      return adsos.resolvePresentation(this.decision, this.presentation);
    },
    zoneControls() {
      return adsos.resolveZoneControls(this.decision);
    },
    styleTokens() {
      return adsos.resolveStyleTokens(this.decision && this.decision.style, { zoneControls: this.zoneControls });
    },
    layoutConfig() {
      return adsos.resolveStyleLayout(this.decision && this.decision.style);
    },
    rootStyle() {
      return adsos.buildStyleCssVars(this.decision && this.decision.style, { zoneControls: this.zoneControls });
    },
    videoMuted() {
      if (this.videoMutedOverride !== null) return Boolean(this.videoMutedOverride);
      return this.zoneControls.videoStartMuted != null ? Boolean(this.zoneControls.videoStartMuted) : true;
    },
    promoCode() {
      return String((this.decision && (this.decision.promoCode || this.decision.promo_code)) || '').trim().slice(0, 40);
    },
    isWideBannerCreative() {
      const dw = Number((this.decision && this.decision.width) || this.width || 0);
      const dh = Number((this.decision && this.decision.height) || this.height || 0);
      if (dw > 0 && dh > 0 && (dw / dh) > 2.1) return true;
      return /^(?:320x50|728x90|468x60|970x90)$/i.test(String((this.decision && this.decision.format) || ''));
    },
    creativeImageMode() {
      return (this.presentationMode === 'banner' || this.presentationMode === 'rewarded' || this.presentationMode === 'interstitial' || this.isWideBannerCreative) ? 'aspectFit' : 'aspectFill';
    },
    effectiveBannerWidth() {
      const dw = Number(this.decision && this.decision.width);
      return dw > 0 ? dw : (this.width || 320);
    },
    effectiveBannerHeight() {
      const dh = Number(this.decision && this.decision.height);
      return dh > 0 ? dh : (this.height || 50);
    },
    isShortStripBanner() {
      return this.presentationMode === 'banner' && this.effectiveBannerHeight <= 60;
    },
    bannerContainerStyle() {
      return Object.assign(
        {},
        this.rootStyle,
        {
          width: this.effectiveBannerWidth + 'px',
          maxWidth: '100%',
          height: this.effectiveBannerHeight + 'px',
          borderRadius: this.styleTokens.borderRadius,
          boxSizing: 'border-box',
        },
      );
    },
    bannerImgStyle() {
      return {
        width: '100%',
        height: '100%',
      };
    },
    isRowNativeLayout() {
      return this.layoutConfig && this.layoutConfig.direction === 'row';
    },
    nonMediaLayoutBlocks() {
      const blocks = (this.layoutConfig && this.layoutConfig.blocks) || ['sponsor', 'title', 'body', 'cta'];
      return blocks.filter((b) => b !== 'media' && b !== 'image' && b !== 'video');
    },
    nativeMediaWrapStyle() {
      if (!this.isWideBannerCreative) return {};
      return {
        height: 'auto',
        minHeight: '50px',
        aspectRatio: this.effectiveBannerWidth + ' / ' + this.effectiveBannerHeight,
      };
    },
    nativeMediaImgStyle() {
      if (!this.isWideBannerCreative) return {};
      return {
        width: '100%',
        height: 'auto',
        aspectRatio: this.effectiveBannerWidth + ' / ' + this.effectiveBannerHeight,
      };
    },
    nativeCardStyle() {
      return {
        flexDirection: this.layoutConfig.direction,
        gap: this.layoutConfig.gap,
        alignItems: this.layoutConfig.align,
      };
    },
    adBadgeText() {
      return (this.decision && this.decision.compliance && this.decision.compliance.ad_label_text) ||
        this.localizedLabels.adLabel;
    },
    sponsorName() {
      return (this.decision && (this.decision.sponsor || this.decision.sponsorName || this.decision.brandName)) || this.localizedLabels.adLabel;
    },
    brandInitials() {
      return String(this.sponsorName || 'AD').replace(/[^A-Za-z0-9\u4e00-\u9fff]/g, '').slice(0, 2).toUpperCase() || 'AD';
    },
    ctaText() {
      const isZh = String(this.locale || 'en').indexOf('zh') === 0;
      return (this.decision && this.decision.cta) || (isZh ? '立即了解' : 'Learn More');
    },
    rewardCapsuleText() {
      const isZh = String(this.locale || 'en').indexOf('zh') === 0;
      if (this.rewardState === 'verifying') return isZh ? '奖励验证中…' : 'Verifying reward…';
      if (this.rewardState === 'rejected') return isZh ? '奖励未发放' : 'Reward unavailable';
      const rp = adsos.resolveRewardDisplay(this.decision, this.locale);
      return this.rewardUnlocked ? rp.formatUnlocked() : rp.formatWatching(this.countdownRemaining);
    },
    dpaProducts() {
      const raw = (this.decision && (this.decision.products || this.decision.items)) || [];
      return raw
        .filter((p) => {
          if (!p || typeof p !== 'object') return false;
          if (p.inStock === false || p.in_stock === false || p.outOfStock === true || p.out_of_stock === true) return false;
          if (typeof p.stock === 'number' && p.stock <= 0) return false;
          const avail = String(p.availability || '').toLowerCase().trim();
          if (avail === 'out_of_stock' || avail === 'out of stock' || avail === 'unavailable') return false;
          return true;
        })
        .map((p, idx) => {
          const title = String(p.title || p.name || ('Product ' + (idx + 1)));
          const priceMicros = p.priceMicros != null ? Number(p.priceMicros) : (p.price_micros != null ? Number(p.price_micros) : NaN);
          const priceNum = Number.isFinite(priceMicros) && priceMicros > 0 ? (priceMicros / 1000000) : Number(p.price);
          const msrpMicros = p.msrpMicros != null ? Number(p.msrpMicros) : (p.originalPriceMicros != null ? Number(p.originalPriceMicros) : (p.original_price_micros != null ? Number(p.original_price_micros) : NaN));
          const msrpRaw = p.msrp != null ? p.msrp : (p.originalPrice != null ? p.originalPrice : p.original_price);
          const msrpNum = Number.isFinite(msrpMicros) && msrpMicros > 0 ? (msrpMicros / 1000000) : Number(msrpRaw);
          const cur = p.currencySymbol || (String(p.currency || 'USD').toUpperCase() === 'CNY' ? '¥' : '$');
          const price = typeof p.price === 'string' && /[^\d.]/.test(p.price)
            ? p.price
            : (Number.isFinite(priceNum) && priceNum > 0 ? (cur + priceNum.toFixed(2)) : '');
          const msrp = typeof msrpRaw === 'string' && /[^\d.]/.test(msrpRaw)
            ? msrpRaw
            : (Number.isFinite(msrpNum) && msrpNum > priceNum ? (cur + msrpNum.toFixed(2)) : '');
          let discountLabel = p.discountLabel || p.discountText || p.discount_text || p.badge || '';
          if (!discountLabel && Number.isFinite(msrpNum) && Number.isFinite(priceNum) && msrpNum > priceNum && priceNum > 0) {
            discountLabel = '-' + Math.round(((msrpNum - priceNum) / msrpNum) * 100) + '%';
          }
          return {
            id: p.id || p.skuId || p.sku_id || p.sku || ('sku_' + idx),
            sku: p.sku || p.skuId || p.sku_id || p.id || ('sku_' + idx),
            title,
            initials: title.replace(/[^A-Za-z0-9\u4e00-\u9fff]/g, '').slice(0, 2).toUpperCase() || 'PR',
            imageUrl: p.imageUrl || p.image_url || '',
            price,
            msrp,
            discountLabel,
            cta: p.cta || '',
            landingUrl: p.landingUrl || p.landing_url || p.url || '',
            deepLinkUrl: p.deepLinkUrl || p.deep_link_url || '',
          };
        });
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
    startModalCountdown() {
      if (this.countdownTimer) {
        clearInterval(this.countdownTimer);
        this.countdownTimer = null;
      }
      const mode = this.presentationMode;
      const zcCloseDelay = this.zoneControls.closeDelaySec;
      const oneClickClose = Boolean(this.decision && this.decision.compliance && this.decision.compliance.one_click_close_required === true);
      if (mode !== 'interstitial' && mode !== 'rewarded' && !(zcCloseDelay != null && zcCloseDelay > 0 && !oneClickClose)) {
        this.canCloseModal = true;
        this.countdownRemaining = 0;
        return;
      }
      const sec = mode === 'rewarded'
        ? Math.max(1, Number(this.countdownSec || (this.decision && this.decision.durationSec) || 15))
        : (oneClickClose ? 0 : Math.max(0, Number(zcCloseDelay != null ? zcCloseDelay : (this.countdownSec || (this.decision && this.decision.countdownSec) || 5))));
      this.countdownRemaining = sec;
      this.canCloseModal = oneClickClose || sec <= 0;
      this.rewardState = 'watching';
      this.rewardUnlocked = false;
      this.showEndCard = false;
      if (sec > 0) {
        this.countdownTimer = setInterval(() => {
          this.tickCountdown();
        }, 1000);
      }
    },
    tickCountdown() {
      if (!this.decision || this.closed || !this.foreground || this.renderFailed) return;
      if (this.presentationMode === 'rewarded' && (this.decision.videoUrl || this.decision.imageUrl) && !this.assetLoaded) return;
      const next = Math.max(0, this.countdownRemaining - 1);
      this.countdownRemaining = next;
      if (next <= 0) {
        if (this.countdownTimer) {
          clearInterval(this.countdownTimer);
          this.countdownTimer = null;
        }
        if (this.presentationMode === 'rewarded') {
          void this.unlockReward();
        } else {
          this.canCloseModal = true;
        }
      }
    },
    onVideoEnded() {
      if (this.presentationMode === 'rewarded' && !this.renderFailed) {
        void this.unlockReward();
      }
    },
    async unlockReward() {
      if (!this.decision || this.closed || this.rewardUnlocked || this._verifying || this.rewardState === 'verifying' || this.renderFailed) return;
      this._verifying = true;
      const activeDec = this.decision;
      const activeReqId = activeDec.requestId;
      if (this.countdownTimer) {
        clearInterval(this.countdownTimer);
        this.countdownTimer = null;
      }
      this.countdownRemaining = 0;
      this.rewardState = 'verifying';
      const cfg = this.buildConfig();
      const eventType = activeDec.videoUrl ? 'vast_complete' : 'reward_complete';
      try {
        const res = await adsos.trackVastComplete(cfg, activeDec, 10000, eventType);
        if (this.closed || this.renderFailed || this.rewardUnlocked || !this.decision || this.decision.requestId !== activeReqId) {
          return;
        }
        if (!res || res.rewardClaimed !== true) {
          this.rewardState = 'rejected';
          this.canCloseModal = true;
          this.$emit('reward-rejected', activeDec, (res && res.rewardStatus) || ('http_' + ((res && res.status) || 0)));
          return;
        }
      } catch (err) {
        if (!this.closed && this.decision && this.decision.requestId === activeReqId) {
          this.rewardState = 'rejected';
          this.canCloseModal = true;
          this.$emit('reward-rejected', activeDec, 'network_error');
        }
        return;
      } finally {
        this._verifying = false;
      }
      if (this.closed || this.renderFailed || this.rewardUnlocked || !this.decision || this.decision.requestId !== activeReqId) return;
      this.canCloseModal = true;
      this.rewardState = 'granted';
      this.rewardUnlocked = true;
      this.showEndCard = true;
      const rp = adsos.resolveRewardDisplay(activeDec, this.locale);
      this.$emit('reward-earned', activeDec, {
        rewardAmount: rp.rewardAmount,
        rewardItem: rp.rewardItem,
        rewardLabel: rp.rewardLabel,
      });
    },
    toggleVideoMute() {
      this.videoMutedOverride = !this.videoMuted;
    },
    async loadAd() {
      const cfg = this.buildConfig();
      if (this.viewTimer) {
        clearInterval(this.viewTimer);
        this.viewTimer = null;
      }
      if (this.countdownTimer) {
        clearInterval(this.countdownTimer);
        this.countdownTimer = null;
      }
      if (this.intersectionObserver) {
        this.intersectionObserver.disconnect();
        this.intersectionObserver = null;
      }
      this.closed = false;
      this._verifying = false;
      this.showFeedback = false;
      this.videoMutedOverride = null;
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
          presentation: this.presentation || undefined,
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
        if (!res.filled || !res.decision || adsos.isCreativeHidden(res.decision)) {
          this.decision = null;
          this.$emit('no-fill');
          return;
        }
        this.decision = res.decision;
        this.$emit('filled', res.decision);
        if (this.presentationMode === 'dpa' && this.dpaProducts.length === 0) {
          this.closed = true;
          void adsos.releaseOnNoRender(cfg, res.decision, 'dpa_empty_products');
          this.$emit('no-fill');
          return;
        }
        this.startModalCountdown();
        if (!res.decision.imageUrl && !res.decision.videoUrl && this.presentationMode !== 'dpa') {
          this.$nextTick(() => {
            this.onImageLoad();
          });
        }
      } catch (err) {
        this.$emit('error', err);
      }
    },
    toggleFeedback() {
      this.showFeedback = !this.showFeedback;
    },
    handleWhyThisAd() {
      const url = this.decision && this.decision.compliance && this.decision.compliance.why_this_ad_url;
      if (url && (url.indexOf('https://') === 0 || url.indexOf('http://') === 0)) {
        this.$emit('why-this-ad', url);
      }
    },
    handleDoNotSell() {
      if (this.decision) {
        this.showFeedback = false;
        this.$emit('do-not-sell', this.decision);
      }
    },
    async handleReportMute(reasonCode = 'misleading', action = 'report') {
      if (!this.decision) return;
      const d = this.decision;
      this.closed = true;
      this._verifying = false;
      this.showFeedback = false;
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
      if ((this.presentationMode === 'interstitial' || this.presentationMode === 'rewarded') && !this.canCloseModal) {
        return;
      }
      this.closed = true;
      this._verifying = false;
      this.showFeedback = false;
      if (this.countdownTimer) {
        clearInterval(this.countdownTimer);
        this.countdownTimer = null;
      }
      if (this.decision && !this.rendered && !this.renderFailed && !this.passbackHtml) {
        void adsos.releaseOnNoRender(this.buildConfig(), this.decision, 'user_closed');
      }
      this.$emit('close', { completed: this.rewardUnlocked });
    },
    requiresPixelGate(decision) {
      const zc = adsos.resolveZoneControls(decision);
      return Boolean(this.requireViewportPixelForImpression) ||
        Boolean(zc.appNativeRequireViewport1px) ||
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
      if (!this.decision || this.renderFailed || this.passbackHtml) return;
      if (this.rendered && this.presentationMode !== 'rewarded') return;
      this.renderFailed = true;
      if (this.presentationMode === 'rewarded') {
        this.rewardState = 'rejected';
        this.canCloseModal = true;
        if (this.countdownTimer) {
          clearInterval(this.countdownTimer);
          this.countdownTimer = null;
        }
        this.$emit('reward-rejected', this.decision, 'asset_load_error');
      }
      if (!this.rendered) {
        void adsos.releaseOnNoRender(this.buildConfig(), this.decision, 'asset_load_error');
      }
      this.$emit('error', new Error('asset_load_error'));
    },
    startIntersectionObserver(cfg, decision) {
      if (this.intersectionObserver) {
        this.intersectionObserver.disconnect();
        this.intersectionObserver = null;
      }
      if (typeof uni !== 'undefined' && typeof uni.createIntersectionObserver === 'function') {
        const observer = uni.createIntersectionObserver(this, { thresholds: [0, 0.3, 0.5, 1] });
        observer.relativeToViewport().observe('.adsos-slot', (res) => {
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
      if (adsos.recordCreativeClickHide(this.decision)) {
        this.closed = true;
      }
      if (target) {
        this.$emit('open-landing', target);
      }
    },
    handleCopyPromo() {
      if (!this.promoCode) return;
      if (typeof uni !== 'undefined' && typeof uni.setClipboardData === 'function') {
        uni.setClipboardData({ data: this.promoCode });
      }
      this.$emit('promo-copy', this.promoCode);
    },
    handleProductClick(item) {
      if (!this.decision || !item) return;
      const skuDecision = Object.assign({}, this.decision, {
        landingUrl: item.landingUrl || this.decision.landingUrl,
        deepLinkUrl: item.deepLinkUrl || this.decision.deepLinkUrl,
        resolvedLandingUrl: item.landingUrl || this.decision.resolvedLandingUrl,
        resolvedDeepLinkUrl: item.deepLinkUrl || this.decision.resolvedDeepLinkUrl,
      });
      const cfg = this.buildConfig();
      const elapsed = this.visibleAt > 0 ? Math.max(0, Date.now() - this.visibleAt) : undefined;
      void adsos.trackClick(cfg, this.decision, {
        visibleRatioBps: this.visibleRatioBps,
        timeToClickMs: elapsed,
        pageVisible: this.foreground,
      });
      const target = adsos.resolveSafeLanding(skuDecision);
      if (target) {
        this.$emit('open-landing', target);
        this.$emit('product-click', { product: item, url: target });
      }
    },
    cleanup() {
      this.closed = true;
      this._verifying = false;
      if (this.viewTimer) {
        clearInterval(this.viewTimer);
        this.viewTimer = null;
      }
      if (this.countdownTimer) {
        clearInterval(this.countdownTimer);
        this.countdownTimer = null;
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
.adsos-slot {
  position: relative;
  box-sizing: border-box;
  overflow: hidden;
  color: var(--adsos-text, #0f172a);
  font-family: var(--adsos-font, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif);
}
.adsos-banner {
  position: relative;
  overflow: hidden;
  box-sizing: border-box;
  display: block;
  background: var(--adsos-bg, #ffffff);
}
.adsos-banner-img,
.adsos-banner-video {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: contain;
}
.adsos-native-card-row {
  flex-direction: row;
  align-items: center;
}
.adsos-native-media-row {
  flex: 0 0 42%;
  max-width: 240px;
  height: 108px;
  background: var(--adsos-bg, #f1f5f9);
}
.adsos-native-copy-col {
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.adsos-native-video {
  width: 100%;
  height: 100%;
  display: block;
  object-fit: contain;
  background: #0f172a;
}
.adsos-banner-fallback {
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--adsos-surface, #f8fafc);
}
.adsos-banner-title {
  font-size: 14px;
  font-weight: 700;
  color: var(--adsos-text, #0f172a);
}
.adsos-corner-pill {
  position: absolute;
  top: 4px;
  right: 4px;
  z-index: 10;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 7px;
  border-radius: 999px;
  background: var(--adsos-badge-bg, rgba(15, 23, 42, 0.82));
  color: var(--adsos-badge-text, #f8fafc);
  font-size: 10px;
  font-weight: 600;
  line-height: 1.4;
}
.adsos-corner-pill-left {
  right: auto;
  left: 10px;
  top: 10px;
}
.adsos-corner-pill-inline {
  position: static;
}
.adsos-banner-shell {
  position: relative;
  display: flex;
  flex-direction: column;
}
.adsos-strip-topbar {
  display: flex;
  justify-content: flex-end;
  padding: 0 4px 2px;
}
.adsos-corner-pill-strip {
  position: static;
  border-radius: 8px 8px 0 0;
  padding: 2px 7px;
}
.adsos-ai-pill {
  padding: 0 4px;
  border-radius: 4px;
  background: rgba(255, 255, 255, 0.2);
  color: #ffffff;
  font-size: 9px;
}
.adsos-pill-close {
  padding: 0 3px;
  font-weight: 700;
  color: #ffffff;
}
.adsos-native-card {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: var(--adsos-padding, 12px);
  border-radius: var(--adsos-radius, 12px);
  background: var(--adsos-surface, #ffffff);
  border: 1px solid var(--adsos-border, #e2e8f0);
  box-sizing: border-box;
}
.adsos-native-media-wrap {
  position: relative;
  width: 100%;
  height: 180px;
  border-radius: 10px;
  overflow: hidden;
}
.adsos-native-img {
  width: 100%;
  height: 100%;
  display: block;
}
.adsos-native-head {
  display: flex;
  align-items: center;
  gap: 10px;
}
.adsos-avatar-img,
.adsos-avatar {
  width: 36px;
  height: 36px;
  border-radius: 999px;
  flex-shrink: 0;
}
.adsos-avatar {
  background: var(--adsos-cta-bg, #1d4ed8);
  color: var(--adsos-cta-text, #ffffff);
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 13px;
  font-weight: 700;
}
.adsos-native-meta {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
}
.adsos-sponsor {
  font-size: 12px;
  font-weight: 600;
  color: var(--adsos-muted, #475569);
}
.adsos-ai-text {
  font-size: 10px;
  color: var(--adsos-muted, #475569);
}
.adsos-native-title {
  font-size: 15px;
  font-weight: 700;
  line-height: 1.35;
  color: var(--adsos-text, #0f172a);
}
.adsos-native-body {
  font-size: 12px;
  line-height: 1.45;
  color: var(--adsos-muted, #475569);
}
.adsos-native-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-top: 4px;
}
.adsos-native-ad-tag {
  font-size: 11px;
  font-weight: 600;
  color: var(--adsos-muted, #475569);
}
.adsos-cta-pill {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 7px 16px;
  border-radius: 999px;
  background: var(--adsos-cta-bg, #1d4ed8);
  color: var(--adsos-cta-text, #ffffff);
  font-size: 12px;
  font-weight: 700;
}
.adsos-cta-pill-full {
  width: 100%;
  padding: 11px 16px;
  box-sizing: border-box;
  margin-top: 8px;
  font-size: 14px;
}
.adsos-dpa-wrap {
  padding: 12px;
  border-radius: var(--adsos-radius, 12px);
  background: var(--adsos-surface, #ffffff);
  border: 1px solid var(--adsos-border, #e2e8f0);
}
.adsos-dpa-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 10px;
}
.adsos-dpa-brand-row {
  display: flex;
  align-items: center;
  gap: 8px;
}
.adsos-dpa-brand-copy {
  display: flex;
  flex-direction: column;
}
.adsos-dpa-title {
  font-size: 14px;
  font-weight: 700;
  color: var(--adsos-text, #0f172a);
}
.adsos-dpa-scroll {
  width: 100%;
  overflow-x: auto;
  overflow-y: hidden;
  -webkit-overflow-scrolling: touch;
  box-sizing: border-box;
  white-space: nowrap;
}
.adsos-dpa-track {
  display: inline-flex;
  gap: 10px;
}
.adsos-dpa-card {
  width: 148px;
  flex-shrink: 0;
  border-radius: 10px;
  overflow: hidden;
  border: 1px solid var(--adsos-border, #e2e8f0);
  background: var(--adsos-bg, #ffffff);
  white-space: normal;
}
.adsos-dpa-img-wrap {
  position: relative;
  width: 148px;
  height: 112px;
  overflow: hidden;
  background: var(--adsos-bg, #f1f5f9);
}
.adsos-dpa-img {
  width: 100%;
  height: 100%;
  display: block;
}
.adsos-dpa-img-fallback {
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 20px;
  font-weight: 800;
  color: #475569;
}
.adsos-dpa-discount {
  position: absolute;
  top: 6px;
  left: 6px;
  padding: 2px 6px;
  border-radius: 999px;
  background: #dc2626;
  color: #ffffff;
  font-size: 10px;
  font-weight: 800;
}
.adsos-dpa-body {
  padding: 8px;
  display: flex;
  flex-direction: column;
  gap: 5px;
}
.adsos-dpa-sku-title {
  font-size: 12px;
  font-weight: 700;
  color: var(--adsos-text, #0f172a);
  line-height: 1.3;
}
.adsos-dpa-price-row {
  display: flex;
  align-items: baseline;
  gap: 6px;
}
.adsos-dpa-price {
  font-size: 13px;
  font-weight: 800;
  color: var(--adsos-text, #0f172a);
}
.adsos-dpa-msrp {
  font-size: 10px;
  color: var(--adsos-muted, #475569);
  text-decoration: line-through;
}
.adsos-dpa-cta {
  width: 100%;
  padding: 6px 10px;
  box-sizing: border-box;
  font-size: 11px;
}
.adsos-modal-backdrop {
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 999;
  background: rgba(2, 6, 23, 0.84);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
  box-sizing: border-box;
}
.adsos-modal-card {
  position: relative;
  width: 100%;
  max-width: 340px;
  border-radius: var(--adsos-radius, 16px);
  background: var(--adsos-surface, #ffffff);
  color: var(--adsos-text, #0f172a);
  overflow: hidden;
  box-shadow: 0 20px 44px rgba(2, 6, 23, 0.45);
}
.adsos-modal-hero {
  position: relative;
  width: 100%;
  min-height: 220px;
  background: #0f172a;
}
.adsos-modal-img,
.adsos-modal-video {
  width: 100%;
  height: 220px;
  display: block;
}
.adsos-modal-close {
  position: absolute;
  top: 10px;
  right: 10px;
  z-index: 12;
  width: 44px;
  height: 44px;
  min-width: 44px;
  min-height: 44px;
  border-radius: 999px;
  background: rgba(15, 23, 42, 0.86);
  color: #ffffff;
  border: 1px solid rgba(255, 255, 255, 0.28);
  display: flex;
  align-items: center;
  justify-content: center;
}
.adsos-modal-close-inline {
  position: static;
}
.adsos-close-glyph {
  font-size: 22px;
  font-weight: 600;
  color: #ffffff;
}
.adsos-countdown-pill {
  position: absolute;
  top: 10px;
  right: 10px;
  z-index: 12;
  width: 44px;
  height: 44px;
  border-radius: 999px;
  background: rgba(15, 23, 42, 0.86);
  color: #f8fafc;
  border: 2px solid rgba(255, 255, 255, 0.55);
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 13px;
  font-weight: 700;
}
.adsos-modal-body {
  padding: 14px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  background: var(--adsos-surface, #ffffff);
  color: var(--adsos-text, #0f172a);
}
.adsos-modal-title {
  font-size: 16px;
  font-weight: 700;
  color: var(--adsos-text, #0f172a);
}
.adsos-reward-topbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 10px 12px;
  background: #0f172a;
}
.adsos-reward-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}
.adsos-reward-capsule {
  display: inline-flex;
  align-items: center;
  padding: 6px 12px;
  border-radius: 999px;
  background: var(--adsos-reward-bg, #fbbf24);
  color: var(--adsos-reward-text, #0f172a);
  font-size: 12px;
  font-weight: 800;
}
.adsos-reward-unlocked {
  background: #10b981;
  color: #052e16;
}
.adsos-endcard {
  padding: 24px 18px 20px;
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  gap: 10px;
  background: var(--adsos-surface, #ffffff);
}
.adsos-endcard-icon,
.adsos-endcard-monogram {
  width: 68px;
  height: 68px;
  border-radius: 16px;
}
.adsos-endcard-monogram {
  background: var(--adsos-cta-bg, #1d4ed8);
  color: var(--adsos-cta-text, #ffffff);
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 24px;
  font-weight: 800;
}
.adsos-endcard-title {
  font-size: 17px;
  font-weight: 800;
  color: var(--adsos-text, #0f172a);
}
.adsos-endcard-sub {
  font-size: 12px;
  color: var(--adsos-muted, #475569);
}
.adsos-feedback-overlay {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 25;
  background: rgba(15, 23, 42, 0.88);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 6px;
  box-sizing: border-box;
}
.adsos-feedback-overlay-modal {
  position: fixed;
  z-index: 1000;
  padding: 16px;
}
.adsos-feedback-card {
  width: 100%;
  max-width: 280px;
  border-radius: 10px;
  background: var(--adsos-surface, #ffffff);
  color: var(--adsos-text, #0f172a);
  border: 1px solid var(--adsos-border, #e2e8f0);
  padding: 10px 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.adsos-feedback-title {
  font-size: 12px;
  font-weight: 700;
  color: var(--adsos-text, #0f172a);
}
.adsos-feedback-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.adsos-modal-mute {
  position: absolute;
  right: 10px;
  bottom: 10px;
  z-index: 12;
  width: 44px;
  height: 44px;
  min-width: 44px;
  min-height: 44px;
  border-radius: 999px;
  background: rgba(15, 23, 42, 0.84);
  color: #ffffff;
  border: 1px solid rgba(255, 255, 255, 0.25);
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 16px;
}
.adsos-fb-chip {
  min-height: 44px;
  padding: 8px 12px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  box-sizing: border-box;
  border-radius: 8px;
  background: var(--adsos-bg, #f1f5f9);
  color: var(--adsos-text, #0f172a);
  border: 1px solid var(--adsos-border, #cbd5e1);
  font-size: 12px;
  font-weight: 600;
}
.adsos-promo-pill {
  display: inline-flex;
  align-items: center;
  align-self: flex-start;
  padding: 3px 10px;
  border-radius: 999px;
  background: #fef3c7;
  color: #0f172a;
  border: 1px dashed #d97706;
  font-size: 11px;
  font-weight: 800;
}
.adsos-fb-cancel {
  min-height: 44px;
  padding: 8px 14px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  box-sizing: border-box;
  border-radius: 8px;
  background: #1d4ed8;
  color: #ffffff;
  font-size: 12px;
  font-weight: 600;
}
</style>
