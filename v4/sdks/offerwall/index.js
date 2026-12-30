'use strict';

const COMPLIANCE_I18N_LABELS = {
  'zh-CN': {
    adLabel: '广告',
    whyThisAd: '为什么看到此广告',
    reportAd: '举报广告',
    muteAd: '隐藏此任务',
    feedbackSubmitted: '已提交反馈',
    close: '关闭',
    hallTitle: '任务奖励大厅',
    hallSubtitle: '完成精选任务即可实时领取奖励',
    balanceLabel: '当前余额',
    startCta: '去完成',
    inProgressCta: '领取奖励',
    verifyingCta: '验证中…',
    claimedCta: '已领取 ✓',
    loadingText: '正在加载精选奖励任务…',
    verifyingBanner: '正在核验任务奖励，请稍候…',
    errorPrefix: '操作失败：',
    copiedText: '已复制 ✓',
    availableSuffix: '项任务可领',
    emptyTitle: '暂无可用任务',
    emptySubtitle: '请稍后刷新查看最新奖励任务',
    refreshLabel: '刷新任务'
  },
  'en': {
    adLabel: 'Ad',
    whyThisAd: 'Why this ad',
    reportAd: 'Report misleading',
    muteAd: 'Hide this offer',
    feedbackSubmitted: 'Feedback submitted',
    close: 'Close',
    hallTitle: 'Rewards Task Hall',
    hallSubtitle: 'Complete quick tasks to earn instant rewards',
    balanceLabel: 'Reward Balance',
    startCta: 'Start',
    inProgressCta: 'Claim Reward',
    verifyingCta: 'Verifying…',
    claimedCta: 'Claimed ✓',
    loadingText: 'Loading reward offers…',
    verifyingBanner: 'Verifying task completion…',
    errorPrefix: 'Action failed: ',
    copiedText: 'Copied ✓',
    availableSuffix: 'Offers Available',
    emptyTitle: 'No offers available right now',
    emptySubtitle: 'Check back soon for new reward tasks',
    refreshLabel: 'Refresh'
  }
};

const SAFE_STYLE_TOKEN_RE = /^[A-Za-z0-9#(),.% _:/'"-]{1,128}$/;

function sanitizeStyleTokenValue(raw) {
  const val = String(raw == null ? '' : raw).trim();
  if (!val || val.length > 128) return '';
  const low = val.toLowerCase();
  if (
    low.indexOf('url(') >= 0 ||
    low.indexOf('javascript:') >= 0 ||
    low.indexOf('vbscript:') >= 0 ||
    low.indexOf('expression(') >= 0 ||
    /[;{}<>\\]/.test(val) ||
    !SAFE_STYLE_TOKEN_RE.test(val)
  ) {
    return '';
  }
  return val;
}

function escapeHtml(raw) {
  return String(raw == null ? '' : raw)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sanitizeHref(raw) {
  const val = String(raw == null ? '' : raw).trim();
  if (!val) return '';
  if (/^https?:\/\//i.test(val) || (val.charAt(0) === '/' && val.charAt(1) !== '/' && val.charAt(1) !== '\\')) {
    return val;
  }
  return '';
}

function sanitizeImageUrl(raw) {
  const val = String(raw == null ? '' : raw).trim();
  if (!val) return '';
  if (
    /^https?:\/\//i.test(val) ||
    (val.charAt(0) === '/' && val.charAt(1) !== '/' && val.charAt(1) !== '\\') ||
    /^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(val)
  ) {
    return val;
  }
  return '';
}

function normalizeTokenMap(style) {
  const out = {};
  const raw = style && typeof style === 'object'
    ? (style.tokens && typeof style.tokens === 'object' ? style.tokens : style)
    : null;
  if (!raw) return out;
  const keys = Object.keys(raw);
  for (let i = 0; i < keys.length; i++) {
    const k = String(keys[i] || '').toLowerCase().trim();
    if (!k || k === 'layout' || k === 'tokens') continue;
    const v = sanitizeStyleTokenValue(raw[keys[i]]);
    if (v) out[k] = v;
  }
  return out;
}

function pickToken(tokens, keys, fallback) {
  for (let i = 0; i < keys.length; i++) {
    if (tokens[keys[i]]) return tokens[keys[i]];
  }
  return fallback;
}

function parseRgbColor(color) {
  const raw = String(color || '').trim();
  const hex6 = raw.match(/^#([0-9a-f]{6})$/i);
  if (hex6) {
    const n = parseInt(hex6[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  const hex3 = raw.match(/^#([0-9a-f]{3})$/i);
  if (hex3) {
    const s = hex3[1];
    return [parseInt(s[0] + s[0], 16), parseInt(s[1] + s[1], 16), parseInt(s[2] + s[2], 16)];
  }
  const rgb = raw.match(/^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})/i);
  if (rgb) {
    return [
      Math.max(0, Math.min(255, Number(rgb[1]))),
      Math.max(0, Math.min(255, Number(rgb[2]))),
      Math.max(0, Math.min(255, Number(rgb[3])))
    ];
  }
  return null;
}

function relativeLuminance(rgb) {
  const lin = rgb.map((ch) => {
    const s = ch / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
}

function contrastRatio(c1, c2) {
  const rgb1 = parseRgbColor(c1);
  const rgb2 = parseRgbColor(c2);
  if (!rgb1 || !rgb2) return null;
  const l1 = relativeLuminance(rgb1);
  const l2 = relativeLuminance(rgb2);
  const hi = Math.max(l1, l2);
  const lo = Math.min(l1, l2);
  return (hi + 0.05) / (lo + 0.05);
}

function ensureWcagTextColor(bgColor, preferredText, minRatio) {
  const threshold = typeof minRatio === 'number' ? minRatio : 4.5;
  const bgRgb = parseRgbColor(bgColor);
  if (!bgRgb) return preferredText || '#ffffff';
  const prefRatio = preferredText ? contrastRatio(bgColor, preferredText) : null;
  if (prefRatio !== null && prefRatio >= threshold) return preferredText;
  const whiteRatio = contrastRatio(bgColor, '#ffffff') || 0;
  const darkRatio = contrastRatio(bgColor, '#0f172a') || 0;
  return darkRatio >= whiteRatio ? '#0f172a' : '#ffffff';
}

function isDarkHex(color) {
  const rgb = parseRgbColor(color);
  if (!rgb) return false;
  return relativeLuminance(rgb) < 0.25;
}

function resolveZoneControls(source) {
  const raw = source && typeof source === 'object'
    ? (source.zoneControls || source.zone_controls || source)
    : null;
  if (!raw || typeof raw !== 'object') return {};
  const themeRaw = String(raw.themeMode || raw.theme_mode || '').toLowerCase().trim();
  const themeMode = (themeRaw === 'light' || themeRaw === 'dark' || themeRaw === 'custom' || themeRaw === 'auto_host') ? themeRaw : '';
  const radiusPx = Number(raw.borderRadiusPx != null ? raw.borderRadiusPx : raw.border_radius_px);
  const closeDelay = Number(raw.closeDelaySec != null ? raw.closeDelaySec : raw.close_delay_sec);
  return {
    themeMode,
    bgColor: sanitizeStyleTokenValue(raw.bgColor || raw.bg_color),
    textColor: sanitizeStyleTokenValue(raw.textColor || raw.text_color),
    accentColor: sanitizeStyleTokenValue(raw.accentColor || raw.accent_color),
    borderRadiusPx: Number.isFinite(radiusPx) && radiusPx >= 0 ? Math.min(64, Math.floor(radiusPx)) : null,
    fontFamily: sanitizeStyleTokenValue(raw.fontFamily || raw.font_family),
    closeable: typeof raw.closeable === 'boolean' ? raw.closeable : null,
    closeDelaySec: Number.isFinite(closeDelay) && closeDelay >= 0 ? Math.min(5, Math.floor(closeDelay)) : null,
    videoStartMuted: typeof (raw.videoStartMuted != null ? raw.videoStartMuted : raw.video_start_muted) === 'boolean'
      ? Boolean(raw.videoStartMuted != null ? raw.videoStartMuted : raw.video_start_muted)
      : null,
    appNativeRequireViewport1px: typeof (raw.appNativeRequireViewport1px != null ? raw.appNativeRequireViewport1px : raw.app_native_require_viewport_1px) === 'boolean'
      ? Boolean(raw.appNativeRequireViewport1px != null ? raw.appNativeRequireViewport1px : raw.app_native_require_viewport_1px)
      : null
  };
}

function resolveRewardPolicy(raw) {
  const rp = raw && typeof raw === 'object'
    ? (raw.rewardPolicy || raw.reward_policy || null)
    : null;
  if (!rp || typeof rp !== 'object') return null;
  const amount = Number(rp.rewardAmount != null ? rp.rewardAmount : rp.reward_amount);
  const item = String(rp.rewardItem || rp.reward_item || '').trim();
  const verifyMode = String(rp.verifyMode || rp.verify_mode || '').trim();
  if ((!Number.isFinite(amount) || amount <= 0) && !item) return null;
  return {
    rewardAmount: Number.isFinite(amount) && amount > 0 ? amount : 0,
    rewardItem: item || 'Coins',
    verifyMode
  };
}

const hiddenOfferExpiry = new Map();
const persistedClaimedEventIds = new Set();

function claimedEventStorageKey(brandId, userId, eventId) {
  return 'adsos_ow_claimed_ev_' + String(brandId || '') + '|' + String(userId || '') + '|' + String(eventId || '');
}

function isClaimedEventPersisted(brandId, userId, eventId) {
  const eid = String(eventId || '').trim();
  if (!eid) return false;
  const key = claimedEventStorageKey(brandId, userId, eid);
  if (persistedClaimedEventIds.has(key)) return true;
  try {
    if (typeof sessionStorage !== 'undefined' && sessionStorage && typeof sessionStorage.getItem === 'function') {
      if (sessionStorage.getItem(key) === '1') {
        persistedClaimedEventIds.add(key);
        return true;
      }
    }
  } catch (_) {}
  return false;
}

function persistClaimedEvent(brandId, userId, eventId) {
  const eid = String(eventId || '').trim();
  if (!eid) return;
  const key = claimedEventStorageKey(brandId, userId, eid);
  persistedClaimedEventIds.add(key);
  try {
    if (typeof sessionStorage !== 'undefined' && sessionStorage && typeof sessionStorage.setItem === 'function') {
      sessionStorage.setItem(key, '1');
    }
  } catch (_) {}
}

function clearClaimedOffers() {
  persistedClaimedEventIds.clear();
  try {
    if (typeof sessionStorage !== 'undefined' && sessionStorage && typeof sessionStorage.removeItem === 'function' && typeof sessionStorage.length === 'number') {
      const toRemove = [];
      for (let i = 0; i < sessionStorage.length; i++) {
        const k = sessionStorage.key(i);
        if (k && k.indexOf('adsos_ow_claimed_ev_') === 0) toRemove.push(k);
      }
      for (let i = 0; i < toRemove.length; i++) sessionStorage.removeItem(toRemove[i]);
    }
  } catch (_) {}
}

function offerHideKey(offer) {
  if (!offer || typeof offer !== 'object') return '';
  return String(offer.campaignId || offer.campaign_id || offer.creativeId || offer.creative_id || offer.id || offer.taskId || '').trim();
}

function recordOfferClickHide(offer, nowMs) {
  const sec = Number(offer && (offer.hideAfterClickSec != null ? offer.hideAfterClickSec : offer.hide_after_click_sec));
  const key = offerHideKey(offer);
  if (!key || !Number.isFinite(sec) || sec <= 0) return false;
  const until = (typeof nowMs === 'number' ? nowMs : Date.now()) + Math.floor(sec) * 1000;
  hiddenOfferExpiry.set(key, until);
  try {
    if (typeof sessionStorage !== 'undefined' && sessionStorage && typeof sessionStorage.setItem === 'function') {
      sessionStorage.setItem('adsos_ow_hide_' + key, String(until));
    }
  } catch (_) {}
  return true;
}

function isOfferHidden(offer, nowMs) {
  const key = offerHideKey(offer);
  if (!key) return false;
  const now = typeof nowMs === 'number' ? nowMs : Date.now();
  let until = hiddenOfferExpiry.get(key) || 0;
  if (!until) {
    try {
      if (typeof sessionStorage !== 'undefined' && sessionStorage && typeof sessionStorage.getItem === 'function') {
        until = Number(sessionStorage.getItem('adsos_ow_hide_' + key) || 0);
      }
    } catch (_) {}
  }
  if (until > now) return true;
  if (until > 0) hiddenOfferExpiry.delete(key);
  return false;
}

function clearHiddenOffers() {
  hiddenOfferExpiry.clear();
}

function resolveOfferwallStyleTokens(style, opts) {
  const o = opts || {};
  const tokens = normalizeTokenMap(style);
  const zc = resolveZoneControls(o.zoneControls || o.zone_controls || (o.decision && (o.decision.zoneControls || o.decision.zone_controls)));
  const explicitTheme = String(
    (zc.themeMode === 'dark' || zc.themeMode === 'light' ? zc.themeMode : '') ||
    o.theme ||
    tokens.theme ||
    tokens.mode ||
    ''
  ).toLowerCase().trim();
  const effectiveBgHint = zc.bgColor || tokens.bg_color || tokens.bg || tokens.background;
  const inferredDark = explicitTheme === 'dark' || (!explicitTheme && isDarkHex(effectiveBgHint));
  const theme = inferredDark ? 'dark' : 'light';

  const defaults = theme === 'dark'
    ? {
        bgColor: '#0b1120',
        surfaceColor: '#1e293b',
        textColor: '#f8fafc',
        mutedColor: '#cbd5e1',
        borderColor: '#334155',
        borderRadius: '14px',
        ctaBg: '#2563eb',
        ctaText: '#ffffff',
        claimedBg: '#15803d',
        claimedText: '#ffffff',
        inProgressBg: '#b45309',
        inProgressText: '#ffffff',
        badgeBg: 'rgba(15, 23, 42, 0.88)',
        badgeText: '#f8fafc',
        tagBg: '#0f172a',
        tagText: '#e2e8f0',
        headerBg: 'linear-gradient(135deg, #0f172a 0%, #1e3a8a 58%, #115e59 100%)',
        headerText: '#ffffff',
        headerSubtext: '#e2e8f0',
        balancePillBg: 'rgba(15, 23, 42, 0.65)',
        balancePillText: '#fbbf24',
        fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif'
      }
    : {
        bgColor: '#f1f5f9',
        surfaceColor: '#ffffff',
        textColor: '#0f172a',
        mutedColor: '#475569',
        borderColor: '#e2e8f0',
        borderRadius: '14px',
        ctaBg: '#1d4ed8',
        ctaText: '#ffffff',
        claimedBg: '#15803d',
        claimedText: '#ffffff',
        inProgressBg: '#b45309',
        inProgressText: '#ffffff',
        badgeBg: 'rgba(15, 23, 42, 0.82)',
        badgeText: '#f8fafc',
        tagBg: '#f1f5f9',
        tagText: '#334155',
        headerBg: 'linear-gradient(135deg, #1e3a8a 0%, #1d4ed8 55%, #0f766e 100%)',
        headerText: '#ffffff',
        headerSubtext: '#e0f2fe',
        balancePillBg: 'rgba(15, 23, 42, 0.36)',
        balancePillText: '#fef08a',
        fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif'
      };

  const zcRadius = zc.borderRadiusPx != null ? (zc.borderRadiusPx + 'px') : '';
  const resolvedCtaBg = zc.accentColor || pickToken(tokens, ['cta_bg', 'ctabg', 'accent_color', 'accent', 'primary_color'], defaults.ctaBg);
  const rawCtaText = pickToken(tokens, ['cta_text', 'cta_color', 'ctatext'], defaults.ctaText);
  const resolvedCtaText = ensureWcagTextColor(resolvedCtaBg, rawCtaText, 4.5);
  const resolvedClaimedBg = pickToken(tokens, ['claimed_bg', 'success_bg'], defaults.claimedBg);
  const resolvedClaimedText = ensureWcagTextColor(resolvedClaimedBg, pickToken(tokens, ['claimed_text', 'success_text'], defaults.claimedText), 4.5);
  const resolvedInProgBg = pickToken(tokens, ['in_progress_bg', 'warning_bg'], defaults.inProgressBg);
  const resolvedInProgText = ensureWcagTextColor(resolvedInProgBg, pickToken(tokens, ['in_progress_text', 'warning_text'], defaults.inProgressText), 4.5);
  const resolvedSurface = pickToken(tokens, ['surface_color', 'card_bg', 'panel_bg'], defaults.surfaceColor);
  const resolvedText = ensureWcagTextColor(resolvedSurface, zc.textColor || pickToken(tokens, ['text_color', 'text', 'color', 'fg_color'], defaults.textColor), 4.5);
  return {
    theme,
    bgColor: zc.bgColor || pickToken(tokens, ['bg_color', 'bg', 'background'], defaults.bgColor),
    surfaceColor: resolvedSurface,
    textColor: resolvedText,
    mutedColor: pickToken(tokens, ['muted_color', 'muted', 'secondary_text'], defaults.mutedColor),
    borderColor: pickToken(tokens, ['border_color', 'border'], defaults.borderColor),
    borderRadius: zcRadius || pickToken(tokens, ['border_radius', 'radius'], defaults.borderRadius),
    ctaBg: resolvedCtaBg,
    ctaText: resolvedCtaText,
    claimedBg: resolvedClaimedBg,
    claimedText: resolvedClaimedText,
    inProgressBg: resolvedInProgBg,
    inProgressText: resolvedInProgText,
    badgeBg: pickToken(tokens, ['badge_bg'], defaults.badgeBg),
    badgeText: pickToken(tokens, ['badge_text', 'badge_color'], defaults.badgeText),
    tagBg: pickToken(tokens, ['tag_bg'], defaults.tagBg),
    tagText: pickToken(tokens, ['tag_text'], defaults.tagText),
    headerBg: pickToken(tokens, ['header_bg', 'header_gradient'], defaults.headerBg),
    headerText: pickToken(tokens, ['header_text'], defaults.headerText),
    headerSubtext: pickToken(tokens, ['header_subtext'], defaults.headerSubtext),
    balancePillBg: pickToken(tokens, ['balance_pill_bg'], defaults.balancePillBg),
    balancePillText: pickToken(tokens, ['balance_pill_text'], defaults.balancePillText),
    fontFamily: zc.fontFamily || pickToken(tokens, ['font_family'], defaults.fontFamily)
  };
}

function formatRewardAmount(amount, currency, rewardLabel) {
  if (rewardLabel) return String(rewardLabel);
  const num = Number(amount);
  const cur = String(currency || 'Coins').trim();
  if (!Number.isFinite(num) || num <= 0) return '+100 ' + cur;
  if (cur.toUpperCase() === 'USD' || cur === '$') {
    return '+$' + num.toFixed(2);
  }
  return '+' + Math.round(num).toLocaleString('en-US') + ' ' + cur;
}

function formatBalance(balance, currency) {
  const num = Number(balance || 0);
  const cur = String(currency || 'Coins').trim();
  if (cur.toUpperCase() === 'USD' || cur === '$') {
    return '$' + (Number.isFinite(num) ? num : 0).toFixed(2);
  }
  return Math.round(Number.isFinite(num) ? num : 0).toLocaleString('en-US') + ' ' + cur;
}

function normalizeOffer(raw, idx, fallbackCurrency) {
  const r = raw || {};
  const id = String(r.id || r.taskId || r.task_id || r.requestId || ('offer_' + (idx + 1)));
  const taskId = String(r.taskId || r.task_id || id);
  const rawStatus = String(r.status || 'available').toLowerCase().trim();
  const status = rawStatus === 'claimed' || rawStatus === 'completed'
    ? 'claimed'
    : (rawStatus === 'in_progress' || rawStatus === 'started' ? 'in_progress' : 'available');
  const payoutMicros = Number(r.payoutMicros != null ? r.payoutMicros : (r.payout_micros || 0)) || 0;
  const rp = resolveRewardPolicy(r);
  const currency = String((rp && rp.rewardItem) || r.currency || fallbackCurrency || 'Coins');
  let rewardAmount = Number(
    (rp && rp.rewardAmount > 0 ? rp.rewardAmount : null) ??
    (r.rewardAmount != null ? r.rewardAmount : r.reward_amount)
  );
  if (!Number.isFinite(rewardAmount) || rewardAmount <= 0) {
    if (payoutMicros > 0) {
      rewardAmount = currency.toUpperCase() === 'USD' || currency === '$'
        ? payoutMicros / 1000000
        : Math.max(10, Math.round(payoutMicros / 1000));
    } else {
      rewardAmount = currency.toUpperCase() === 'USD' || currency === '$' ? 1.5 : 500;
    }
  }
  const steps = Array.isArray(r.steps) && r.steps.length > 0
    ? r.steps.map((s) => String(s || '').trim()).filter(Boolean)
    : (Array.isArray(r.tags) && r.tags.length > 0
        ? r.tags.map((s) => String(s || '').trim()).filter(Boolean)
        : ['1. Open Offer', '2. Complete Action']);
  const title = String(r.title || r.headline || 'Featured Partner Offer');
  const subtitle = String(r.subtitle || r.body || r.description || 'Complete the required steps to earn instant credit.');
  const brandName = String(r.brandName || r.brand_name || r.sponsorName || r.sponsor || 'Partner');
  const initials = brandName.replace(/[^A-Za-z0-9\u4e00-\u9fff]/g, '').slice(0, 2).toUpperCase() || 'AD';
  const iconUrl = sanitizeImageUrl(r.iconUrl || r.icon_url || r.imageUrl || r.image_url || '');
  const landingUrl = sanitizeHref(
    r.resolvedLandingUrl || r.resolved_landing_url || r.clickRedirectUrl || r.click_redirect_url || r.landingUrl || r.landing_url || ''
  );
  const whyThisAdUrl = sanitizeHref(
    (r.compliance && (r.compliance.why_this_ad_url || r.compliance.whyThisAdUrl)) || r.whyThisAdUrl || ''
  );
  const adLabel = String((r.compliance && r.compliance.ad_label_text) || '');
  const promoCode = String(r.promoCode || r.promo_code || '').trim().slice(0, 40);
  const hideAfterClickSec = Number(r.hideAfterClickSec != null ? r.hideAfterClickSec : (r.hide_after_click_sec || 0)) || 0;

  return {
    id,
    taskId,
    requestId: String(r.requestId || r.request_id || ''),
    campaignId: String(r.campaignId || r.campaign_id || ''),
    creativeId: String(r.creativeId || r.creative_id || ''),
    siteId: String(r.siteId || r.site_id || ''),
    zoneId: String(r.zoneId || r.zone_id || ''),
    publisherId: String(r.publisherId || r.publisher_id || ''),
    title,
    subtitle,
    brandName,
    initials,
    iconUrl,
    landingUrl,
    whyThisAdUrl,
    adLabel,
    promoCode,
    hideAfterClickSec,
    rewardPolicy: rp,
    zoneControls: r.zoneControls || r.zone_controls || null,
    steps,
    status,
    rewardAmount,
    rewardLabel: formatRewardAmount(rewardAmount, currency, r.rewardLabel || r.reward_label),
    payoutMicros: payoutMicros || (currency.toUpperCase() === 'USD' || currency === '$' ? Math.round(rewardAmount * 1000000) : Math.round(rewardAmount * 1000)),
    currency,
    signature: String(r.signature || ''),
    nonce: String(r.nonce || ''),
    taskStartToken: String(r.taskStartToken || r.task_start_token || '').trim(),
    style: r.style || null,
    reported: Boolean(r.reported)
  };
}

function renderOfferwallHtml(offers, opts) {
  const o = opts || {};
  const locale = o.locale && COMPLIANCE_I18N_LABELS[o.locale] ? o.locale : 'en';
  const labels = COMPLIANCE_I18N_LABELS[locale];
  const rawList = Array.isArray(offers) ? offers : [];
  const firstOfferStyle = rawList.find((item) => item && item.style)?.style || null;
  const firstOfferZoneControls = rawList.find((item) => item && (item.zoneControls || item.zone_controls));
  const tokens = resolveOfferwallStyleTokens(o.style || o.styleTokens || firstOfferStyle, Object.assign({}, o, {
    zoneControls: o.zoneControls || o.zone_controls || (firstOfferZoneControls && (firstOfferZoneControls.zoneControls || firstOfferZoneControls.zone_controls)) || null
  }));
  const currency = String(o.currency || 'Coins');
  const nowMs = typeof o.nowMs === 'number' ? o.nowMs : Date.now();
  const normalized = rawList
    .map((item, idx) => normalizeOffer(item, idx, currency))
    .filter((item) => !item.reported && !isOfferHidden(item, nowMs));
  const availableCount = normalized.filter((item) => item.status !== 'claimed').length;
  const claimedCount = normalized.filter((item) => item.status === 'claimed').length;
  const hallTitle = escapeHtml(o.title || labels.hallTitle);
  const hallSubtitle = escapeHtml(o.subtitle || labels.hallSubtitle);
  const balanceLabel = escapeHtml(o.balanceLabel || labels.balanceLabel);
  const balanceText = escapeHtml(formatBalance(o.balance || 0, currency));
  const maxWidth = sanitizeStyleTokenValue(o.maxWidth || '480px') || '480px';
  const openFeedbackId = String(o.openFeedbackOfferId || '');
  const verifyingOfferId = String(o.verifyingOfferId || '');
  const copiedPromoCode = String(o.copiedPromoCode || '');
  const loadingState = Boolean(o.loading);
  const errorMessage = String(o.errorMessage || '').trim();
  const statusBannerHtml = errorMessage
    ? '<div class="adsos-ow-banner adsos-ow-banner--error" role="status" aria-live="polite" data-adsos-ow-error="1">' + escapeHtml(labels.errorPrefix + errorMessage) + '</div>'
    : (verifyingOfferId
      ? '<div class="adsos-ow-banner adsos-ow-banner--info" role="status" aria-live="polite" data-adsos-ow-verifying="1">' + escapeHtml(labels.verifyingBanner) + '</div>'
      : (loadingState
        ? '<div class="adsos-ow-banner adsos-ow-banner--info" role="status" aria-live="polite" data-adsos-ow-loading="1">' + escapeHtml(labels.loadingText) + '</div>'
        : ''));

  const iconGradients = [
    'linear-gradient(135deg, #1d4ed8 0%, #3b82f6 100%)',
    'linear-gradient(135deg, #0f766e 0%, #14b8a6 100%)',
    'linear-gradient(135deg, #7c3aed 0%, #a855f7 100%)',
    'linear-gradient(135deg, #b45309 0%, #f59e0b 100%)'
  ];

  const cardsHtml = normalized.length === 0
    ? '<div class="adsos-ow-empty">' +
        '<div class="adsos-ow-empty-title">' + escapeHtml(loadingState ? labels.loadingText : labels.emptyTitle) + '</div>' +
        '<div class="adsos-ow-empty-sub">' + escapeHtml(labels.emptySubtitle) + '</div>' +
        '<button type="button" class="adsos-ow-refresh-btn" data-adsos-ow-refresh="1">' + escapeHtml(labels.refreshLabel) + '</button>' +
      '</div>'
    : normalized.map((offer, idx) => {
        const isClaimed = offer.status === 'claimed';
        const isVerifying = verifyingOfferId && verifyingOfferId === offer.id;
        const isInProgress = offer.status === 'in_progress';
        const stateText = isClaimed
          ? labels.claimedCta
          : (isVerifying ? labels.verifyingCta : (isInProgress ? labels.inProgressCta : labels.startCta));
        const ctaClass = isClaimed
          ? 'adsos-ow-cta adsos-ow-cta--claimed'
          : (isInProgress ? 'adsos-ow-cta adsos-ow-cta--progress' : 'adsos-ow-cta adsos-ow-cta--start');
        const iconFallbackDiv = '<div class="adsos-ow-icon-fallback" style="background:' + iconGradients[idx % iconGradients.length] + '">' + escapeHtml(offer.initials) + '</div>';
        const iconHtml = offer.iconUrl
          ? '<img class="adsos-ow-icon-img" src="' + escapeHtml(offer.iconUrl) + '" alt="' + escapeHtml(offer.brandName) + '" width="52" height="52" loading="lazy" onerror="this.style.display=\'none\';if(this.nextElementSibling)this.nextElementSibling.style.display=\'flex\';" />' +
            '<div class="adsos-ow-icon-fallback" style="display:none;background:' + iconGradients[idx % iconGradients.length] + '">' + escapeHtml(offer.initials) + '</div>'
          : iconFallbackDiv;
        const stepsHtml = offer.steps.slice(0, 3).map((step) =>
          '<span class="adsos-ow-step-tag">' + escapeHtml(step) + '</span>'
        ).join('');
        const isCopied = Boolean(offer.promoCode && copiedPromoCode === offer.promoCode);
        const promoHtml = offer.promoCode
          ? '<button type="button" class="adsos-ow-promo-pill" data-adsos-promo-code="' + escapeHtml(offer.promoCode) + '" data-adsos-ow-copy-promo="' + escapeHtml(offer.promoCode) + '" aria-label="Copy promo code ' + escapeHtml(offer.promoCode) + '">' + (isCopied ? escapeHtml(labels.copiedText) : ('Code: ' + escapeHtml(offer.promoCode))) + '</button>'
          : '';
        const adBadgeText = escapeHtml(offer.adLabel || labels.adLabel);
        const showMenu = openFeedbackId && openFeedbackId === offer.id;
        const whyLinkHtml = offer.whyThisAdUrl
          ? '<a class="adsos-ow-fb-item" href="' + escapeHtml(offer.whyThisAdUrl) + '" target="_blank" rel="noopener noreferrer">' + escapeHtml(labels.whyThisAd) + '</a>'
          : '';
        return (
          '<article class="adsos-ow-card" data-adsos-offer-id="' + escapeHtml(offer.id) + '" data-adsos-status="' + escapeHtml(offer.status) + '">' +
            '<div class="adsos-ow-card-top">' +
              '<div class="adsos-ow-icon-wrap">' + iconHtml + '</div>' +
              '<div class="adsos-ow-card-body">' +
                '<div class="adsos-ow-card-meta">' +
                  '<span class="adsos-ow-brand">' + escapeHtml(offer.brandName) + '</span>' +
                  '<button type="button" class="adsos-ow-adchoices-btn" data-adsos-ow-menu-toggle="' + escapeHtml(offer.id) + '" aria-expanded="' + (showMenu ? 'true' : 'false') + '" aria-label="' + adBadgeText + ' info">' + adBadgeText + ' · ⓘ</button>' +
                '</div>' +
                '<h3 class="adsos-ow-card-title">' + escapeHtml(offer.title) + '</h3>' +
                '<p class="adsos-ow-card-subtitle">' + escapeHtml(offer.subtitle) + '</p>' +
              '</div>' +
            '</div>' +
            '<div class="adsos-ow-card-footer">' +
              '<div class="adsos-ow-steps">' + stepsHtml + promoHtml + '</div>' +
              '<button type="button" class="' + ctaClass + '" data-adsos-ow-cta="' + escapeHtml(offer.id) + '" data-adsos-status="' + escapeHtml(offer.status) + '"' + (isClaimed || isVerifying ? ' disabled' : '') + '>' +
                '<span class="adsos-ow-cta-reward">' + escapeHtml(offer.rewardLabel) + '</span>' +
                '<span class="adsos-ow-cta-state">' + escapeHtml(stateText) + '</span>' +
              '</button>' +
            '</div>' +
            '<div class="adsos-ow-feedback-menu' + (showMenu ? ' is-open' : '') + '" data-adsos-ow-menu="' + escapeHtml(offer.id) + '"' + (showMenu ? '' : ' hidden') + '>' +
              whyLinkHtml +
              '<button type="button" class="adsos-ow-fb-item" data-adsos-ow-report="' + escapeHtml(offer.id) + '" data-reason="misleading" data-action="report">' + escapeHtml(labels.reportAd) + '</button>' +
              '<button type="button" class="adsos-ow-fb-item" data-adsos-ow-report="' + escapeHtml(offer.id) + '" data-reason="repetitive" data-action="mute">' + escapeHtml(labels.muteAd) + '</button>' +
            '</div>' +
          '</article>'
        );
      }).join('');

  const css = [
    '.adsos-ow-root{box-sizing:border-box;width:100%;max-width:' + maxWidth + ';margin:0 auto;padding:12px;background:' + tokens.bgColor + ';color:' + tokens.textColor + ';font-family:' + tokens.fontFamily + ';border-radius:' + tokens.borderRadius + ';overflow-x:hidden;}',
    '.adsos-ow-root *,.adsos-ow-root *::before,.adsos-ow-root *::after{box-sizing:border-box;}',
    '.adsos-ow-header{background-color:' + (tokens.theme === 'dark' ? '#0f172a' : '#1e3a8a') + ';background-image:' + tokens.headerBg + ';color:' + tokens.headerText + ';border-radius:12px;padding:16px;margin-bottom:12px;box-shadow:0 6px 18px rgba(15,23,42,0.16);}',
    '.adsos-ow-header-top{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;flex-wrap:wrap;}',
    '.adsos-ow-title{margin:0;font-size:18px;font-weight:700;line-height:1.25;color:' + tokens.headerText + ';}',
    '.adsos-ow-subtitle{margin:4px 0 0;font-size:12px;line-height:1.4;color:' + tokens.headerSubtext + ';}',
    '.adsos-ow-balance-pill{display:inline-flex;flex-direction:column;align-items:flex-end;padding:8px 12px;border-radius:10px;background:' + tokens.balancePillBg + ';border:1px solid rgba(255,255,255,0.22);min-width:110px;}',
    '.adsos-ow-balance-label{font-size:10px;font-weight:600;letter-spacing:0.04em;text-transform:uppercase;color:' + tokens.headerSubtext + ';}',
    '.adsos-ow-balance-val{font-size:17px;font-weight:800;line-height:1.2;color:' + tokens.balancePillText + ';margin-top:2px;}',
    '.adsos-ow-header-stats{display:flex;align-items:center;gap:8px;margin-top:12px;font-size:11px;font-weight:600;color:' + tokens.headerSubtext + ';}',
    '.adsos-ow-stat-chip{display:inline-flex;align-items:center;padding:3px 9px;border-radius:999px;background:rgba(15,23,42,0.28);color:' + tokens.headerText + ';}',
    '.adsos-ow-banner{margin-bottom:10px;padding:8px 12px;border-radius:10px;font-size:12px;font-weight:600;line-height:1.4;}',
    '.adsos-ow-banner--info{background:rgba(29,78,216,0.12);color:' + tokens.textColor + ';border:1px solid ' + tokens.borderColor + ';}',
    '.adsos-ow-banner--error{background:#fef2f2;color:#991b1b;border:1px solid #fecaca;}',
    '.adsos-ow-list{display:flex;flex-direction:column;gap:10px;}',
    '.adsos-ow-card{position:relative;background:' + tokens.surfaceColor + ';border:1px solid ' + tokens.borderColor + ';border-radius:12px;padding:12px;box-shadow:0 2px 8px rgba(15,23,42,0.06);}',
    '.adsos-ow-card-top{display:flex;align-items:flex-start;gap:12px;}',
    '.adsos-ow-icon-wrap{flex:0 0 52px;width:52px;height:52px;border-radius:12px;overflow:hidden;background:' + tokens.tagBg + ';}',
    '.adsos-ow-icon-img{display:block;width:52px;height:52px;object-fit:contain;border-radius:12px;}',
    '.adsos-ow-icon-fallback{width:52px;height:52px;border-radius:12px;display:flex;align-items:center;justify-content:center;color:#ffffff;font-weight:800;font-size:18px;letter-spacing:0.02em;}',
    '.adsos-ow-card-body{flex:1 1 auto;min-width:0;}',
    '.adsos-ow-card-meta{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:3px;}',
    '.adsos-ow-brand{font-size:11px;font-weight:600;color:' + tokens.mutedColor + ';overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}',
    '.adsos-ow-adchoices-btn{border:0;cursor:pointer;display:inline-flex;align-items:center;min-height:44px;padding:6px 12px;border-radius:999px;background:' + tokens.badgeBg + ';color:' + tokens.badgeText + ';font-size:11px;font-weight:600;line-height:1.2;white-space:nowrap;}',
    '.adsos-ow-card-title{margin:0;font-size:15px;font-weight:700;line-height:1.3;color:' + tokens.textColor + ';overflow-wrap:anywhere;word-break:break-word;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;}',
    '.adsos-ow-card-subtitle{margin:3px 0 0;font-size:12px;line-height:1.4;color:' + tokens.mutedColor + ';overflow-wrap:anywhere;word-break:break-word;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;}',
    '.adsos-ow-card-footer{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-top:10px;padding-top:10px;border-top:1px solid ' + tokens.borderColor + ';flex-wrap:wrap;}',
    '.adsos-ow-steps{display:flex;align-items:center;gap:6px;flex-wrap:wrap;flex:1 1 160px;min-width:0;}',
    '.adsos-ow-step-tag{display:inline-flex;align-items:center;padding:3px 8px;border-radius:999px;background:' + tokens.tagBg + ';color:' + tokens.tagText + ';font-size:11px;font-weight:500;line-height:1.3;}',
    '.adsos-ow-promo-pill{cursor:pointer;display:inline-flex;align-items:center;padding:4px 10px;border-radius:999px;background:#fef3c7;color:#0f172a;border:1px dashed #d97706;font-size:11px;font-weight:800;line-height:1.3;letter-spacing:0.02em;}',
    '.adsos-ow-cta{border:0;cursor:pointer;display:inline-flex;align-items:center;gap:8px;min-height:44px;padding:8px 16px;border-radius:999px;font-size:12px;font-weight:700;line-height:1.2;white-space:nowrap;transition:transform 0.12s ease,opacity 0.12s ease;}',
    '.adsos-ow-cta--start{background:' + tokens.ctaBg + ';color:' + tokens.ctaText + ';}',
    '.adsos-ow-cta--progress{background:' + tokens.inProgressBg + ';color:' + tokens.inProgressText + ';}',
    '.adsos-ow-cta--claimed{background:' + tokens.claimedBg + ';color:' + tokens.claimedText + ';cursor:default;opacity:0.95;}',
    '.adsos-ow-cta-reward{font-weight:800;}',
    '.adsos-ow-cta-state{padding-left:6px;border-left:1px solid currentColor;font-weight:600;opacity:0.92;}',
    '.adsos-ow-feedback-menu{margin-top:8px;padding:8px;border-radius:10px;background:' + tokens.tagBg + ';border:1px solid ' + tokens.borderColor + ';display:flex;align-items:center;gap:8px;flex-wrap:wrap;}',
    '.adsos-ow-feedback-menu[hidden]{display:none;}',
    '.adsos-ow-fb-item{border:1px solid ' + tokens.borderColor + ';background:' + tokens.surfaceColor + ';color:' + tokens.textColor + ';border-radius:8px;min-height:44px;padding:6px 12px;font-size:11px;font-weight:600;text-decoration:none;cursor:pointer;display:inline-flex;align-items:center;}',
    '.adsos-ow-empty{background:' + tokens.surfaceColor + ';border:1px solid ' + tokens.borderColor + ';border-radius:12px;padding:24px 16px;text-align:center;}',
    '.adsos-ow-empty-title{font-size:15px;font-weight:700;color:' + tokens.textColor + ';}',
    '.adsos-ow-empty-sub{font-size:12px;color:' + tokens.mutedColor + ';margin-top:4px;}',
    '.adsos-ow-refresh-btn{margin-top:12px;border:0;cursor:pointer;min-height:44px;padding:10px 18px;border-radius:999px;background:' + tokens.ctaBg + ';color:' + tokens.ctaText + ';font-size:12px;font-weight:700;}'
  ].join('');

  return (
    '<section class="adsos-ow-root" data-adsos-offerwall="1" data-adsos-theme="' + escapeHtml(tokens.theme) + '">' +
      '<style>' + css + '</style>' +
      '<header class="adsos-ow-header">' +
        '<div class="adsos-ow-header-top">' +
          '<div class="adsos-ow-header-copy">' +
            '<h2 class="adsos-ow-title">' + hallTitle + '</h2>' +
            '<p class="adsos-ow-subtitle">' + hallSubtitle + '</p>' +
          '</div>' +
          '<div class="adsos-ow-balance-pill">' +
            '<span class="adsos-ow-balance-label">' + balanceLabel + '</span>' +
            '<span class="adsos-ow-balance-val" data-adsos-ow-balance="1">' + balanceText + '</span>' +
          '</div>' +
        '</div>' +
        '<div class="adsos-ow-header-stats">' +
          '<span class="adsos-ow-stat-chip" data-adsos-ow-available="' + availableCount + '">' + availableCount + ' ' + escapeHtml(labels.availableSuffix) + '</span>' +
          '<span class="adsos-ow-stat-chip" data-adsos-ow-claimed="' + claimedCount + '">' + claimedCount + ' ' + escapeHtml(labels.claimedCta) + '</span>' +
        '</div>' +
      '</header>' +
      statusBannerHtml +
      '<div class="adsos-ow-list">' + cardsHtml + '</div>' +
    '</section>'
  );
}

function decisionToOffer(decision, reqOpts) {
  if (!decision || typeof decision !== 'object') return null;
  const o = reqOpts || {};
  return {
    id: decision.taskId || decision.requestId || decision.creativeId || ('ow_' + Date.now()),
    taskId: decision.taskId || decision.creativeId || decision.requestId || ('task_' + Date.now()),
    requestId: decision.requestId || '',
    campaignId: decision.campaignId || '',
    creativeId: decision.creativeId || '',
    siteId: o.siteId || '',
    zoneId: o.zoneId || '',
    publisherId: o.publisherId || '',
    title: decision.title || 'Featured Reward Offer',
    subtitle: decision.body || decision.description || 'Complete this sponsored offer to earn your reward.',
    brandName: decision.sponsorName || decision.brandName || 'Sponsored',
    iconUrl: decision.iconUrl || decision.imageUrl || '',
    landingUrl: decision.resolvedLandingUrl || decision.clickRedirectUrl || decision.landingUrl || '',
    rewardAmount: decision.rewardAmount,
    rewardLabel: decision.rewardLabel,
    rewardPolicy: decision.rewardPolicy || decision.reward_policy || null,
    promoCode: decision.promoCode || decision.promo_code || '',
    hideAfterClickSec: decision.hideAfterClickSec != null ? decision.hideAfterClickSec : (decision.hide_after_click_sec || 0),
    zoneControls: decision.zoneControls || decision.zone_controls || null,
    payoutMicros: decision.payoutMicros || 0,
    currency: decision.currency || o.currency || 'Coins',
    steps: decision.steps,
    taskStartToken: String(decision.taskStartToken || decision.task_start_token || '').trim(),
    compliance: decision.compliance || null,
    style: decision.style || null,
    status: 'available'
  };
}

function mountOfferwall(container, client, opts) {
  if (!container) throw new Error('mountOfferwall requires a DOM container');
  const o = opts || {};
  const currency = String(o.currency || 'Coins');
  const state = {
    offers: Array.isArray(o.offers) ? o.offers.map((item, i) => normalizeOffer(item, i, currency)) : [],
    balance: Number(o.balance || 0) || 0,
    theme: o.theme || '',
    style: o.style || null,
    openFeedbackOfferId: '',
    verifyingOfferId: '',
    copiedPromoCode: '',
    loading: false,
    errorMessage: '',
    destroyed: false
  };

  function render() {
    if (state.destroyed) return '';
    const html = renderOfferwallHtml(state.offers, Object.assign({}, o, {
      balance: state.balance,
      theme: state.theme || o.theme,
      style: state.style || o.style,
      openFeedbackOfferId: state.openFeedbackOfferId,
      verifyingOfferId: state.verifyingOfferId,
      copiedPromoCode: state.copiedPromoCode,
      loading: state.loading,
      errorMessage: state.errorMessage
    }));
    if ('innerHTML' in container) {
      container.innerHTML = html;
    }
    return html;
  }

  const claimedOffersByKey = new Map();
  const startedTokensByKey = new Map();

  function rememberStartToken(offer, token) {
    const t = String(token || '').trim();
    if (!t || !offer) return;
    offer.taskStartToken = t;
    if (offer.id) startedTokensByKey.set(offer.id, t);
    if (offer.taskId) startedTokensByKey.set(offer.taskId, t);
  }

  for (let i = 0; i < state.offers.length; i++) {
    if (state.offers[i] && state.offers[i].taskStartToken) {
      rememberStartToken(state.offers[i], state.offers[i].taskStartToken);
    }
  }

  async function refresh() {
    if (!client || typeof client.requestOffer !== 'function') {
      render();
      return state.offers;
    }
    state.loading = true;
    state.errorMessage = '';
    render();
    let resp = null;
    try {
      resp = await client.requestOffer({
        siteId: o.siteId || '',
        zoneId: o.zoneId || '',
        publisherId: o.publisherId || '',
        userId: o.userId || o.userKey || '',
        brandId: o.brandId,
        language: o.locale || o.language || 'en',
        consent: o.consent
      });
    } catch (err) {
      if (state.destroyed) return state.offers;
      state.loading = false;
      state.errorMessage = (err && err.message) ? String(err.message) : 'network_error';
      render();
      return state.offers;
    }
    if (state.destroyed) return state.offers;
    state.loading = false;
    if (resp && resp.status === 200 && resp.body) {
      const list = Array.isArray(resp.body.offers)
        ? resp.body.offers
        : (resp.body.decision ? [decisionToOffer(resp.body.decision, o)] : []);
      const valid = list.filter(Boolean).map((item, i) => normalizeOffer(item, i, currency));
      if (valid.length > 0) {
        if (!state.style && valid[0].style) state.style = valid[0].style;
        // Wave 42 R-05: Never allow refresh() to regress an already-claimed task back to available!
        const prevClaimed = new Map(claimedOffersByKey);
        for (let i = 0; i < state.offers.length; i++) {
          const prev = state.offers[i];
          if (prev && prev.status === 'claimed') {
            if (prev.id) prevClaimed.set(prev.id, prev.claimedEventId || '');
            if (prev.taskId) prevClaimed.set(prev.taskId, prev.claimedEventId || '');
          }
        }
        for (let i = 0; i < valid.length; i++) {
          const item = valid[i];
          if (item.taskStartToken) {
            rememberStartToken(item, item.taskStartToken);
          } else {
            const savedTok = startedTokensByKey.get(item.id) || startedTokensByKey.get(item.taskId) || '';
            if (savedTok) item.taskStartToken = savedTok;
          }
          const claimedEv = prevClaimed.has(item.id)
            ? prevClaimed.get(item.id)
            : (prevClaimed.has(item.taskId) ? prevClaimed.get(item.taskId) : null);
          if (claimedEv !== null && claimedEv !== undefined) {
            item.status = 'claimed';
            if (claimedEv) item.claimedEventId = claimedEv;
          }
        }
        state.offers = valid;
      }
    }
    render();
    return state.offers;
  }

  function findOffer(offerId) {
    return state.offers.find((item) => item.id === offerId || item.taskId === offerId) || null;
  }

  function startOffer(offerId, startOpts) {
    const offer = findOffer(offerId);
    if (!offer || offer.status === 'claimed') return offer;
    const so = startOpts || {};
    const incomingTok = String(so.taskStartToken || so.task_start_token || offer.taskStartToken || '').trim();
    if (incomingTok) {
      rememberStartToken(offer, incomingTok);
    }
    offer.status = 'in_progress';
    if (offer.hideAfterClickSec > 0) {
      recordOfferClickHide(offer);
    }
    render();
    if (typeof o.onOpenOffer === 'function') {
      o.onOpenOffer(offer);
    } else if (offer.landingUrl && typeof window !== 'undefined' && typeof window.open === 'function') {
      window.open(offer.landingUrl, '_blank', 'noopener,noreferrer');
    }
    if (typeof o.onOfferStart === 'function') o.onOfferStart(offer);
    return offer;
  }

  async function beginOffer(offerId, startOpts) {
    const offer = findOffer(offerId);
    if (!offer || offer.status === 'claimed') return { offer, startResp: null, taskStartToken: '' };
    const so = startOpts || {};
    let startResp = null;
    let tok = String(so.taskStartToken || so.task_start_token || offer.taskStartToken || '').trim();
    if (!tok && client && typeof client.startTask === 'function') {
      startResp = await client.startTask({
        brandId: o.brandId,
        publisherId: offer.publisherId || o.publisherId || '',
        siteId: offer.siteId || o.siteId || '',
        zoneId: offer.zoneId || o.zoneId || '',
        campaignId: offer.campaignId || '',
        requestId: offer.requestId || '',
        taskId: offer.taskId || '',
        userId: String(so.userId || o.userId || o.userKey || '').trim()
      });
      if (startResp && startResp.taskStartToken) {
        tok = startResp.taskStartToken;
      }
    }
    startOffer(offerId, { taskStartToken: tok });
    return { offer, startResp, taskStartToken: tok };
  }

  const inFlightOffers = new Map();
  const claimedEventIds = new Set();

  async function completeOffer(offerId, extra) {
    const offer = findOffer(offerId);
    if (!offer) return { offer: null, callbackResp: null, ok: false };
    if (offer.status === 'claimed') return { offer, callbackResp: null, ok: true, replay: true };
    const key = String(offer.id || offer.taskId || offerId);
    if (inFlightOffers.has(key)) {
      return inFlightOffers.get(key);
    }
    const ext = extra || {};
    const uid = String(ext.userId || o.userId || o.userKey || '').trim();
    const expectedTaskId = String(offer.taskId || '').trim();
    if (!offer.nonce) {
      offer.nonce = ext.nonce || ('ow_' + String(expectedTaskId || key) + '_' + (uid || 'anon'));
    }
    // Wave 42 R-05: Require an explicit submitTaskCallback transport; never mark claimed without confirmed receipt.
    if (!client || typeof client.submitTaskCallback !== 'function') {
      state.errorMessage = 'missing_submit_handler';
      render();
      return { offer, callbackResp: null, ok: false, reason: 'missing_submit_handler' };
    }
    state.verifyingOfferId = offer.id;
    state.errorMessage = '';
    render();
    const work = (async () => {
      let callbackResp = null;
      const resolvedStartToken = String(
        offer.taskStartToken ||
        startedTokensByKey.get(offer.id) ||
        startedTokensByKey.get(expectedTaskId) ||
        ext.taskStartToken ||
        ext.task_start_token ||
        ''
      ).trim();
      try {
        callbackResp = await client.submitTaskCallback({
          brandId: o.brandId,
          publisherId: offer.publisherId || o.publisherId || '',
          siteId: offer.siteId || o.siteId || '',
          zoneId: offer.zoneId || o.zoneId || '',
          campaignId: offer.campaignId || '',
          requestId: offer.requestId || '',
          taskId: expectedTaskId,
          userId: uid,
          nonce: ext.nonce || offer.nonce,
          payoutMicros: offer.payoutMicros,
          currency: offer.currency,
          signature: ext.signature || offer.signature || '',
          taskStartToken: resolvedStartToken
        });
      } catch (_) {
        if (state.verifyingOfferId === offer.id) state.verifyingOfferId = '';
        state.errorMessage = 'transport_error';
        render();
        return { offer, callbackResp: null, ok: false, reason: 'transport_error' };
      }
      if (state.verifyingOfferId === offer.id) state.verifyingOfferId = '';
      const st = callbackResp && typeof callbackResp.status === 'number' ? callbackResp.status : 0;
      const body = callbackResp && callbackResp.body && typeof callbackResp.body === 'object' && !Array.isArray(callbackResp.body)
        ? callbackResp.body
        : null;
      const respEventId = body && typeof body.event_id === 'string' ? body.event_id.trim() : '';
      const respTaskId = body && typeof body.task_id === 'string' ? body.task_id.trim() : '';
      const respUserId = body && typeof body.user_id === 'string' ? body.user_id.trim() : '';
      const okResp = Boolean(
        st >= 200 && st < 300 && st !== 204 &&
        body &&
        body.ok === true &&
        !body.error &&
        body.granted !== false &&
        expectedTaskId !== '' && respTaskId === expectedTaskId &&
        respUserId !== '' && (uid === '' || respUserId === uid) &&
        respEventId !== ''
      );
      if (!okResp) {
        state.errorMessage = (body && body.error) ? String(body.error) : 'unconfirmed_receipt';
        render();
        return { offer, callbackResp, ok: false, reason: 'unconfirmed_receipt' };
      }
      if (state.destroyed) {
        return { offer, callbackResp, ok: false, reason: 'session_destroyed' };
      }
      const brandScope = String(o.brandId || (client && client.brandId) || '').trim();
      const userScope = respUserId || uid;
      const alreadyClaimedGlobally = isClaimedEventPersisted(brandScope, userScope, respEventId);
      if (offer.status === 'claimed' || claimedEventIds.has(respEventId) || alreadyClaimedGlobally) {
        offer.status = 'claimed';
        offer.claimedEventId = offer.claimedEventId || respEventId;
        claimedEventIds.add(respEventId);
        claimedOffersByKey.set(offer.id, offer.claimedEventId);
        claimedOffersByKey.set(offer.taskId, offer.claimedEventId);
        const liveRef = findOffer(offer.id) || findOffer(offer.taskId);
        if (liveRef) {
          liveRef.status = 'claimed';
          liveRef.claimedEventId = liveRef.claimedEventId || respEventId;
        }
        render();
        return { offer: liveRef || offer, callbackResp, ok: true, replay: true };
      }
      claimedEventIds.add(respEventId);
      persistClaimedEvent(brandScope, userScope, respEventId);
      offer.claimedEventId = respEventId;
      offer.status = 'claimed';
      claimedOffersByKey.set(offer.id, respEventId);
      claimedOffersByKey.set(offer.taskId, respEventId);
      const liveRef = findOffer(offer.id) || findOffer(offer.taskId);
      if (liveRef && liveRef !== offer) {
        liveRef.claimedEventId = respEventId;
        liveRef.status = 'claimed';
      }
      state.balance = Number((state.balance + offer.rewardAmount).toFixed(2));
      render();
      if (typeof o.onOfferClaimed === 'function') o.onOfferClaimed(liveRef || offer, callbackResp);
      return { offer: liveRef || offer, callbackResp, ok: true };
    })();
    const tracked = work.finally(() => {
      if (inFlightOffers.get(key) === tracked) {
        inFlightOffers.delete(key);
      }
    });
    inFlightOffers.set(key, tracked);
    return tracked;
  }

  async function reportOffer(offerId, reasonCode, action) {
    const offer = findOffer(offerId);
    if (!offer) return null;
    let resp = null;
    if (client && typeof client.reportAd === 'function') {
      resp = await client.reportAd({
        brandId: o.brandId,
        requestId: offer.requestId,
        campaignId: offer.campaignId,
        creativeId: offer.creativeId,
        siteId: offer.siteId || o.siteId || '',
        zoneId: offer.zoneId || o.zoneId || '',
        publisherId: offer.publisherId || o.publisherId || '',
        userKey: o.userId || o.userKey || '',
        reasonCode: reasonCode || 'misleading',
        action: action || 'report'
      });
    }
    offer.reported = true;
    state.openFeedbackOfferId = '';
    render();
    if (typeof o.onReportAd === 'function') o.onReportAd(offer, reasonCode || 'misleading', action || 'report', resp);
    return resp;
  }

  function onClick(ev) {
    const target = ev && ev.target && typeof ev.target.closest === 'function' ? ev.target : null;
    if (!target) return;
    const copyPromoBtn = target.closest('[data-adsos-ow-copy-promo]');
    if (copyPromoBtn) {
      const code = copyPromoBtn.getAttribute('data-adsos-ow-copy-promo') || '';
      if (code) {
        try {
          if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
            void navigator.clipboard.writeText(code);
          }
        } catch (_) {}
        state.copiedPromoCode = code;
        render();
        if (typeof o.onPromoCopy === 'function') o.onPromoCopy(code);
      }
      return;
    }
    const toggleBtn = target.closest('[data-adsos-ow-menu-toggle]');
    if (toggleBtn) {
      const id = toggleBtn.getAttribute('data-adsos-ow-menu-toggle') || '';
      state.openFeedbackOfferId = state.openFeedbackOfferId === id ? '' : id;
      render();
      return;
    }
    const reportBtn = target.closest('[data-adsos-ow-report]');
    if (reportBtn) {
      const id = reportBtn.getAttribute('data-adsos-ow-report') || '';
      const reason = reportBtn.getAttribute('data-reason') || 'misleading';
      const action = reportBtn.getAttribute('data-action') || 'report';
      void reportOffer(id, reason, action);
      return;
    }
    const refreshBtn = target.closest('[data-adsos-ow-refresh]');
    if (refreshBtn) {
      void refresh();
      return;
    }
    const ctaBtn = target.closest('[data-adsos-ow-cta]');
    if (ctaBtn) {
      const id = ctaBtn.getAttribute('data-adsos-ow-cta') || '';
      const offer = findOffer(id);
      if (!offer || offer.status === 'claimed') return;
      if (offer.status === 'available') {
        startOffer(id);
      } else if (offer.status === 'in_progress') {
        void completeOffer(id);
      }
    }
  }

  if (typeof container.addEventListener === 'function') {
    container.addEventListener('click', onClick);
  }

  render();
  if (state.offers.length === 0 && o.autoLoad !== false && client && typeof client.requestOffer === 'function') {
    void refresh();
  }

  return {
    render,
    refresh,
    startOffer,
    beginOffer,
    completeOffer,
    reportOffer,
    setTheme(nextTheme) {
      state.theme = nextTheme === 'dark' ? 'dark' : 'light';
      return render();
    },
    getState() {
      return {
        balance: state.balance,
        theme: state.theme || resolveOfferwallStyleTokens(state.style || o.style, o).theme,
        offers: state.offers.map((item) => Object.assign({}, item))
      };
    },
    destroy() {
      state.destroyed = true;
      if (typeof container.removeEventListener === 'function') {
        container.removeEventListener('click', onClick);
      }
    }
  };
}

function buildOfferwallAdRequest(opts) {
  const o = opts || {};
  const brand = String(o.brandId || '').trim();
  const payload = {
    requestId: o.requestId || 'ow_' + Date.now(),
    siteId: o.siteId,
    zoneId: o.zoneId,
    publisherId: o.publisherId,
    presentation: o.presentation || 'rewarded_card',
    userKey: o.userId || o.userKey || '',
    consent: o.consent || { region: 'NONE', withdrawn: false, denied: false },
    device: { type: o.deviceType || 'mobile', language: o.language || 'en' }
  };
  if (brand) payload.brand_id = brand;
  return payload;
}

class AdsosOfferwallClient {
  constructor(endpointOrOpts, brandId = '') {
    if (endpointOrOpts && typeof endpointOrOpts === 'object') {
      this.endpoint = String(endpointOrOpts.endpoint || '').replace(/\/+$/, '');
      this.brandId = String(endpointOrOpts.brandId || endpointOrOpts.brand_id || brandId || '').trim();
      this.fetchImpl = typeof endpointOrOpts.fetchImpl === 'function' ? endpointOrOpts.fetchImpl : null;
    } else {
      this.endpoint = String(endpointOrOpts || '').replace(/\/+$/, '');
      this.brandId = String(brandId || '').trim();
      this.fetchImpl = null;
    }
  }

  async _post(path, payload, brandOverride) {
    const brand = String(brandOverride !== undefined ? brandOverride : this.brandId).trim();
    const headers = { 'Content-Type': 'application/json' };
    if (brand) headers['X-AdsOS-Brand-ID'] = brand;
    const fn = this.fetchImpl || fetch;
    const res = await fn(this.endpoint + path, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload)
    });
    const body = res.status === 204 ? null : (typeof res.json === 'function' ? await res.json().catch(() => null) : (typeof res.text === 'function' ? JSON.parse((await res.text()) || 'null') : null));
    return { status: res.status, ok: res.ok, body };
  }

  requestOffer(opts) {
    const o = opts || {};
    return this._post('/v1/ad/request', buildOfferwallAdRequest(o), o.brandId);
  }

  async startTask(opts) {
    const o = opts || {};
    const brand = String(o.brandId !== undefined ? o.brandId : this.brandId).trim();
    const payload = {
      publisher_id: o.publisherId || '',
      site_id: o.siteId || '',
      zone_id: o.zoneId || '',
      campaign_id: o.campaignId || '',
      request_id: o.requestId || '',
      task_id: o.taskId || '',
      user_id: o.userId || ''
    };
    if (brand) payload.brand_id = brand;
    const res = await this._post('/v1/offerwall/task-start', payload, brand);
    const body = res && res.body && typeof res.body === 'object' ? res.body : null;
    const taskStartToken = String((body && (body.task_start_token || body.taskStartToken)) || '').trim();
    return Object.assign({}, res, { taskStartToken });
  }

  submitTaskCallback(opts) {
    const o = opts || {};
    const brand = String(o.brandId !== undefined ? o.brandId : this.brandId).trim();
    const taskStartToken = String(o.taskStartToken || o.task_start_token || '').trim();
    const payload = {
      publisher_id: o.publisherId,
      site_id: o.siteId || '',
      zone_id: o.zoneId || '',
      campaign_id: o.campaignId || '',
      task_id: o.taskId,
      user_id: o.userId,
      nonce: o.nonce,
      payout_micros: o.payoutMicros || 0,
      currency: o.currency || 'USD',
      signature: o.signature || ''
    };
    if (o.requestId) payload.request_id = String(o.requestId);
    if (taskStartToken) payload.task_start_token = taskStartToken;
    if (brand) payload.brand_id = brand;
    return this._post('/v1/offerwall/callback', payload, brand);
  }

  reportAd(opts) {
    const o = opts || {};
    const brand = String(o.brandId !== undefined ? o.brandId : this.brandId).trim();
    const payload = {
      request_id: o.requestId || '',
      campaign_id: o.campaignId || '',
      creative_id: o.creativeId || '',
      site_id: o.siteId || '',
      zone_id: o.zoneId || '',
      publisher_id: o.publisherId || '',
      reason_code: o.reasonCode || 'misleading',
      action: o.action || 'report',
      comment: o.comment || '',
      user_key: o.userKey || ''
    };
    if (brand) payload.brand_id = brand;
    return this._post('/v1/public/ad-feedback', payload, brand);
  }

  submitCmpReceipt(opts) {
    const o = opts || {};
    const brand = String(o.brandId !== undefined ? o.brandId : this.brandId).trim();
    const payload = {
      receipt_id: o.receiptId || '',
      site_id: o.siteId || '',
      zone_id: o.zoneId || '',
      user_key: o.userKey || '',
      cmp_vendor: o.cmpVendor || 'offerwall',
      consent_mode: o.consentMode || 'unknown',
      region: o.region || 'NONE',
      gdpr_applies: Boolean(o.gdprApplies),
      tcf_string: o.tcfString || '',
      us_privacy: o.usPrivacy || '',
      gpp_string: o.gppString || ''
    };
    if (brand) payload.brand_id = brand;
    return this._post('/v1/public/cmp/receipt', payload, brand);
  }
}

module.exports = {
  AdsosOfferwallClient,
  buildOfferwallAdRequest,
  COMPLIANCE_I18N_LABELS,
  sanitizeStyleTokenValue,
  resolveZoneControls,
  resolveRewardPolicy,
  isOfferHidden,
  recordOfferClickHide,
  clearHiddenOffers,
  clearClaimedOffers,
  resolveOfferwallStyleTokens,
  renderOfferwallHtml,
  mountOfferwall
};
