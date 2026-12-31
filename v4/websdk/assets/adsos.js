/* AdsOS 4.0 Web SDK — Active browser transport, consent, sandboxed render,
 * two-phase MRC viewability, batch events, and SafeFrame click bridge.
 * Targets AdsOS 4.0 endpoints: /v1/ad/request, /v1/events/batch, /v1/sdk/config,
 * /v1/vast, /v1/vast/event with server-signed tracker proofs (rid, exp, sig).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    var preAdsOS = root && root.AdsOS;
    var preQueue = preAdsOS && Array.isArray(preAdsOS.q) ? preAdsOS.q.slice() : [];
    var preGlobalQ = root && Array.isArray(root.adsosQ) ? root.adsosQ.slice() : [];
    var api = factory();
    root.AdsOS = api.AdsOS;
    root.AdsOSSdk = api;
    var allQueued = preQueue.concat(preGlobalQ);
    if (allQueued.length > 0 && typeof api.AdsOS.drainQueue === 'function') {
      api.AdsOS.drainQueue(allQueued);
    }
    if (root) {
      root.adsosQ = api.AdsOS.q;
    }
  }
})(typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : this, function () {
  'use strict';

  var SDK_VERSION = '4.1.0';
  var API_VERSION = '4.16.0';
  var STYLE_SCHEMA_VERSION = 'adsos.ad-style/v1';
  var MAX_DEBUG_WINDOW_MS = 30 * 60 * 1000;
  var SDK_DEBUG_ALLOWLIST = [
    'ts', 'sdk_version', 'platform', 'site_id', 'zone_id', 'request_id',
    'stage', 'result', 'reason_code', 'format', 'size', 'elapsed_ms',
    'viewability_state', 'consent_state'
  ];
  var SUPPORTED_STYLE_L2_BLOCKS = {
    media: 1, image: 1, video: 1, icon: 1, title: 1, body: 1, description: 1, cta: 1, sponsor: 1, badge: 1, ad_label: 1, text: 1, price: 1, promo: 1, rating: 1
  };
  var STYLE_L3_URL_RE = /\/styles\/[0-9a-f]{64}\/web\/index\.html(?:[?#]|$)/i;
  var SDK_PATHS = {
    adRequest: '/v1/ad/request',
    spc: '/v1/spc',
    eventsBatch: '/v1/events/batch',
    events: '/v1/events',
    sdkConfig: '/v1/sdk/config',
    vast: '/v1/vast',
    vmap: '/v1/vmap',
    vastEvent: '/v1/vast/event',
    sandboxFrame: '/v1/sandbox/frame',
    amp: '/v1/amp',
    ampRtc: '/v1/amp/rtc',
    openrtb2Prebid: '/v1/openrtb2/prebid',
    prebidBid: '/v1/prebid/bid',
    reservationRelease: '/v1/reservations/release',
    pushVapidKey: '/v1/push/vapid-public-key',
    pushSubscribe: '/v1/push/subscribe',
    pushUnsubscribe: '/v1/push/unsubscribe',
    pushEvent: '/v1/push/event',
    verificationEvents: '/v1/verification/events',
    iabCategories: '/v1/taxonomy/iab-categories',
    adFeedback: '/v1/public/ad-feedback',
    cmpReceipt: '/v1/public/cmp/receipt',
    sw: '/sdk/adsos-sw.js',
  };

  function collectContextualSignals() {
    var out = { pageTitle: '', metaKeywords: [], pageSnippet: '' };
    if (typeof document === 'undefined') return out;
    if (document.title) out.pageTitle = String(document.title).slice(0, 256);
    if (typeof document.querySelector === 'function') {
      var mk = document.querySelector('meta[name="keywords"]');
      if (mk && mk.getAttribute) {
        var raw = mk.getAttribute('content') || '';
        out.metaKeywords = raw.split(',').map(function (s) { return s.trim(); }).filter(Boolean).slice(0, 20);
      }
      var desc = document.querySelector('meta[name="description"]');
      if (desc && desc.getAttribute) {
        out.pageSnippet = String(desc.getAttribute('content') || '').slice(0, 512);
      }
    }
    return out;
  }

  function urlBase64ToUint8Array(base64String) {
    var padding = '='.repeat((4 - (base64String.length % 4)) % 4);
    var base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
    var rawData = typeof atob === 'function' ? atob(base64) : Buffer.from(base64, 'base64').toString('binary');
    var outputArray = new Uint8Array(rawData.length);
    for (var i = 0; i < rawData.length; ++i) outputArray[i] = rawData.charCodeAt(i);
    return outputArray;
  }

  var SANDBOX_MSG_SCHEMA = 'adsos.sandbox.v1';

  var FORMAT_TEMPLATES = {
    sticky_bar: {
      role: 'region',
      position: 'fixed-bottom',
      dismissible: true,
      fixedHeight: true,
      defaultAspect: '320/50',
      css: 'position:fixed;left:0;right:0;bottom:0;z-index:2147483000;display:flex;flex-direction:column;justify-content:center;align-items:center;background:rgba(15,23,42,0.92);backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px);box-shadow:0 -4px 20px rgba(0,0,0,.24);border-radius:12px 12px 0 0;padding-bottom:env(safe-area-inset-bottom,0px);overflow:visible;box-sizing:border-box;margin:0 auto;pointer-events:auto;',
    },
    interstitial: {
      role: 'dialog',
      position: 'overlay',
      dismissible: true,
      defaultAspect: '320/480',
      css: 'position:fixed;inset:0;z-index:2147483500;display:flex;flex-direction:column;justify-content:center;align-items:center;background:rgba(15,23,42,.84);backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);padding:12px;box-sizing:border-box;',
    },
    interstitial_countdown: {
      role: 'dialog',
      position: 'overlay',
      dismissible: true,
      countdownSec: 5,
      defaultAspect: '320/480',
      css: 'position:fixed;inset:0;z-index:2147483500;display:flex;flex-direction:column;justify-content:center;align-items:center;background:rgba(15,23,42,.84);backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);padding:12px;box-sizing:border-box;',
    },
    slider: {
      role: 'complementary',
      position: 'bottom-right',
      dismissible: true,
      defaultAspect: '300/250',
      css: 'position:fixed;top:0px;left:0px;right:auto;bottom:auto;will-change:transform;z-index:2147483100;max-width:calc(100vw - 32px);background:rgba(15,23,42,0.92);backdrop-filter:blur(12px);-webkit-backdrop-filter:blur(12px);border:1px solid rgba(255,255,255,0.16);box-shadow:0 14px 36px rgba(15,23,42,.36);border-radius:14px;overflow:hidden;box-sizing:border-box;pointer-events:none;',
    },
    floating: {
      role: 'complementary',
      position: 'bottom-right',
      dismissible: true,
      defaultAspect: '300/250',
      css: 'position:fixed;top:0px;left:0px;right:auto;bottom:auto;will-change:transform;z-index:2147483100;max-width:calc(100vw - 32px);background:rgba(15,23,42,0.92);backdrop-filter:blur(12px);-webkit-backdrop-filter:blur(12px);border:1px solid rgba(255,255,255,0.16);box-shadow:0 14px 36px rgba(15,23,42,.36);border-radius:14px;overflow:hidden;box-sizing:border-box;pointer-events:none;',
    },
    layer: {
      role: 'complementary',
      position: 'bottom-right',
      dismissible: true,
      defaultAspect: '300/250',
      css: 'position:fixed;top:0px;left:0px;right:auto;bottom:auto;will-change:transform;z-index:2147483100;max-width:calc(100vw - 32px);background:rgba(15,23,42,0.92);backdrop-filter:blur(12px);-webkit-backdrop-filter:blur(12px);border:1px solid rgba(255,255,255,0.16);box-shadow:0 14px 36px rgba(15,23,42,.36);border-radius:14px;overflow:hidden;box-sizing:border-box;pointer-events:none;',
    },
    out_stream: {
      role: 'region',
      position: 'in-article',
      dismissible: false,
      responsiveFrame: true,
      defaultAspect: '16/9',
      css: 'position:relative;width:100%;max-width:640px;margin:16px auto;aspect-ratio:16/9;overflow:hidden;background:#0f172a;border-radius:12px;box-shadow:0 8px 28px rgba(15,23,42,.22);',
    },
    takeover: {
      role: 'dialog',
      position: 'fullscreen',
      dismissible: true,
      defaultAspect: '970/250',
      css: 'position:fixed;inset:0;z-index:2147483400;display:flex;flex-direction:column;justify-content:center;align-items:center;background:rgba(15,23,42,.88);backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);padding:12px;box-sizing:border-box;',
    },
    native_widget: {
      role: 'article',
      position: 'inline',
      dismissible: false,
      fluidHeight: true,
      defaultAspect: '300/250',
      css: 'position:relative;display:flex;flex-direction:column;gap:8px;width:100%;max-width:100%;padding:0;border:0;background:transparent;font-family:system-ui,-apple-system,sans-serif;box-sizing:border-box;',
    },
    native_feed: {
      role: 'article',
      position: 'inline',
      dismissible: false,
      fluidHeight: true,
      defaultAspect: '300/250',
      css: 'position:relative;display:flex;flex-direction:column;gap:8px;width:100%;max-width:100%;padding:0;border:0;background:transparent;font-family:system-ui,-apple-system,sans-serif;box-sizing:border-box;',
    },
    native_content: {
      role: 'article',
      position: 'inline',
      dismissible: false,
      fluidHeight: true,
      defaultAspect: '300/250',
      css: 'position:relative;display:flex;flex-direction:column;gap:8px;width:100%;max-width:100%;padding:0;border:0;background:transparent;font-family:system-ui,-apple-system,sans-serif;box-sizing:border-box;',
    },
    rewarded: {
      role: 'dialog',
      position: 'overlay',
      dismissible: true,
      countdownSec: 5,
      responsiveFrame: true,
      defaultAspect: '16/9',
      css: 'position:fixed;inset:0;z-index:2147483500;display:flex;flex-direction:column;justify-content:center;align-items:center;background:rgba(15,23,42,.90);backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);padding:12px;box-sizing:border-box;',
    },
    rewarded_card: {
      role: 'dialog',
      position: 'overlay',
      dismissible: true,
      countdownSec: 5,
      defaultAspect: '320/480',
      css: 'position:fixed;inset:0;z-index:2147483500;display:flex;flex-direction:column;justify-content:center;align-items:center;background:rgba(15,23,42,.86);backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);padding:12px;box-sizing:border-box;',
    },
    popunder: {
      role: 'presentation',
      position: 'gesture-link',
      dismissible: false,
      defaultAspect: '1/1',
      css: 'position:relative;display:inline-block;',
    },
    in_page_push: {
      role: 'status',
      position: 'top-right',
      dismissible: true,
      fixedHeight: true,
      defaultAspect: '320/100',
      css: 'position:fixed;top:0px;left:0px;right:auto;bottom:auto;will-change:transform;z-index:2147483200;width:340px;max-width:calc(100vw - 32px);padding:0;border-radius:14px;background:rgba(15,23,42,0.88);backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px);border:1px solid rgba(255,255,255,0.16);box-shadow:0 14px 36px rgba(15,23,42,.38);overflow:hidden;box-sizing:border-box;pointer-events:none;transition:opacity .28s ease;',
    },
    parallax: {
      role: 'region',
      position: 'in-article',
      dismissible: false,
      defaultAspect: '300/250',
      css: 'position:relative;overflow:hidden;width:100%;',
    },
    interscroller: {
      role: 'region',
      position: 'in-article',
      dismissible: false,
      defaultAspect: '320/480',
      css: 'position:relative;clip-path:inset(0);width:100%;',
    },
    expandable: {
      role: 'region',
      position: 'inline',
      dismissible: true,
      defaultAspect: '320/50',
      css: 'position:relative;overflow:hidden;transition:height .25s ease;',
    },
    carousel: {
      role: 'region',
      position: 'inline',
      dismissible: false,
      fluidHeight: true,
      defaultAspect: '300/250',
      css: 'position:relative;overflow:hidden;width:100%;box-sizing:border-box;',
    },
    dpa: {
      role: 'region',
      position: 'inline',
      dismissible: false,
      fluidHeight: true,
      defaultAspect: '300/250',
      css: 'position:relative;overflow:hidden;width:100%;box-sizing:border-box;',
    },
    skin_wallpaper: {
      role: 'presentation',
      position: 'wallpaper',
      dismissible: true,
      defaultAspect: '970/250',
      css: 'position:relative;width:100%;background-size:cover;background-position:center;',
    },
  };

  var STANDARD_RESPONSIVE_IAB_SIZES = [
    [970, 250], [970, 90], [728, 90], [468, 60],
    [336, 280], [320, 100], [320, 50],
    [300, 250], [300, 100], [300, 50],
    [250, 250], [200, 200], [160, 600],
  ];

  function computeResponsiveAllowedSizes(containerWidth) {
    var w = Number(containerWidth);
    if (!Number.isFinite(w) || w <= 0) return [];
    var out = [];
    for (var i = 0; i < STANDARD_RESPONSIVE_IAB_SIZES.length; i++) {
      if (STANDARD_RESPONSIVE_IAB_SIZES[i][0] <= w) {
        out.push(STANDARD_RESPONSIVE_IAB_SIZES[i].slice());
      }
    }
    return out;
  }

  function measureSlotContainerWidth(slot) {
    var w = 0;
    try {
      var cur = slot;
      var hops = 0;
      while (cur && hops < 4 && w <= 0) {
        hops++;
        if (typeof cur.clientWidth === 'number' && cur.clientWidth > 0) w = Math.floor(cur.clientWidth);
        else if (typeof cur.offsetWidth === 'number' && cur.offsetWidth > 0) w = Math.floor(cur.offsetWidth);
        else if (typeof cur.getBoundingClientRect === 'function') {
          var r = cur.getBoundingClientRect();
          if (r && r.width > 0) w = Math.floor(r.width);
        }
        cur = cur.parentElement;
      }
      if (w <= 0 && typeof window !== 'undefined' && typeof window.innerWidth === 'number' && window.innerWidth > 0) {
        w = Math.floor(window.innerWidth);
      }
    } catch (_) {}
    return w > 0 ? w : 0;
  }

  function normalizeClientPresentation(raw) {
    var k = String(raw || '').toLowerCase().trim();
    if (!k) return '';
    if (k === 'rewarded_video' || k === 'rewarded-video') return 'rewarded';
    if (k === 'anchor' || k === 'sticky' || k === 'sticky-bar') return 'sticky_bar';
    if (k === 'popup' || k === 'interstitial_ad' || k === 'interstitial-ad') return 'interstitial';
    if (k === 'in-page-push') return 'in_page_push';
    if (k === 'out-stream' || k === 'outstream') return 'out_stream';
    if (k === 'in-stream' || k === 'instream') return 'in_stream';
    if (k === 'rewarded-card') return 'rewarded_card';
    return k;
  }

  function detectClientDeviceHints() {
    var dev = {};
    try {
      if (typeof window !== 'undefined') {
        var vw = Number(window.innerWidth || (window.screen && window.screen.width) || 0) || 0;
        var vh = Number(window.innerHeight || (window.screen && window.screen.height) || 0) || 0;
        if (vw > 0) dev.width = Math.floor(vw);
        if (vh > 0) dev.height = Math.floor(vh);
        if (vw > 0) {
          dev.type = vw <= 767 ? 'mobile' : (vw <= 1024 ? 'tablet' : 'desktop');
        }
      }
    } catch (_) {}
    return dev;
  }

  function normalizeAllowedSizesList(raw) {
    if (!raw) return [];
    if (typeof raw === 'string') return parseAllowedSizesAttr(raw);
    if (!Array.isArray(raw)) return [];
    var out = [];
    var seen = {};
    function pushPair(w, h) {
      var wi = Math.floor(Number(w) || 0);
      var hi = Math.floor(Number(h) || 0);
      if (wi <= 0 || hi <= 0 || wi > 10000 || hi > 10000) return;
      var k = wi + 'x' + hi;
      if (seen[k]) return;
      seen[k] = true;
      out.push([wi, hi]);
    }
    for (var i = 0; i < raw.length; i++) {
      var item = raw[i];
      if (Array.isArray(item) && item.length >= 2) {
        pushPair(item[0], item[1]);
      } else if (typeof item === 'string') {
        var m = /^(\d{2,4})x(\d{2,4})$/i.exec(item.trim());
        if (m) pushPair(parseInt(m[1], 10), parseInt(m[2], 10));
      } else if (item && typeof item === 'object') {
        pushPair(item.width || item.w, item.height || item.h);
      }
    }
    return out;
  }

  function parseAllowedSizesAttr(raw) {
    var s = String(raw || '').trim();
    if (!s) return [];
    try {
      if (s.charAt(0) === '[') {
        var parsed = JSON.parse(s);
        if (Array.isArray(parsed)) {
          return normalizeAllowedSizesList(parsed);
        }
      }
    } catch (_) {}
    var out = [];
    var parts = s.split(/[,;\s]+/);
    for (var i = 0; i < parts.length; i++) {
      var m = /^(\d{2,4})x(\d{2,4})$/i.exec(parts[i].trim());
      if (m) out.push([parseInt(m[1], 10), parseInt(m[2], 10)]);
    }
    return out;
  }

  function resolveFluidSlotParams(slot, cfg) {
    var c = cfg || {};
    var attrMode = slot && typeof slot.getAttribute === 'function'
      ? String(slot.getAttribute('data-adsos-size-mode') || slot.getAttribute('data-size-mode') || '').toLowerCase().trim()
      : '';
    var attrResp = slot && typeof slot.getAttribute === 'function'
      ? String(slot.getAttribute('data-adsos-responsive') || '').toLowerCase().trim() === 'true'
      : false;
    var attrAllowed = slot && typeof slot.getAttribute === 'function'
      ? parseAllowedSizesAttr(slot.getAttribute('data-adsos-allowed-sizes') || slot.getAttribute('data-allowed-sizes') || '')
      : [];
    var attrW = slot && typeof slot.getAttribute === 'function' ? parseInt(slot.getAttribute('data-adsos-width') || '0', 10) || 0 : 0;
    var attrH = slot && typeof slot.getAttribute === 'function' ? parseInt(slot.getAttribute('data-adsos-height') || '0', 10) || 0 : 0;
    var cfgMode = String(c.sizeMode || c.size_mode || attrMode || '').toLowerCase().trim();
    var isFluidReq = cfgMode === 'fluid' || cfgMode === 'responsive' || attrMode === 'fluid' || attrMode === 'responsive' || attrResp || c.width === 0;
    var isSizeSetReq = cfgMode === 'size_set' || attrMode === 'size_set';
    var out = {};
    var cfgAllowed = normalizeAllowedSizesList(c.allowedSizes || c.allowed_sizes);
    if (cfgAllowed.length > 0) {
      out.allowedSizes = cfgAllowed;
    } else if (attrAllowed.length > 0) {
      out.allowedSizes = attrAllowed;
    }
    if (typeof c.width !== 'number' && attrW > 0) out.width = attrW;
    if (typeof c.height !== 'number' && attrH > 0) out.height = attrH;
    if (typeof c.containerWidth === 'number' && c.containerWidth > 0) {
      out.containerWidth = Math.floor(c.containerWidth);
    }
    if (!isFluidReq && !isSizeSetReq) {
      return out;
    }
    var cw = out.containerWidth > 0 ? out.containerWidth : measureSlotContainerWidth(slot);
    if (cw > 0) {
      out.containerWidth = cw;
    }
    if (isSizeSetReq && out.allowedSizes && out.allowedSizes.length > 0 && cw > 0) {
      var intersected = out.allowedSizes.filter(function (sz) { return sz[0] <= cw; });
      if (intersected.length > 0) out.allowedSizes = intersected;
    }
    if (isFluidReq && cw > 0 && !out.allowedSizes) {
      var fitted = computeResponsiveAllowedSizes(cw);
      if (fitted.length > 0) out.allowedSizes = fitted;
    }
    return out;
  }

  function escapeAttr(val) {
    return String(val || '')
      .replace(/&/g, '&amp;')
      .replace(/"/g, '&quot;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  function parseCssColorLuminance(raw) {
    var s = String(raw || '').trim().toLowerCase();
    if (!s || s === 'transparent' || s === 'inherit' || s === 'initial') return null;
    var hex = s.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
    var r, g, b;
    if (hex) {
      var h = hex[1];
      if (h.length === 3) {
        r = parseInt(h[0] + h[0], 16);
        g = parseInt(h[1] + h[1], 16);
        b = parseInt(h[2] + h[2], 16);
      } else {
        r = parseInt(h.slice(0, 2), 16);
        g = parseInt(h.slice(2, 4), 16);
        b = parseInt(h.slice(4, 6), 16);
      }
      return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
    }
    var rgb = s.match(/^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)$/);
    if (rgb) {
      var alpha = rgb[4] !== undefined ? parseFloat(rgb[4]) : 1;
      if (alpha < 0.15) return null;
      r = parseFloat(rgb[1]);
      g = parseFloat(rgb[2]);
      b = parseFloat(rgb[3]);
      return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
    }
    return null;
  }

  function srgbChannelLinear(v) {
    var c = v / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  }

  var NAMED_CSS_RGB = {
    black: [0, 0, 0], white: [255, 255, 255], gray: [128, 128, 128], grey: [128, 128, 128],
    silver: [192, 192, 192], red: [255, 0, 0], maroon: [128, 0, 0], yellow: [255, 255, 0],
    olive: [128, 128, 0], lime: [0, 255, 0], green: [0, 128, 0], aqua: [0, 255, 255],
    cyan: [0, 255, 255], teal: [0, 128, 128], blue: [0, 0, 255], navy: [0, 0, 128],
    fuchsia: [255, 0, 255], magenta: [255, 0, 255], purple: [128, 0, 128],
    orange: [255, 165, 0], gold: [255, 215, 0]
  };

  function parseCssColorRelativeLuminance(raw) {
    var s = String(raw || '').trim().toLowerCase();
    if (!s || s === 'transparent' || s === 'inherit' || s === 'initial') return null;
    if (Object.prototype.hasOwnProperty.call(NAMED_CSS_RGB, s)) {
      var nr = NAMED_CSS_RGB[s];
      return 0.2126 * srgbChannelLinear(nr[0]) + 0.7152 * srgbChannelLinear(nr[1]) + 0.0722 * srgbChannelLinear(nr[2]);
    }
    var hex = s.match(/^#([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i);
    var r, g, b;
    if (hex) {
      var h = hex[1];
      if (h.length === 3 || h.length === 4) {
        if (h.length === 4 && parseInt(h[3] + h[3], 16) / 255 < 0.15) return null;
        r = parseInt(h[0] + h[0], 16);
        g = parseInt(h[1] + h[1], 16);
        b = parseInt(h[2] + h[2], 16);
      } else {
        if (h.length === 8 && parseInt(h.slice(6, 8), 16) / 255 < 0.15) return null;
        r = parseInt(h.slice(0, 2), 16);
        g = parseInt(h.slice(2, 4), 16);
        b = parseInt(h.slice(4, 6), 16);
      }
      return 0.2126 * srgbChannelLinear(r) + 0.7152 * srgbChannelLinear(g) + 0.0722 * srgbChannelLinear(b);
    }
    var rgb = s.match(/^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)$/);
    if (rgb) {
      var alpha = rgb[4] !== undefined ? parseFloat(rgb[4]) : 1;
      if (alpha < 0.15) return null;
      r = parseFloat(rgb[1]);
      g = parseFloat(rgb[2]);
      b = parseFloat(rgb[3]);
      return 0.2126 * srgbChannelLinear(r) + 0.7152 * srgbChannelLinear(g) + 0.0722 * srgbChannelLinear(b);
    }
    return null;
  }

  function wcagContrastRatio(fgCol, bgCol) {
    var lf = parseCssColorRelativeLuminance(fgCol);
    var lb = parseCssColorRelativeLuminance(bgCol);
    if (lf === null || lb === null) return null;
    return (Math.max(lf, lb) + 0.05) / (Math.min(lf, lb) + 0.05);
  }

  function computeContrastTextColor(bgColor, fallback) {
    var lum = parseCssColorRelativeLuminance(bgColor);
    if (lum === null) return fallback || '#ffffff';
    // Exact WCAG 2.1 contrast ratio comparison: #0f172a (L=0.00881) vs #ffffff (L=1.0).
    var cWhite = 1.05 / (lum + 0.05);
    var cDark = (lum + 0.05) / (0.00881 + 0.05);
    return cDark >= cWhite ? '#0f172a' : '#ffffff';
  }

  function sanitizePromoCode(raw) {
    var s = String(raw || '').trim();
    if (!s || s.length > 64) return '';
    var cleaned = s.replace(/[^A-Za-z0-9._\-+ ]/g, '').trim();
    return cleaned.slice(0, 64);
  }

  function normalizeZoneControls(raw) {
    var src = raw && typeof raw === 'object' ? raw : null;
    if (!src) return {};
    var out = {};
    var tm = String(src.themeMode || src.theme_mode || '').toLowerCase().trim();
    if (tm === 'auto_host' || tm === 'light' || tm === 'dark' || tm === 'custom') {
      out.themeMode = tm;
    }
    var bg = sanitizeSafeCssColor(src.bgColor || src.bg_color || '');
    if (bg) out.bgColor = bg;
    var txt = sanitizeSafeCssColor(src.textColor || src.text_color || '');
    if (txt) out.textColor = txt;
    var acc = sanitizeSafeCssColor(src.accentColor || src.accent_color || '');
    if (acc) out.accentColor = acc;
    var rawRad = src.borderRadiusPx !== undefined ? src.borderRadiusPx : src.border_radius_px;
    if (typeof rawRad === 'number' && Number.isFinite(rawRad) && rawRad > 0) {
      out.borderRadiusPx = Math.min(64, Math.max(0, Math.floor(rawRad)));
    }
    var ff = sanitizeStyleTokenValue(src.fontFamily || src.font_family || '');
    if (ff) out.fontFamily = ff;
    var rawRef = src.autoRefreshSec !== undefined ? src.autoRefreshSec : src.auto_refresh_sec;
    if (typeof rawRef === 'number' && Number.isFinite(rawRef) && rawRef > 0) {
      out.autoRefreshSec = Math.min(300, Math.max(30, Math.floor(rawRef)));
    }
    var rawLazy = src.lazyLoadMarginPx !== undefined ? src.lazyLoadMarginPx : src.lazy_load_margin_px;
    if (typeof rawLazy === 'number' && Number.isFinite(rawLazy) && rawLazy > 0) {
      out.lazyLoadMarginPx = Math.min(2000, Math.floor(rawLazy));
    }
    var rawMax = src.maxAdsPerPage !== undefined ? src.maxAdsPerPage : src.max_ads_per_page;
    if (typeof rawMax === 'number' && Number.isFinite(rawMax) && rawMax > 0) {
      out.maxAdsPerPage = Math.min(100, Math.floor(rawMax));
    }
    if (typeof src.closeable === 'boolean') out.closeable = src.closeable;
    var rawDelay = src.closeDelaySec !== undefined ? src.closeDelaySec : src.close_delay_sec;
    if (typeof rawDelay === 'number' && Number.isFinite(rawDelay) && rawDelay > 0) {
      out.closeDelaySec = Math.min(5, Math.max(0, Math.floor(rawDelay)));
    }
    var rawMuted = src.videoStartMuted !== undefined ? src.videoStartMuted : src.video_start_muted;
    if (typeof rawMuted === 'boolean') out.videoStartMuted = rawMuted;
    var rawResp = src.responsiveScale !== undefined ? src.responsiveScale : src.responsive_scale;
    if (typeof rawResp === 'boolean') out.responsiveScale = rawResp;
    var raw1px = src.appNativeRequireViewport1px !== undefined
      ? src.appNativeRequireViewport1px
      : src.app_native_require_viewport_1px_before_imp;
    if (typeof raw1px === 'boolean') out.appNativeRequireViewport1px = raw1px;
    var trig = String(src.vastExternalCpmTrigger || src.vast_external_cpm_trigger || '').toLowerCase().trim();
    if (trig === 'start' || trig === 'impression') out.vastExternalCpmTrigger = trig;
    var rawSkin = src.allowPageSkin !== undefined ? src.allowPageSkin : src.allow_page_skin;
    if (typeof rawSkin === 'boolean') out.allowPageSkin = rawSkin;
    var gam = String(src.gamAdUnit || src.gam_ad_unit || '').trim();
    if (gam && /^\/[A-Za-z0-9_.,/\-]{1,256}$/.test(gam)) out.gamAdUnit = gam;
    return out;
  }

  function detectHostThemeContext(container, styleTokens, zoneControls) {
    var zc = normalizeZoneControls(zoneControls);
    var tok = styleTokens && typeof styleTokens === 'object' ? styleTokens : {};
    var hostDark = false;
    var hostBgFound = false;
    var hostFont = '';
    var cssVarAccent = '';
    var cssVarRadius = '';
    var cssVarBg = '';
    var cssVarText = '';
    var cssVarFont = '';
    try {
      if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
        var cur = container;
        var steps = 0;
        while (cur && steps < 12) {
          steps++;
          if (cur.nodeType === 1) {
            var cs = window.getComputedStyle(cur);
            if (cs) {
              if (!hostBgFound) {
                var lum = parseCssColorLuminance(cs.backgroundColor);
                if (lum !== null) {
                  hostDark = lum < 0.45;
                  hostBgFound = true;
                }
              }
              if (!hostFont && cs.fontFamily) {
                var ffClean = sanitizeStyleTokenValue(cs.fontFamily);
                if (ffClean) hostFont = ffClean;
              }
              if (typeof cs.getPropertyValue === 'function') {
                if (!cssVarAccent) cssVarAccent = sanitizeSafeCssColor(cs.getPropertyValue('--adsos-accent'));
                if (!cssVarRadius) cssVarRadius = sanitizeStyleTokenValue(cs.getPropertyValue('--adsos-radius'));
                if (!cssVarBg) cssVarBg = sanitizeSafeCssColor(cs.getPropertyValue('--adsos-bg'));
                if (!cssVarText) cssVarText = sanitizeSafeCssColor(cs.getPropertyValue('--adsos-text'));
                if (!cssVarFont) cssVarFont = sanitizeStyleTokenValue(cs.getPropertyValue('--adsos-font'));
              }
            }
          }
          cur = cur.parentElement;
        }
        if (typeof document !== 'undefined') {
          var roots = [document.body, document.documentElement];
          for (var ri = 0; ri < roots.length; ri++) {
            if (!roots[ri]) continue;
            var rcs = window.getComputedStyle(roots[ri]);
            if (!rcs) continue;
            if (!hostBgFound) {
              var rLum = parseCssColorLuminance(rcs.backgroundColor);
              if (rLum !== null) {
                hostDark = rLum < 0.45;
                hostBgFound = true;
              }
            }
            if (!hostFont && rcs.fontFamily) {
              var rff = sanitizeStyleTokenValue(rcs.fontFamily);
              if (rff) hostFont = rff;
            }
            if (typeof rcs.getPropertyValue === 'function') {
              if (!cssVarAccent) cssVarAccent = sanitizeSafeCssColor(rcs.getPropertyValue('--adsos-accent'));
              if (!cssVarRadius) cssVarRadius = sanitizeStyleTokenValue(rcs.getPropertyValue('--adsos-radius'));
              if (!cssVarBg) cssVarBg = sanitizeSafeCssColor(rcs.getPropertyValue('--adsos-bg'));
              if (!cssVarText) cssVarText = sanitizeSafeCssColor(rcs.getPropertyValue('--adsos-text'));
              if (!cssVarFont) cssVarFont = sanitizeStyleTokenValue(rcs.getPropertyValue('--adsos-font'));
            }
          }
        }
      }
      if (!hostBgFound && typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
        if (window.matchMedia('(prefers-color-scheme: dark)').matches) hostDark = true;
      }
    } catch (_) {}

    // Precedence: ZoneControls > Zone/Site/Brand Style tokens > Auto-Host CSS vars & DOM detection.
    var mergedTokens = {};
    if (cssVarBg) mergedTokens.bg_color = cssVarBg;
    if (cssVarText) mergedTokens.text_color = cssVarText;
    if (cssVarAccent) {
      mergedTokens.accent_color = cssVarAccent;
      mergedTokens.cta_bg = cssVarAccent;
      mergedTokens.cta_text = computeContrastTextColor(cssVarAccent, '#ffffff');
    }
    if (cssVarRadius) mergedTokens.border_radius = cssVarRadius;
    if (cssVarFont || hostFont) mergedTokens.font_family = cssVarFont || hostFont;

    Object.keys(tok).forEach(function (k) {
      if (!tok[k]) return;
      var val = String(tok[k]);
      // DEV-STYLE-001 (BD-56): Cleanly separate cta_label (button copy) vs cta_text (CSS text color).
      if (k === 'cta_label' || k === 'ctaLabel') {
        if (k === 'cta_label' || !mergedTokens.cta_label) mergedTokens.cta_label = val;
        return;
      }
      if (k === 'ctaText') {
        if (sanitizeSafeCssColor(val)) {
          if (!mergedTokens.cta_text) mergedTokens.cta_text = sanitizeSafeCssColor(val);
        } else if (!mergedTokens.cta_label) {
          mergedTokens.cta_label = val;
        }
        return;
      }
      if (k === 'cta_text') {
        var safeCtaCol = sanitizeSafeCssColor(val);
        if (safeCtaCol) mergedTokens.cta_text = safeCtaCol;
        return;
      }
      mergedTokens[k] = tok[k];
    });

    var darkMode = hostDark;
    var tokTheme = String(tok.theme || '').toLowerCase().trim();
    if (tokTheme === 'dark') darkMode = true;
    else if (tokTheme === 'light') darkMode = false;
    else if (tok.bg_color) {
      var tokLum = parseCssColorLuminance(tok.bg_color);
      if (tokLum !== null) darkMode = tokLum < 0.45;
    }

    var themeMode = zc.themeMode || (tokTheme === 'custom' ? 'custom' : 'auto_host');
    if (zc.themeMode === 'dark') {
      darkMode = true;
      mergedTokens.theme = 'dark';
    } else if (zc.themeMode === 'light') {
      darkMode = false;
      mergedTokens.theme = 'light';
    } else if (zc.themeMode === 'custom') {
      mergedTokens.theme = 'custom';
    }
    if (zc.bgColor) {
      mergedTokens.bg_color = zc.bgColor;
      var zBgLum = parseCssColorLuminance(zc.bgColor);
      if (zBgLum !== null) darkMode = zBgLum < 0.45;
    }
    if (zc.textColor) mergedTokens.text_color = zc.textColor;
    if (zc.accentColor) {
      mergedTokens.accent_color = zc.accentColor;
      mergedTokens.cta_bg = zc.accentColor;
      mergedTokens.cta_text = computeContrastTextColor(zc.accentColor, '#ffffff');
    }
    if (typeof zc.borderRadiusPx === 'number' && zc.borderRadiusPx > 0) {
      mergedTokens.border_radius = zc.borderRadiusPx + 'px';
    }
    if (zc.fontFamily) mergedTokens.font_family = zc.fontFamily;

    var resolvedTheme = (themeMode === 'custom' || (zc.bgColor || zc.accentColor)) && zc.themeMode === 'custom'
      ? 'custom'
      : (darkMode ? 'dark' : 'light');

    return {
      theme: resolvedTheme,
      themeMode: themeMode,
      darkMode: darkMode,
      hostFontFamily: hostFont,
      tokens: mergedTokens,
      zoneControls: zc,
    };
  }

  function detectHostDarkMode(container, styleTokens, zoneControls) {
    return detectHostThemeContext(container, styleTokens, zoneControls).darkMode;
  }

  function formatRewardLabel(rewardPolicy) {
    var rp = rewardPolicy && typeof rewardPolicy === 'object' ? rewardPolicy : null;
    if (!rp) return 'Reward';
    var item = String(rp.rewardItem || rp.reward_item || rp.currency || '').trim();
    var rawAmt = rp.rewardAmount !== undefined ? rp.rewardAmount : rp.reward_amount;
    var amt = '';
    if (typeof rawAmt === 'number' && Number.isFinite(rawAmt) && rawAmt > 0) {
      amt = String(rawAmt);
    } else if (typeof rawAmt === 'string' && rawAmt.trim()) {
      amt = rawAmt.trim();
    } else if (typeof rp.amountMicros === 'number' && rp.amountMicros > 0) {
      amt = rp.amountMicros % 1000000 === 0
        ? String(rp.amountMicros / 1000000)
        : String(Number((rp.amountMicros / 1000000).toFixed(2)));
    }
    if (amt && item) return '+' + amt + ' ' + item;
    if (item) return item;
    if (amt) return '+' + amt + ' Reward';
    return 'Reward';
  }

  function buildPromoBadgeHtml(promoCode, themeOpts) {
    var code = sanitizePromoCode(promoCode);
    if (!code) return '';
    var to = themeOpts || {};
    var dark = Boolean(to.darkMode);
    var tokens = to.tokens || {};
    var accent = tokens.accent_color || tokens.cta_bg || (dark ? '#38bdf8' : '#2563eb');
    var bg = dark ? 'rgba(255,255,255,0.10)' : 'rgba(15,23,42,0.06)';
    var fg = dark ? '#f8fafc' : (tokens.text_color || '#0f172a');
    return (
      '<button type="button" data-adsos-promo-code="' + escapeAttr(code) + '" ' +
      'title="Click to copy promo code" ' +
      'style="display:inline-flex;align-items:center;gap:5px;padding:4px 10px;border-radius:999px;border:1px dashed ' + escapeAttr(accent) + ';background:' + bg + ';color:' + fg + ';font-size:11px;font-weight:700;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;cursor:pointer;line-height:1.2;white-space:nowrap">' +
      '<span>Code: ' + escapeAttr(code) + '</span><span aria-hidden="true">📋</span></button>'
    );
  }

  // Page-wide hide-after-click registry (sessionStorage backed with in-memory fallback)
  var hideAfterClickStore = {};
  function hacStorageKey(zoneId, campaignId) {
    return 'adsos:hac:' + String(campaignId || '') + (zoneId ? (':' + String(zoneId)) : '');
  }
  function recordHideAfterClick(zoneId, campaignId, sec) {
    var s = Number(sec);
    if (!campaignId || !Number.isFinite(s) || s <= 0) return;
    var exp = Date.now() + Math.floor(s) * 1000;
    var kGlobal = hacStorageKey('', campaignId);
    var kZone = zoneId ? hacStorageKey(zoneId, campaignId) : '';
    hideAfterClickStore[kGlobal] = exp;
    if (kZone) hideAfterClickStore[kZone] = exp;
    try {
      if (typeof sessionStorage !== 'undefined' && sessionStorage && typeof sessionStorage.setItem === 'function') {
        sessionStorage.setItem(kGlobal, String(exp));
        if (kZone) sessionStorage.setItem(kZone, String(exp));
      }
    } catch (_) {}
  }
  function isHiddenAfterClick(zoneId, campaignId) {
    if (!campaignId) return false;
    var now = Date.now();
    var keys = zoneId ? [hacStorageKey(zoneId, campaignId), hacStorageKey('', campaignId)] : [hacStorageKey('', campaignId)];
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      var exp = hideAfterClickStore[k] || 0;
      if (!exp) {
        try {
          if (typeof sessionStorage !== 'undefined' && sessionStorage && typeof sessionStorage.getItem === 'function') {
            var raw = sessionStorage.getItem(k);
            if (raw) exp = parseInt(raw, 10) || 0;
          }
        } catch (_) {}
      }
      if (exp > now) return true;
      if (exp > 0) {
        delete hideAfterClickStore[k];
        try {
          if (typeof sessionStorage !== 'undefined' && sessionStorage && typeof sessionStorage.removeItem === 'function') {
            sessionStorage.removeItem(k);
          }
        } catch (_) {}
      }
    }
    return false;
  }
  function clearHideAfterClick() {
    hideAfterClickStore = {};
    try {
      if (typeof sessionStorage !== 'undefined' && sessionStorage && typeof sessionStorage.length === 'number') {
        var toDel = [];
        for (var i = 0; i < sessionStorage.length; i++) {
          var k = sessionStorage.key(i);
          if (k && k.indexOf('adsos:hac:') === 0) toDel.push(k);
        }
        for (var j = 0; j < toDel.length; j++) sessionStorage.removeItem(toDel[j]);
      }
    } catch (_) {}
  }

  // Page-wide mounted slot registry for Publisher maxAdsPerPage enforcement
  var mountedAdSlots = [];
  function pruneMountedAdSlots() {
    var alive = [];
    for (var i = 0; i < mountedAdSlots.length; i++) {
      var el = mountedAdSlots[i];
      if (!el) continue;
      if (el.isConnected === false) continue;
      if (typeof el.getAttribute === 'function' && (el.getAttribute('data-adsos-closed') === '1' || el.getAttribute('data-adsos-hidden-after-click') === '1')) {
        continue;
      }
      alive.push(el);
    }
    mountedAdSlots = alive;
    return mountedAdSlots;
  }
  function isSlotMounted(el) {
    var list = pruneMountedAdSlots();
    for (var i = 0; i < list.length; i++) {
      if (list[i] === el) return true;
    }
    return false;
  }
  function registerMountedSlot(el) {
    if (!el) return;
    if (!isSlotMounted(el)) mountedAdSlots.push(el);
  }
  function unregisterMountedSlot(el) {
    if (!el) return;
    var next = [];
    for (var i = 0; i < mountedAdSlots.length; i++) {
      if (mountedAdSlots[i] !== el) next.push(mountedAdSlots[i]);
    }
    mountedAdSlots = next;
  }
  function getMountedSlotCount() {
    return pruneMountedAdSlots().length;
  }

  // Viewport Overlay Courtesy & Collision Manager (V2):
  // - Mobile (<= 768px): enforce at most 1 active fixed-edge overlay (sticky_bar/floating/slider/layer/in_page_push) per page.
  // - Desktop (> 768px): coordinate vertical corner offsets (window.__adsosCornerOffsets__) with >= 16px gap and 0 overlap.
  var OVERLAY_STACK_GAP_PX = 16;
  var DESKTOP_MAX_FIXED_OVERLAYS = 2;
  var STICKY_TOP_TAB_CLEARANCE_PX = 22;
  var activeFixedEdgeOverlays = [];
  var overlayViewportListenersInstalled = false;
  var overlayRecomputeRafPending = false;
  function isMobileViewport() {
    return typeof window !== 'undefined' && typeof window.innerWidth === 'number' && window.innerWidth > 0 && window.innerWidth <= 768;
  }
  function isFixedEdgeOverlayFormat(pres) {
    var k = String(pres || '').toLowerCase().trim();
    return k === 'sticky_bar' || k === 'floating' || k === 'slider' || k === 'layer' || k === 'in_page_push';
  }
  function pruneActiveFixedEdgeOverlays() {
    var alive = [];
    for (var i = 0; i < activeFixedEdgeOverlays.length; i++) {
      var item = activeFixedEdgeOverlays[i];
      if (!item || !item.container) continue;
      if (item.container.isConnected === false) continue;
      if (item.wrapper && item.wrapper.isConnected === false) continue;
      if (typeof item.container.getAttribute === 'function') {
        if (
          item.container.getAttribute('data-adsos-closed') === '1' ||
          item.container.getAttribute('data-adsos-muted') === '1' ||
          item.container.getAttribute('data-adsos-hidden-after-click') === '1' ||
          item.container.getAttribute('data-adsos-skipped')
        ) {
          continue;
        }
      }
      if (item.container.style && item.container.style.display === 'none') continue;
      alive.push(item);
    }
    activeFixedEdgeOverlays = alive;
    return activeFixedEdgeOverlays;
  }
  function countOtherActiveFixedEdgeOverlays(container) {
    var list = pruneActiveFixedEdgeOverlays();
    var cnt = 0;
    for (var i = 0; i < list.length; i++) {
      if (list[i].container !== container) cnt++;
    }
    return cnt;
  }
  function hasOtherActiveFixedEdgeOverlay(container) {
    return countOtherActiveFixedEdgeOverlays(container) > 0;
  }
  function shouldCapFixedEdgeOverlay(container, format, maxOverride) {
    if (!isFixedEdgeOverlayFormat(format)) return '';
    if (isMobileViewport()) {
      return hasOtherActiveFixedEdgeOverlay(container) ? 'mobile_overlay_courtesy_cap' : '';
    }
    var cap = (typeof maxOverride === 'number' && maxOverride > 0) ? Math.floor(maxOverride) : DESKTOP_MAX_FIXED_OVERLAYS;
    return countOtherActiveFixedEdgeOverlays(container) >= cap ? 'desktop_overlay_courtesy_cap' : '';
  }
  function getActiveFixedEdgeOverlayCount() {
    return pruneActiveFixedEdgeOverlays().length;
  }
  function measureOverlayEntryHeight(entry) {
    var h = (entry && typeof entry.height === 'number' && entry.height > 0) ? entry.height : 0;
    try {
      if (entry && entry.wrapper && typeof entry.wrapper.getBoundingClientRect === 'function') {
        var r = entry.wrapper.getBoundingClientRect();
        if (r && r.height > 0) h = Math.ceil(r.height);
      }
    } catch (_) {}
    if (h <= 0) {
      var fmt = entry ? entry.format : '';
      h = fmt === 'sticky_bar' ? 50 : (fmt === 'in_page_push' ? 100 : 250);
    }
    return h;
  }
  function measureOverlayEntryWidth(entry) {
    var w = (entry && typeof entry.width === 'number' && entry.width > 0) ? entry.width : 0;
    try {
      if (entry && entry.wrapper && typeof entry.wrapper.getBoundingClientRect === 'function') {
        var r = entry.wrapper.getBoundingClientRect();
        if (r && r.width > 0) w = Math.ceil(r.width);
      }
    } catch (_) {}
    if (w <= 0) {
      var fmt = entry ? entry.format : '';
      w = fmt === 'sticky_bar' ? 320 : (fmt === 'in_page_push' ? 340 : 300);
    }
    return w;
  }
  function measureTopHeaderBottom() {
    if (typeof document === 'undefined' || typeof document.querySelectorAll !== 'function') return 0;
    var maxBottom = 0;
    try {
      var headers = document.querySelectorAll('header, nav, [role="banner"], [role="navigation"]');
      for (var i = 0; i < headers.length; i++) {
        var el = headers[i];
        if (!el || typeof el.getBoundingClientRect !== 'function') continue;
        if (el.style && (el.style.display === 'none' || el.style.visibility === 'hidden')) continue;
        if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
          var cs = window.getComputedStyle(el);
          if (cs && (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity || '1') === 0)) continue;
        }
        var r = el.getBoundingClientRect();
        if (!r) continue;
        if (r.width > 150 && r.height > 0 && r.top <= 32 && r.bottom > 0 && r.bottom <= 220) {
          if (r.bottom > maxBottom) maxBottom = r.bottom;
        }
      }
    } catch (_) {}
    return maxBottom;
  }
  function isOverlayDescendantOrFixed(el, overlayList) {
    if (!el) return true;
    for (var i = 0; i < overlayList.length; i++) {
      var ov = overlayList[i];
      if (!ov) continue;
      if (el === ov.container || el === ov.wrapper) return true;
      if (ov.container && typeof ov.container.contains === 'function' && ov.container.contains(el)) return true;
      if (ov.wrapper && typeof ov.wrapper.contains === 'function' && ov.wrapper.contains(el)) return true;
    }
    var cur = el;
    while (cur && cur.nodeType === 1) {
      if (typeof cur.getAttribute === 'function') {
        var df = String(cur.getAttribute('data-adsos-format') || '').toLowerCase();
        if (
          df === 'sticky_bar' || df === 'floating' || df === 'slider' || df === 'layer' ||
          df === 'in_page_push' || df === 'interstitial' || df === 'interstitial_countdown' ||
          df === 'rewarded_card' || df === 'takeover'
        ) {
          return true;
        }
      }
      if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
        try {
          var cs = window.getComputedStyle(cur);
          if (cs && cs.position === 'fixed') return true;
        } catch (_) {}
      }
      cur = cur.parentElement;
    }
    return false;
  }
  function collectVisibleInlineAdRects(overlayList) {
    var rects = [];
    if (typeof document === 'undefined' || typeof document.querySelectorAll !== 'function' || typeof window === 'undefined') {
      return rects;
    }
    var vw = typeof window.innerWidth === 'number' && window.innerWidth > 0 ? window.innerWidth : 1280;
    var vh = typeof window.innerHeight === 'number' && window.innerHeight > 0 ? window.innerHeight : 800;
    try {
      var nodes = document.querySelectorAll('[data-filled="1"], [data-adsos-spc-rendered="1"], [data-adsos-mounted="1"], [data-adsos-universal-mounted="1"], [data-adsos-slot], [data-adsos-zone], ins.adsos-slot');
      var seen = [];
      for (var i = 0; i < nodes.length; i++) {
        var n = nodes[i];
        if (!n || typeof n.getBoundingClientRect !== 'function') continue;
        var dup = false;
        for (var s = 0; s < seen.length; s++) {
          if (seen[s] === n) { dup = true; break; }
        }
        if (dup) continue;
        seen.push(n);
        if (typeof n.getAttribute === 'function') {
          if (
            n.getAttribute('data-filled') === '0' ||
            n.getAttribute('data-adsos-closed') === '1' ||
            n.getAttribute('data-adsos-muted') === '1' ||
            n.getAttribute('data-adsos-skipped')
          ) {
            continue;
          }
          var hasAdChild = Boolean(
            n.getAttribute('data-filled') === '1' ||
            n.getAttribute('data-adsos-spc-rendered') === '1' ||
            (typeof n.querySelector === 'function' && n.querySelector('iframe, img, video, [data-adsos-native="1"], [data-adsos-dpa-carousel="1"]'))
          );
          if (!hasAdChild) continue;
        }
        if (n.style && (n.style.display === 'none' || n.style.visibility === 'hidden')) continue;
        if (isOverlayDescendantOrFixed(n, overlayList)) continue;
        if (typeof window.getComputedStyle === 'function') {
          var cs = window.getComputedStyle(n);
          if (cs && (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity || '1') === 0)) continue;
        }
        var r = n.getBoundingClientRect();
        if (!r || r.width < 20 || r.height < 20) continue;
        if (r.bottom <= 0 || r.top >= vh || r.right <= 0 || r.left >= vw) continue;
        rects.push({ left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height });
      }
    } catch (_) {}
    return rects;
  }
  function collectVisibleHeadingRects(overlayList) {
    var rects = [];
    if (typeof document === 'undefined' || typeof document.querySelectorAll !== 'function' || typeof window === 'undefined') {
      return rects;
    }
    var vw = typeof window.innerWidth === 'number' && window.innerWidth > 0 ? window.innerWidth : 1280;
    var vh = typeof window.innerHeight === 'number' && window.innerHeight > 0 ? window.innerHeight : 800;
    try {
      var headings = document.querySelectorAll('main h1, article h1, h1');
      var seen = [];
      for (var i = 0; i < headings.length; i++) {
        var h = headings[i];
        if (!h || typeof h.getBoundingClientRect !== 'function') continue;
        var dup = false;
        for (var s = 0; s < seen.length; s++) {
          if (seen[s] === h) { dup = true; break; }
        }
        if (dup) continue;
        seen.push(h);
        if (h.style && (h.style.display === 'none' || h.style.visibility === 'hidden')) continue;
        if (isOverlayDescendantOrFixed(h, overlayList || [])) continue;
        if (typeof window.getComputedStyle === 'function') {
          var cs = window.getComputedStyle(h);
          if (cs && (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity || '1') === 0)) continue;
        }
        var r = h.getBoundingClientRect();
        if (!r || r.width < 20 || r.height < 10) continue;
        if (r.bottom <= 0 || r.top >= vh || r.right <= 0 || r.left >= vw) continue;
        rects.push({ left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height });
      }
    } catch (_) {}
    return rects;
  }
  function boxIntersectsAnyInlineAd(box, inlineRects, padPx) {
    var pad = typeof padPx === 'number' ? padPx : 8;
    for (var i = 0; i < inlineRects.length; i++) {
      var r = inlineRects[i];
      if (!(box.right + pad <= r.left || box.left - pad >= r.right || box.bottom + pad <= r.top || box.top - pad >= r.bottom)) {
        return true;
      }
    }
    return false;
  }
  function ensureFixedOverlayViewportListeners() {
    if (overlayViewportListenersInstalled || typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
    overlayViewportListenersInstalled = true;
    var scheduleRecompute = function () {
      if (overlayRecomputeRafPending) return;
      if (activeFixedEdgeOverlays.length === 0) return;
      overlayRecomputeRafPending = true;
      var run = function () {
        overlayRecomputeRafPending = false;
        if (activeFixedEdgeOverlays.length > 0) {
          recomputeFixedEdgeOverlayOffsets();
        }
      };
      if (typeof window.requestAnimationFrame === 'function') {
        window.requestAnimationFrame(run);
      } else {
        setTimeout(run, 50);
      }
    };
    window.addEventListener('scroll', scheduleRecompute, { passive: true });
    window.addEventListener('resize', scheduleRecompute, { passive: true });
  }
  function applyFixedOverlayTransform(wEl, targetLeft, targetTop) {
    if (!wEl || !wEl.style) return;
    var x = Math.round(typeof targetLeft === 'number' && isFinite(targetLeft) ? targetLeft : 0);
    var y = Math.round(typeof targetTop === 'number' && isFinite(targetTop) ? targetTop : 0);
    if (wEl.style.top !== '0px') wEl.style.top = '0px';
    if (wEl.style.left !== '0px') wEl.style.left = '0px';
    if (wEl.style.right !== 'auto') wEl.style.right = 'auto';
    if (wEl.style.bottom !== 'auto') wEl.style.bottom = 'auto';
    if (wEl.style.willChange !== 'transform') wEl.style.willChange = 'transform';
    wEl.style.transform = 'translate3d(' + x + 'px, ' + y + 'px, 0)';
  }
  function applyMobileFixedBottomRight(wEl, bottomOffset, rightOffset) {
    if (!wEl || !wEl.style) return;
    var b = Math.round(typeof bottomOffset === 'number' && isFinite(bottomOffset) ? bottomOffset : 12);
    var r = Math.round(typeof rightOffset === 'number' && isFinite(rightOffset) ? rightOffset : 12);
    if (wEl.style.bottom !== (b + 'px')) wEl.style.bottom = b + 'px';
    if (wEl.style.right !== (r + 'px')) wEl.style.right = r + 'px';
    if (wEl.style.top !== 'auto') wEl.style.top = 'auto';
    if (wEl.style.left !== 'auto') wEl.style.left = 'auto';
    if (wEl.style.transform !== 'none') wEl.style.transform = 'none';
    if (wEl.style.willChange !== 'auto') wEl.style.willChange = 'auto';
  }
  function ensurePositionedContainer(el) {
    if (!el || !el.style) return;
    var inlinePos = String(el.style.position || '').trim().toLowerCase();
    if (inlinePos && inlinePos !== 'static') return;
    var rawCss = String(el.style.cssText || '');
    if (/\bposition\s*:\s*(relative|absolute|fixed|sticky)\b/i.test(rawCss)) return;
    var compPos = '';
    try {
      if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
        var cs = window.getComputedStyle(el);
        if (cs && cs.position) compPos = String(cs.position).trim().toLowerCase();
      }
    } catch (_) {}
    if (!compPos || compPos === 'static') {
      el.style.position = 'relative';
    }
  }
  function recomputeFixedEdgeOverlayOffsets() {
    var list = pruneActiveFixedEdgeOverlays();
    var bottomBarH = 0;
    for (var i = 0; i < list.length; i++) {
      if (list[i].format === 'sticky_bar') {
        var sh = measureOverlayEntryHeight(list[i]) + STICKY_TOP_TAB_CLEARANCE_PX;
        if (sh > bottomBarH) bottomBarH = sh;
      }
    }
    var mobile = isMobileViewport();
    var vw = (typeof window !== 'undefined' && typeof window.innerWidth === 'number' && window.innerWidth > 0) ? window.innerWidth : 1280;
    var vh = (typeof window !== 'undefined' && typeof window.innerHeight === 'number' && window.innerHeight > 0) ? window.innerHeight : 800;
    var edgeGap = mobile ? 12 : OVERLAY_STACK_GAP_PX;
    var headerBottom = measureTopHeaderBottom();
    var topRightOffset = headerBottom > 0 ? Math.max(edgeGap, Math.ceil(headerBottom) + 12) : edgeGap;
    var topLeftOffset = topRightOffset;
    var bottomRightOffset = bottomBarH > 0 ? (bottomBarH + OVERLAY_STACK_GAP_PX) : edgeGap;
    var bottomLeftOffset = bottomRightOffset;
    var inlineRects = collectVisibleInlineAdRects(list);
    var headingRects = mobile ? [] : collectVisibleHeadingRects(list);
    var pushObstacles = inlineRects.concat(headingRects);
    var toYield = [];

    for (var j = 0; j < list.length; j++) {
      var item = list[j];
      var wEl = item.wrapper;
      var oh = measureOverlayEntryHeight(item);
      var ow = measureOverlayEntryWidth(item);
      if (item.format === 'in_page_push') {
        if (mobile) {
          // Mobile: ALWAYS dock in_page_push cleanly with bottom/right (no translate3d vh drift when iOS address bar resizes).
          if (wEl && wEl.style) {
            applyMobileFixedBottomRight(wEl, bottomRightOffset, edgeGap);
            wEl.style.opacity = '';
            if (typeof wEl.removeAttribute === 'function') wEl.removeAttribute('data-adsos-collision-parked');
            if (typeof wEl.setAttribute === 'function') wEl.setAttribute('data-adsos-dock', 'bottom-right');
          }
          bottomRightOffset += oh + OVERLAY_STACK_GAP_PX;
        } else if (pushObstacles.length > 0 && wEl && wEl.style) {
          // Desktop: NEVER fall back to top-left (which overlaps article <h1>). Try top-right -> bottom-right -> yield/park.
          var trLeft = Math.max(edgeGap, vw - edgeGap - ow);
          var trBox = { left: trLeft, right: trLeft + ow, top: topRightOffset, bottom: topRightOffset + oh };
          var pushBrTop = vh - bottomRightOffset - oh;
          var pushBrBox = { left: trLeft, right: trLeft + ow, top: pushBrTop, bottom: vh - bottomRightOffset };
          if (ow > 340 && boxIntersectsAnyInlineAd(trBox, pushObstacles, 0)) {
            var compactLeft = Math.max(edgeGap, vw - edgeGap - 340);
            var compactTrBox = { left: compactLeft, right: compactLeft + 340, top: topRightOffset, bottom: topRightOffset + oh };
            if (!boxIntersectsAnyInlineAd(compactTrBox, pushObstacles, 0)) {
              ow = 340;
              trLeft = compactLeft;
              trBox = compactTrBox;
              wEl.style.width = '340px';
              var pushIfr = typeof wEl.querySelector === 'function' ? wEl.querySelector('iframe') : null;
              if (pushIfr && pushIfr.style) pushIfr.style.width = '340px';
            }
          }
          if (!boxIntersectsAnyInlineAd(trBox, pushObstacles, 0)) {
            applyFixedOverlayTransform(wEl, trLeft, topRightOffset);
            wEl.style.opacity = '';
            if (typeof wEl.removeAttribute === 'function') wEl.removeAttribute('data-adsos-collision-parked');
            if (typeof wEl.setAttribute === 'function') wEl.setAttribute('data-adsos-dock', 'top-right');
            topRightOffset += oh + OVERLAY_STACK_GAP_PX;
          } else if (pushBrTop >= topRightOffset && !boxIntersectsAnyInlineAd(pushBrBox, pushObstacles, 0)) {
            applyFixedOverlayTransform(wEl, trLeft, Math.max(edgeGap, pushBrTop));
            wEl.style.opacity = '';
            if (typeof wEl.removeAttribute === 'function') wEl.removeAttribute('data-adsos-collision-parked');
            if (typeof wEl.setAttribute === 'function') wEl.setAttribute('data-adsos-dock', 'bottom-right');
            bottomRightOffset += oh + OVERLAY_STACK_GAP_PX;
          } else {
            var pushRendered = item.container && typeof item.container.getAttribute === 'function' && item.container.getAttribute('data-rendered') === '1';
            if (!pushRendered && typeof item.onCollisionYield === 'function') {
              toYield.push(item);
            } else {
              applyFixedOverlayTransform(wEl, trLeft, topRightOffset);
              wEl.style.opacity = '0';
              if (typeof wEl.setAttribute === 'function') wEl.setAttribute('data-adsos-collision-parked', '1');
            }
          }
        } else {
          if (wEl && wEl.style) {
            var defPushLeft = Math.max(edgeGap, vw - edgeGap - ow);
            applyFixedOverlayTransform(wEl, defPushLeft, topRightOffset);
            wEl.style.opacity = '';
            if (typeof wEl.removeAttribute === 'function') wEl.removeAttribute('data-adsos-collision-parked');
            if (typeof wEl.setAttribute === 'function') wEl.setAttribute('data-adsos-dock', 'top-right');
          }
          topRightOffset += oh + OVERLAY_STACK_GAP_PX;
        }
      } else if (item.format === 'floating' || item.format === 'slider' || item.format === 'layer') {
        var checkCollision = !mobile && item.avoidInlineCollision !== false && inlineRects.length > 0;
        var brLeft = Math.max(edgeGap, vw - edgeGap - ow);
        var brTop = Math.max(edgeGap, vh - bottomRightOffset - oh);
        if (checkCollision && wEl && wEl.style) {
          var brBox = { left: brLeft, right: brLeft + ow, top: vh - bottomRightOffset - oh, bottom: vh - bottomRightOffset };
          var blTop = Math.max(edgeGap, vh - bottomLeftOffset - oh);
          var blBox = { left: edgeGap, right: edgeGap + ow, top: vh - bottomLeftOffset - oh, bottom: vh - bottomLeftOffset };
          if (!boxIntersectsAnyInlineAd(brBox, inlineRects, 8)) {
            applyFixedOverlayTransform(wEl, brLeft, brTop);
            wEl.style.opacity = '';
            if (typeof wEl.removeAttribute === 'function') wEl.removeAttribute('data-adsos-collision-parked');
            if (typeof wEl.setAttribute === 'function') wEl.setAttribute('data-adsos-dock', 'bottom-right');
            bottomRightOffset += oh + OVERLAY_STACK_GAP_PX;
          } else if (!boxIntersectsAnyInlineAd(blBox, inlineRects, 8)) {
            applyFixedOverlayTransform(wEl, edgeGap, blTop);
            wEl.style.opacity = '';
            if (typeof wEl.removeAttribute === 'function') wEl.removeAttribute('data-adsos-collision-parked');
            if (typeof wEl.setAttribute === 'function') wEl.setAttribute('data-adsos-dock', 'bottom-left');
            bottomLeftOffset += oh + OVERLAY_STACK_GAP_PX;
          } else {
            var alreadyRendered = item.container && typeof item.container.getAttribute === 'function' && item.container.getAttribute('data-rendered') === '1';
            if (!alreadyRendered && typeof item.onCollisionYield === 'function') {
              toYield.push(item);
            } else {
              applyFixedOverlayTransform(wEl, brLeft, brTop);
              wEl.style.opacity = '0';
              if (typeof wEl.setAttribute === 'function') wEl.setAttribute('data-adsos-collision-parked', '1');
            }
          }
        } else {
          if (wEl && wEl.style) {
            if (mobile) {
              applyMobileFixedBottomRight(wEl, bottomRightOffset, edgeGap);
            } else {
              applyFixedOverlayTransform(wEl, brLeft, brTop);
            }
            wEl.style.opacity = '';
            if (typeof wEl.removeAttribute === 'function') wEl.removeAttribute('data-adsos-collision-parked');
            if (typeof wEl.setAttribute === 'function') wEl.setAttribute('data-adsos-dock', 'bottom-right');
          }
          bottomRightOffset += oh + OVERLAY_STACK_GAP_PX;
        }
      } else if (item.format === 'sticky_bar') {
        if (wEl && wEl.style) {
          if (wEl.style.bottom !== '0px') wEl.style.bottom = '0px';
          if (wEl.style.top !== 'auto') wEl.style.top = 'auto';
        }
      }
    }
    if (toYield.length > 0) {
      for (var yi = 0; yi < toYield.length; yi++) {
        var yItem = toYield[yi];
        var fn = yItem.onCollisionYield;
        yItem.onCollisionYield = null;
        try { fn('inline_ad_collision_yield'); } catch (_) {}
      }
      list = pruneActiveFixedEdgeOverlays();
    }
    var state = {
      gapPx: OVERLAY_STACK_GAP_PX,
      topHeaderBottom: Math.ceil(headerBottom),
      bottomBarHeight: bottomBarH,
      topRightNextTop: topRightOffset,
      bottomRightNextBottom: bottomRightOffset,
      bottomLeftNextBottom: bottomLeftOffset,
      activeCount: list.length,
    };
    if (typeof window !== 'undefined') {
      window.__adsosCornerOffsets__ = state;
    }
    return state;
  }
  function registerFixedEdgeOverlay(container, wrapper, format, height, extraOpts) {
    if (!container || !isFixedEdgeOverlayFormat(format)) return null;
    var normFmt = String(format || '').toLowerCase().trim();
    var eo = extraOpts || {};
    var list = pruneActiveFixedEdgeOverlays();
    var existing = null;
    for (var i = 0; i < list.length; i++) {
      if (list[i].container === container) {
        existing = list[i];
        break;
      }
    }
    if (existing) {
      if (wrapper) existing.wrapper = wrapper;
      existing.format = normFmt;
      if (typeof height === 'number' && height > 0) existing.height = height;
      if (typeof eo.width === 'number' && eo.width > 0) existing.width = eo.width;
      if (typeof eo.onCollisionYield === 'function') existing.onCollisionYield = eo.onCollisionYield;
      if (eo.avoidInlineCollision !== undefined) existing.avoidInlineCollision = eo.avoidInlineCollision;
    } else {
      activeFixedEdgeOverlays.push({
        container: container,
        wrapper: wrapper || null,
        format: normFmt,
        height: (typeof height === 'number' && height > 0) ? height : 0,
        width: (typeof eo.width === 'number' && eo.width > 0) ? eo.width : 0,
        onCollisionYield: typeof eo.onCollisionYield === 'function' ? eo.onCollisionYield : null,
        avoidInlineCollision: eo.avoidInlineCollision !== false,
      });
    }
    ensureFixedOverlayViewportListeners();
    return recomputeFixedEdgeOverlayOffsets();
  }
  function unregisterFixedEdgeOverlay(container) {
    if (!container) return;
    var next = [];
    var removed = false;
    for (var i = 0; i < activeFixedEdgeOverlays.length; i++) {
      if (activeFixedEdgeOverlays[i].container === container) {
        removed = true;
      } else {
        next.push(activeFixedEdgeOverlays[i]);
      }
    }
    activeFixedEdgeOverlays = next;
    if (removed) recomputeFixedEdgeOverlayOffsets();
  }
  var AD_BAND_CLASS_RE = /\b(?:leaderboard(?:-inner|-band)?|ad-band|ad-wrap|ad-slot-wrap|ad-break|editorial-ad(?:-break)?|sponsor-band|banner-band)\b/i;
  function maybeCollapseSingleSlotAdAncestors(slot) {
    var cur = slot && slot.parentElement ? slot.parentElement : null;
    for (var depth = 0; cur && depth < 2; depth++) {
      var cls = (typeof cur.getAttribute === 'function' && cur.getAttribute('class')) || cur.className || '';
      var isAdBand = (typeof cls === 'string' && AD_BAND_CLASS_RE.test(cls)) ||
        (typeof cur.getAttribute === 'function' && cur.getAttribute('data-adsos-band') === '1');
      if (!isAdBand) break;
      var hasActiveContent = false;
      if (typeof cur.querySelector === 'function') {
        hasActiveContent = Boolean(cur.querySelector(
          '[data-filled="1"], iframe, img, video, article, p, h1, h2, h3, nav, header, input, button:not([data-adsos-close])'
        ));
      }
      if (hasActiveContent) break;
      if (typeof cur.setAttribute === 'function') cur.setAttribute('data-adsos-band-collapsed', '1');
      if (cur.style) {
        cur.style.minHeight = '0px';
        cur.style.height = '0px';
        cur.style.maxHeight = '0px';
        cur.style.paddingTop = '0px';
        cur.style.paddingBottom = '0px';
        cur.style.marginTop = '0px';
        cur.style.marginBottom = '0px';
        cur.style.borderWidth = '0px';
        cur.style.overflow = 'hidden';
      }
      cur = cur.parentElement;
    }
  }
  function restoreCollapsedAdAncestors(slot) {
    var cur = slot && slot.parentElement ? slot.parentElement : null;
    for (var depth = 0; cur && depth < 2; depth++) {
      if (typeof cur.getAttribute === 'function' && cur.getAttribute('data-adsos-band-collapsed') === '1') {
        if (typeof cur.removeAttribute === 'function') cur.removeAttribute('data-adsos-band-collapsed');
        if (cur.style) {
          cur.style.minHeight = '';
          cur.style.height = '';
          cur.style.maxHeight = '';
          cur.style.paddingTop = '';
          cur.style.paddingBottom = '';
          cur.style.marginTop = '';
          cur.style.marginBottom = '';
          cur.style.borderWidth = '';
          cur.style.overflow = '';
        }
      }
      cur = cur.parentElement;
    }
  }
  function collapseEmptySlot(slot, skippedReason) {
    if (!slot) return;
    if (typeof slot.setAttribute === 'function') {
      slot.setAttribute('data-filled', '0');
      slot.setAttribute('data-rendered', '0');
      if (skippedReason) {
        slot.setAttribute('data-adsos-skipped', String(skippedReason));
      }
    }
    if (typeof slot.__adsosCleanupCompliance__ === 'function') {
      try { slot.__adsosCleanupCompliance__(); } catch (_) {}
      slot.__adsosCleanupCompliance__ = null;
    }
    slot.__adsosRevealCompliance__ = null;
    if (typeof slot.innerHTML !== 'undefined') {
      slot.innerHTML = '';
    }
    if (slot.style) {
      slot.style.minHeight = '0px';
      slot.style.height = 'auto';
      slot.style.maxHeight = '0px';
      slot.style.padding = '0px';
      slot.style.border = '0px';
      slot.style.overflow = 'hidden';
      if (skippedReason === 'hidden_after_click') {
        slot.style.display = 'none';
      }
    }
    unregisterFixedEdgeOverlay(slot);
    maybeCollapseSingleSlotAdAncestors(slot);
  }
  // Polite per-zone session dismiss cooldown (UX-2): prevents visitor-dismissed overlays/sticky/push/muted slots from resurrecting.
  var dismissCooldownStore = {};
  function dismissStorageKey(zoneId) {
    return 'adsos_dismiss_' + String(zoneId || '');
  }
  function recordZoneDismissCooldown(zoneId, sec) {
    var zid = String(zoneId || '').trim();
    if (!zid) return;
    var s = (typeof sec === 'number' && Number.isFinite(sec) && sec > 0) ? Math.floor(sec) : 1800;
    var exp = Date.now() + s * 1000;
    var key = dismissStorageKey(zid);
    dismissCooldownStore[key] = exp;
    try {
      if (typeof sessionStorage !== 'undefined' && sessionStorage && typeof sessionStorage.setItem === 'function') {
        sessionStorage.setItem(key, String(exp));
      }
    } catch (_) {}
  }
  function isZoneDismissedInSession(zoneId) {
    var zid = String(zoneId || '').trim();
    if (!zid) return false;
    var now = Date.now();
    var key = dismissStorageKey(zid);
    var exp = dismissCooldownStore[key] || 0;
    if (!exp) {
      try {
        if (typeof sessionStorage !== 'undefined' && sessionStorage && typeof sessionStorage.getItem === 'function') {
          var raw = sessionStorage.getItem(key);
          if (raw) exp = parseInt(raw, 10) || 0;
        }
      } catch (_) {}
    }
    if (exp > now) return true;
    if (exp > 0) {
      delete dismissCooldownStore[key];
      try {
        if (typeof sessionStorage !== 'undefined' && sessionStorage && typeof sessionStorage.removeItem === 'function') {
          sessionStorage.removeItem(key);
        }
      } catch (_) {}
    }
    return false;
  }
  function clearDismissCooldowns() {
    dismissCooldownStore = {};
    try {
      if (typeof sessionStorage !== 'undefined' && sessionStorage && typeof sessionStorage.length === 'number') {
        var toDel = [];
        for (var i = 0; i < sessionStorage.length; i++) {
          var k = sessionStorage.key(i);
          if (k && k.indexOf('adsos_dismiss_') === 0) toDel.push(k);
        }
        for (var j = 0; j < toDel.length; j++) sessionStorage.removeItem(toDel[j]);
      }
    } catch (_) {}
  }

  // Strict public allowlist payload sanitizers (Zero Internal Leakage Boundary):
  // explicitly pick ONLY public rendering/style/control fields for publisher callbacks & L3 style sandboxes.
  function sanitizePublicStyleDescriptor(style) {
    if (!style || typeof style !== 'object') return null;
    var info = validateStylePackage(style);
    if (!info.active) return null;
    var out = {
      style_id: info.styleId,
      version: info.version,
      schema_version: STYLE_SCHEMA_VERSION,
      level: info.level,
      tokens: Object.assign({}, info.tokens),
    };
    if (info.hash) out.hash = info.hash;
    if (info.layout && typeof info.layout === 'object') {
      out.layout = {
        direction: String(info.layout.direction || 'column'),
        gap: sanitizeStyleTokenValue(info.layout.gap) || '10px',
        blocks: Array.isArray(info.layout.blocks) ? info.layout.blocks.slice(0, 12).map(function (b) { return String(b || ''); }) : [],
      };
    }
    if (info.l3Url) out.l3_url = info.l3Url;
    return out;
  }

  function sanitizePublicDecisionPayload(decision) {
    var d = decision && typeof decision === 'object' ? decision : {};
    var out = {};
    var strKeys = [
      'requestId', 'campaignId', 'creativeId', 'requestedZoneId', 'servedZoneId',
      'format', 'kind', 'presentation', 'currency', 'adomain',
      'title', 'body', 'cta', 'sponsor', 'passbackType'
    ];
    for (var i = 0; i < strKeys.length; i++) {
      var k = strKeys[i];
      if (typeof d[k] === 'string' && d[k] !== '') out[k] = d[k];
    }
    var urlKeys = ['iconUrl', 'imageUrl', 'image2xUrl', 'videoUrl'];
    for (var ui = 0; ui < urlKeys.length; ui++) {
      var uk = urlKeys[ui];
      var safeU = sanitizeSafeHref(d[uk] || '');
      if (safeU) out[uk] = safeU;
    }
    var numKeys = ['width', 'height', 'durationSec', 'skipOffsetSec', 'hideAfterClickSec'];
    for (var ni = 0; ni < numKeys.length; ni++) {
      var nk = numKeys[ni];
      if (typeof d[nk] === 'number' && Number.isFinite(d[nk]) && d[nk] > 0) out[nk] = d[nk];
    }
    if (typeof d.responsive === 'boolean') out.responsive = d.responsive;
    if (typeof d.passback === 'boolean') out.passback = d.passback;
    var promo = sanitizePromoCode(d.promoCode || d.promo_code);
    if (promo) out.promoCode = promo;
    if (d.rewardPolicy && typeof d.rewardPolicy === 'object') {
      var rp = {};
      if (typeof d.rewardPolicy.rewardItem === 'string' && d.rewardPolicy.rewardItem) rp.rewardItem = d.rewardPolicy.rewardItem;
      if (typeof d.rewardPolicy.rewardAmount === 'number' && Number.isFinite(d.rewardPolicy.rewardAmount)) rp.rewardAmount = d.rewardPolicy.rewardAmount;
      if (typeof d.rewardPolicy.verifyMode === 'string' && d.rewardPolicy.verifyMode) rp.verifyMode = d.rewardPolicy.verifyMode;
      if (Object.keys(rp).length > 0) out.rewardPolicy = rp;
    }
    if (Array.isArray(d.products) && d.products.length > 0) {
      out.products = d.products.slice(0, 12).map(function (p) {
        var item = p && typeof p === 'object' ? p : {};
        var cleanItem = {};
        if (item.sku || item.skuId || item.id) cleanItem.sku = String(item.sku || item.skuId || item.id);
        if (item.title || item.name) cleanItem.title = String(item.title || item.name);
        if (item.price) cleanItem.price = String(item.price);
        if (typeof item.priceMicros === 'number' && Number.isFinite(item.priceMicros)) cleanItem.priceMicros = item.priceMicros;
        if (typeof item.originalPriceMicros === 'number' && Number.isFinite(item.originalPriceMicros)) cleanItem.originalPriceMicros = item.originalPriceMicros;
        if (item.currency) cleanItem.currency = String(item.currency);
        if (item.discountText) cleanItem.discountText = String(item.discountText);
        if (item.cta) cleanItem.cta = String(item.cta);
        var pImg = sanitizeSafeHref(item.imageUrl || item.image_url || '');
        if (pImg) cleanItem.imageUrl = pImg;
        return cleanItem;
      });
    }
    var pubStyle = sanitizePublicStyleDescriptor(d.style);
    if (pubStyle) out.style = pubStyle;
    var pubZc = normalizeZoneControls(d.zoneControls || d.zone_controls);
    if (Object.keys(pubZc).length > 0) out.zoneControls = pubZc;
    if (d.compliance && typeof d.compliance === 'object') {
      var c = d.compliance;
      var pubComp = {};
      var cBoolKeys = ['ad_label_required', 'one_click_close_required', 'why_this_ad_required', 'ai_generated', 'feedback_enabled', 'report_enabled'];
      for (var ci = 0; ci < cBoolKeys.length; ci++) {
        if (typeof c[cBoolKeys[ci]] === 'boolean') pubComp[cBoolKeys[ci]] = c[cBoolKeys[ci]];
      }
      var cStrKeys = ['ad_label_text', 'ai_disclosure_text', 'algorithm_filing_id'];
      for (var cs = 0; cs < cStrKeys.length; cs++) {
        if (typeof c[cStrKeys[cs]] === 'string' && c[cStrKeys[cs]]) pubComp[cStrKeys[cs]] = c[cStrKeys[cs]];
      }
      var safeWhy = sanitizeSafeHref(c.why_this_ad_url || '');
      if (safeWhy) pubComp.why_this_ad_url = safeWhy;
      if (c.do_not_sell_link === true) {
        pubComp.do_not_sell_link = true;
      } else if (typeof c.do_not_sell_link === 'string') {
        var safeDns = sanitizeSafeHref(c.do_not_sell_link);
        if (safeDns) pubComp.do_not_sell_link = safeDns;
      }
      if (Object.keys(pubComp).length > 0) out.compliance = pubComp;
    }
    return out;
  }

  function buildPublicL3StyleInitMessage(decision, styleInfo, width, height, themeCtx) {
    var d = decision && typeof decision === 'object' ? decision : {};
    var si = styleInfo && typeof styleInfo === 'object' ? styleInfo : {};
    var tc = themeCtx && typeof themeCtx === 'object' ? themeCtx : {};
    var cleanTokens = {};
    if (si.tokens && typeof si.tokens === 'object') {
      Object.keys(si.tokens).forEach(function (k) {
        var nk = String(k || '').toLowerCase().trim();
        var nv = sanitizeStyleTokenValue(si.tokens[k]);
        if (nk && nv) cleanTokens[nk] = nv;
      });
    }
    return {
      schema: 'adsos.style.v1',
      type: 'adsos-style-init',
      requestId: String(d.requestId || ''),
      style: {
        style_id: String(si.styleId || ''),
        version: String(si.version || '1.0.0'),
        tokens: cleanTokens,
      },
      theme: {
        mode: String(tc.theme || (tc.darkMode ? 'dark' : 'light')),
        darkMode: Boolean(tc.darkMode),
      },
      creative: {
        title: String(d.title || ''),
        body: String(d.body || ''),
        cta: String(d.cta || 'Learn more'),
        sponsor: String(d.sponsor || ''),
        promoCode: sanitizePromoCode(d.promoCode || d.promo_code),
        iconUrl: sanitizeSafeHref(d.iconUrl || d.icon_url || ''),
        imageUrl: sanitizeSafeHref(d.imageUrl || ''),
        videoUrl: sanitizeSafeHref(d.videoUrl || ''),
        width: width > 0 ? width : 300,
        height: height > 0 ? height : 250,
      },
    };
  }

  var activeFullscreenModalSlot = null;

  function isFullscreenModalPresentation(pres) {
    var k = normalizeClientPresentation(pres);
    return k === 'interstitial' || k === 'interstitial_countdown' || k === 'rewarded' || k === 'rewarded_card' || k === 'takeover';
  }

  function releaseFullscreenModalMutex(slot) {
    if (!slot || activeFullscreenModalSlot === slot) {
      activeFullscreenModalSlot = null;
    }
  }

  function isHostInteractiveFocusOrModalActive() {
    if (typeof document === 'undefined') return false;
    try {
      var active = document.activeElement;
      if (active && active.tagName) {
        var t = String(active.tagName).toUpperCase();
        var inAdsos = Boolean(active.closest && active.closest('[data-adsos-format], [data-adsos-compliance]'));
        if (!inAdsos && (t === 'INPUT' || t === 'TEXTAREA' || t === 'SELECT' || active.isContentEditable === true)) {
          return true;
        }
      }
      if (typeof document.querySelectorAll === 'function') {
        var dialogs = document.querySelectorAll('dialog[open], [role="dialog"][aria-modal="true"]');
        for (var i = 0; i < dialogs.length; i++) {
          var d = dialogs[i];
          if (!d || (d.getAttribute && d.getAttribute('data-adsos-format'))) continue;
          if (!isElementHiddenOrClosed(d)) return true;
        }
      }
    } catch (_) {}
    return false;
  }

  function resetSlotCycleAttributes(slot) {
    if (!slot || typeof slot.removeAttribute !== 'function') return;
    var attrs = [
      'data-passback', 'data-campaign-id', 'data-filled', 'data-rendered',
      'data-adsos-render-mode', 'data-adsos-imp-gated', 'data-adsos-spc-rendered',
      'data-adsos-style-fallback', 'data-adsos-reward-state', 'data-adsos-reward-unlocked'
    ];
    for (var i = 0; i < attrs.length; i++) {
      slot.removeAttribute(attrs[i]);
    }
  }

  function nextSlotGeneration(slot) {
    if (!slot) return 0;
    if (typeof slot.__adsosCancelLifecycle__ === 'function') {
      try { slot.__adsosCancelLifecycle__(); } catch (_) {}
      slot.__adsosCancelLifecycle__ = null;
    }
    var nextGen = (Number(slot.__adsosGen__) || 0) + 1;
    slot.__adsosGen__ = nextGen;
    resetSlotCycleAttributes(slot);
    return nextGen;
  }

  function resolveSlotElement(slotId, zoneId, claimedSlots) {
    if (typeof document === 'undefined') return null;
    var claimed = Array.isArray(claimedSlots) ? claimedSlots : [];
    var isClaimed = function (el) {
      for (var i = 0; i < claimed.length; i++) {
        if (claimed[i] === el) return true;
      }
      return false;
    };
    var sid = String(slotId || '').trim();
    var zid = String(zoneId || '').trim();
    // Step 1: exact [data-adsos-slot="<slotId>"] match first (never shadowed by earlier same-zone node).
    if (sid && typeof document.querySelector === 'function') {
      var exact = document.querySelector('[data-adsos-slot="' + sid + '"]');
      if (exact && !isClaimed(exact)) {
        claimed.push(exact);
        return exact;
      }
    }
    // Step 2: unclaimed non-script [data-adsos-zone] / [data-zone] fallback.
    if (zid) {
      var list = [];
      if (typeof document.querySelectorAll === 'function') {
        try {
          var qAll = document.querySelectorAll(':not(script)[data-adsos-zone="' + zid + '"], :not(script)[data-zone="' + zid + '"]');
          for (var j = 0; j < qAll.length; j++) list.push(qAll[j]);
        } catch (_) {
          var qAlt = document.querySelectorAll('[data-adsos-zone="' + zid + '"], [data-zone="' + zid + '"]');
          for (var k = 0; k < qAlt.length; k++) list.push(qAlt[k]);
        }
      } else if (typeof document.querySelector === 'function') {
        var one = document.querySelector('[data-adsos-zone="' + zid + '"], [data-zone="' + zid + '"]');
        if (one) list.push(one);
      }
      var fallbackFirst = null;
      for (var m = 0; m < list.length; m++) {
        var cand = list[m];
        if (!cand || (cand.tagName && String(cand.tagName).toUpperCase() === 'SCRIPT')) continue;
        if (!fallbackFirst && !isClaimed(cand)) fallbackFirst = cand;
        var hasOtherSlotAttr = Boolean(sid && cand.getAttribute && cand.getAttribute('data-adsos-slot') && cand.getAttribute('data-adsos-slot') !== sid);
        var candState = cand.getAttribute ? String(cand.getAttribute('data-adsos-mount-state') || '').toLowerCase() : '';
        var candMounted = cand.getAttribute ? cand.getAttribute('data-adsos-mounted') === '1' : false;
        var alreadyOccupied = candState === 'loading' || candState === 'mounted' || (candMounted && candState !== 'retryable_error');
        if (!hasOtherSlotAttr && !isClaimed(cand) && !alreadyOccupied) {
          claimed.push(cand);
          return cand;
        }
      }
      if (fallbackFirst) {
        claimed.push(fallbackFirst);
        return fallbackFirst;
      }
    }
    return null;
  }

  function chunkSpcSlotsAtomic(slots, maxBatchSize) {
    var limit = typeof maxBatchSize === 'number' && maxBatchSize > 0 ? Math.min(20, Math.floor(maxBatchSize)) : 20;
    var list = Array.isArray(slots) ? slots : [];
    if (list.length === 0) return [];
    // Keep companionGroup slots atomic so a companion group is NEVER split across batches.
    var units = [];
    var groupIndex = {};
    for (var i = 0; i < list.length; i++) {
      var s = list[i];
      var el = s && s.slot;
      var cg = String(
        (s && (s.companionGroup || s.companion_group)) ||
        (el && typeof el.getAttribute === 'function' && (el.getAttribute('data-adsos-companion-group') || el.getAttribute('data-companion-group'))) ||
        ''
      ).trim();
      if (cg) {
        if (groupIndex[cg] === undefined) {
          groupIndex[cg] = units.length;
          units.push([s]);
        } else {
          units[groupIndex[cg]].push(s);
        }
      } else {
        units.push([s]);
      }
    }
    var batches = [];
    var cur = [];
    for (var u = 0; u < units.length; u++) {
      var unit = units[u];
      if (cur.length > 0 && cur.length + unit.length > limit) {
        batches.push(cur);
        cur = [];
      }
      if (unit.length > limit) {
        // Oversized single companion group still cannot exceed API 20-slot limit; flush as its own unit(s).
        for (var k = 0; k < unit.length; k += limit) {
          batches.push(unit.slice(k, k + limit));
        }
      } else {
        cur = cur.concat(unit);
      }
    }
    if (cur.length > 0) batches.push(cur);
    return batches;
  }

  function resetPageState() {
    mountedAdSlots = [];
    activeFixedEdgeOverlays = [];
    activeFullscreenModalSlot = null;
    if (typeof window !== 'undefined') {
      window.__adsosCornerOffsets__ = {
        gapPx: OVERLAY_STACK_GAP_PX,
        bottomBarHeight: 0,
        topRightNextTop: OVERLAY_STACK_GAP_PX,
        bottomRightNextBottom: OVERLAY_STACK_GAP_PX,
        activeCount: 0,
      };
    }
    clearHideAfterClick();
    clearDismissCooldowns();
    if (typeof clickOutboxRetryTimers === 'object' && clickOutboxRetryTimers) {
      Object.keys(clickOutboxRetryTimers).forEach(function (k) {
        clearTimeout(clickOutboxRetryTimers[k]);
        delete clickOutboxRetryTimers[k];
      });
    }
    if (typeof clickOutboxInFlight === 'object' && clickOutboxInFlight) {
      clickOutboxInFlight = {};
    }
    if (Array.isArray(memClickOutbox)) {
      memClickOutbox = [];
    }
  }

  function buildProductClickHref(baseClickHref, prod) {
    var p = prod && typeof prod === 'object' ? prod : {};
    var sku = String(p.sku || p.sku_id || p.skuId || p.id || '').trim();
    var prodLanding = sanitizeSafeHref(p.landingUrl || p.landing_url || p.url || '');
    var base = sanitizeSafeHref(baseClickHref || '');
    if (!base) return prodLanding;
    try {
      var u = new URL(base, (typeof location !== 'undefined' && location.href) ? location.href : 'https://adsos.invalid');
      if (!u.searchParams.has('redirect')) u.searchParams.set('redirect', '1');
      if (sku) {
        u.searchParams.set('sku', sku);
        u.searchParams.set('sku_id', sku);
      }
      if (prodLanding && /^https?:\/\//i.test(prodLanding)) {
        u.searchParams.set('to', prodLanding);
      }
      return /^https?:\/\//i.test(base) ? u.toString() : (u.pathname + u.search + u.hash);
    } catch (_) {
      var sep = base.indexOf('?') === -1 ? '?' : '&';
      var qs = [];
      if (base.indexOf('redirect=') === -1) qs.push('redirect=1');
      if (sku) qs.push('sku=' + encodeURIComponent(sku) + '&sku_id=' + encodeURIComponent(sku));
      if (prodLanding) qs.push('to=' + encodeURIComponent(prodLanding));
      return qs.length ? (base + sep + qs.join('&')) : base;
    }
  }

  function buildImageSrcsetAttr(src1x, decision) {
    var d = decision || {};
    var explicit = String(d.srcset || '').trim();
    if (explicit && !/[\u0000-\u001F\u007F<>"]/.test(explicit)) {
      return ' srcset="' + escapeAttr(explicit) + '"';
    }
    var src2x = sanitizeSafeHref(d.image2xUrl || d.image_2x_url || d.image2x || '');
    if (src1x && src2x) {
      return ' srcset="' + escapeAttr(src1x) + ' 1x, ' + escapeAttr(src2x) + ' 2x"';
    }
    return '';
  }

  function formatMoneyPrice(val, micros, currency) {
    if (val) return String(val);
    if (typeof micros === 'number' && micros > 0) {
      var sym = String(currency || 'USD').toUpperCase() === 'CNY' ? '¥' : (String(currency || 'USD').toUpperCase() === 'EUR' ? '€' : '$');
      return sym + (micros / 1e6).toFixed(2);
    }
    return '';
  }

  function prefersReducedMotion() {
    try {
      return typeof window !== 'undefined' &&
        typeof window.matchMedia === 'function' &&
        Boolean(window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    } catch (_) {
      return false;
    }
  }

  function isDpaProductAvailable(prod) {
    if (!prod || typeof prod !== 'object') return false;
    if (prod.inStock === false || prod.in_stock === false || prod.available === false) return false;
    if (typeof prod.stock === 'number' && prod.stock <= 0) return false;
    if (typeof prod.inventory === 'number' && prod.inventory <= 0) return false;
    var av = String(prod.availability || prod.stockStatus || prod.stock_status || prod.status || '').toLowerCase().trim();
    if (av === 'out_of_stock' || av === 'out of stock' || av === 'sold_out' || av === 'sold out' || av === 'unavailable' || av === 'discontinued') {
      return false;
    }
    return true;
  }

  function buildDpaCarouselHtml(decision, baseClickHref, themeOpts) {
    var d = decision || {};
    var to = themeOpts || {};
    var dark = Boolean(to.darkMode);
    var tokens = to.tokens || {};
    var themeAttr = to.theme || (dark ? 'dark' : 'light');
    var wrapBg = tokens.bg_color || (dark ? '#0f172a' : '#f8fafc');
    var cardBg = tokens.card_bg || (dark ? '#1e293b' : '#ffffff');
    var borderCol = tokens.border_color || (dark ? 'rgba(148,163,184,0.22)' : '#e2e8f0');
    var textCol = tokens.text_color || (dark ? '#f8fafc' : '#0f172a');
    var mutedCol = tokens.muted_color || (dark ? '#94a3b8' : '#64748b');
    var rawPriceCol = tokens.accent_color || (dark ? '#34d399' : '#047857');
    var priceRatio = wcagContrastRatio(rawPriceCol, cardBg);
    var priceCol = (priceRatio !== null && priceRatio >= 4.5) ? rawPriceCol : (dark ? '#6ee7b7' : '#047857');
    var ctaBg = tokens.cta_bg || tokens.accent_color || (dark ? '#38bdf8' : '#0f172a');
    var ctaTxt = tokens.cta_text || computeContrastTextColor(ctaBg, dark ? '#0f172a' : '#ffffff');
    var badgeBg = tokens.badge_bg || '#dc2626';
    var badgeTxt = tokens.badge_text || computeContrastTextColor(badgeBg, '#ffffff');
    var radius = tokens.border_radius || '12px';
    var font = tokens.font_family || 'system-ui,-apple-system,sans-serif';
    var rawProducts = Array.isArray(d.products) ? d.products.slice(0, 12) : [];
    var products = [];
    for (var fi = 0; fi < rawProducts.length; fi++) {
      if (isDpaProductAvailable(rawProducts[fi])) products.push(rawProducts[fi]);
    }
    if (products.length === 0) {
      return '';
    }
    var cards = [];
    var dots = [];
    for (var pi = 0; pi < products.length; pi++) {
      var prod = products[pi] || {};
      var sku = String(prod.skuId || prod.sku || prod.sku_id || prod.id || ('sku_' + (pi + 1)));
      var pImg = sanitizeSafeHref(prod.imageUrl || prod.image_url || '');
      var pImg2x = sanitizeSafeHref(prod.image2xUrl || prod.image_2x_url || '');
      var pSrcset = pImg && pImg2x ? (' srcset="' + escapeAttr(pImg) + ' 1x, ' + escapeAttr(pImg2x) + ' 2x"') : '';
      var pTitle = escapeAttr(prod.title || prod.name || 'Featured Product');
      var cur = prod.currency || d.currency || 'USD';
      var pPrice = escapeAttr(formatMoneyPrice(prod.price, prod.priceMicros !== undefined ? prod.priceMicros : prod.price_micros, cur));
      var origMicros = prod.originalPriceMicros !== undefined ? prod.originalPriceMicros : prod.original_price_micros;
      var curMicros = prod.priceMicros !== undefined ? prod.priceMicros : prod.price_micros;
      var pMsrp = escapeAttr(formatMoneyPrice(prod.originalPrice || prod.original_price || prod.msrp, origMicros, cur));
      var discBadge = String(prod.discountText || prod.discount_text || prod.badge || '').trim();
      if (!discBadge && typeof prod.discountPct === 'number' && prod.discountPct > 0) {
        discBadge = '-' + Math.round(prod.discountPct) + '%';
      } else if (!discBadge && typeof prod.discount_pct === 'number' && prod.discount_pct > 0) {
        discBadge = '-' + Math.round(prod.discount_pct) + '%';
      } else if (!discBadge && typeof origMicros === 'number' && typeof curMicros === 'number' && origMicros > curMicros && curMicros > 0) {
        discBadge = '-' + Math.max(1, Math.round(((origMicros - curMicros) / origMicros) * 100)) + '%';
      }
      var pHref = buildProductClickHref(baseClickHref, prod);
      var badgeHtml = discBadge
        ? '<span data-adsos-dpa-discount="1" style="display:inline-flex;align-items:center;padding:2px 6px;border-radius:999px;background:' + escapeAttr(badgeBg) + ';color:' + escapeAttr(badgeTxt) + ';font-size:10px;font-weight:700;letter-spacing:0.02em;line-height:1.2">' + escapeAttr(discBadge) + '</span>'
        : '';
      var pImgHtml = pImg
        ? '<div style="position:relative;width:100%;aspect-ratio:3/2;border-radius:8px;overflow:hidden;background:' + (dark ? '#0f172a' : '#f1f5f9') + '"><img src="' + escapeAttr(pImg) + '"' + pSrcset + ' alt="' + pTitle + '" style="width:100%;height:100%;object-fit:contain;display:block;border:0"/></div>'
        : '';
      var ctaText = escapeAttr(prod.cta || d.cta || tokens.cta_label || 'Shop now');
      var pCta = pHref
        ? '<a data-adsos-dpa-cta="1" data-sku="' + escapeAttr(sku) + '" href="' + escapeAttr(pHref) + '" target="_blank" rel="noopener noreferrer" style="margin-top:auto;display:inline-flex;align-items:center;justify-content:center;padding:7px 12px;border-radius:999px;background:' + escapeAttr(ctaBg) + ';color:' + escapeAttr(ctaTxt) + ';font-size:11px;font-weight:700;text-decoration:none;text-align:center">' + ctaText + ' →</a>'
        : '<span data-adsos-dpa-cta="1" style="margin-top:auto;display:inline-flex;align-items:center;justify-content:center;padding:7px 12px;border-radius:999px;background:' + escapeAttr(ctaBg) + ';color:' + escapeAttr(ctaTxt) + ';font-size:11px;font-weight:700">' + ctaText + '</span>';
      cards.push(
        '<div data-adsos-dpa-card="1" data-sku="' + escapeAttr(sku) + '" class="adsos-dpa-slide" style="flex:0 0 210px;scroll-snap-align:start;border:1px solid ' + escapeAttr(borderCol) + ';border-radius:' + escapeAttr(radius) + ';padding:10px;background:' + escapeAttr(cardBg) + ';display:flex;flex-direction:column;gap:8px;box-sizing:border-box;box-shadow:0 2px 10px rgba(15,23,42,0.06);transition:transform 0.16s ease,box-shadow 0.16s ease">' +
        pImgHtml +
        '<div style="font-size:13px;font-weight:700;color:' + escapeAttr(textCol) + ';line-height:1.3;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden">' + pTitle + '</div>' +
        '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">' +
          (pPrice ? '<span style="font-size:14px;font-weight:800;color:' + escapeAttr(priceCol) + '">' + pPrice + '</span>' : '') +
          (pMsrp ? '<span style="font-size:11px;color:' + escapeAttr(mutedCol) + ';text-decoration:line-through">' + pMsrp + '</span>' : '') +
          badgeHtml +
        '</div>' +
        pCta +
        '</div>'
      );
      dots.push(
        '<button type="button" data-adsos-dpa-dot="' + pi + '" aria-label="Slide ' + (pi + 1) + '" style="width:' + (pi === 0 ? '16px' : '6px') + ';height:6px;border-radius:999px;border:0;padding:0;cursor:pointer;background:' + (pi === 0 ? escapeAttr(ctaBg) : escapeAttr(mutedCol)) + ';opacity:' + (pi === 0 ? '1' : '0.45') + ';transition:all 0.2s ease"></button>'
      );
    }
    var navBtns = products.length > 1
      ? '<button type="button" data-adsos-dpa-prev="1" aria-label="Previous products" style="position:absolute;left:4px;top:50%;transform:translateY(-50%);z-index:8;width:36px;height:36px;border-radius:999px;border:1px solid rgba(255,255,255,0.22);background:rgba(15,23,42,0.78);backdrop-filter:blur(6px);color:#fff;font-size:18px;line-height:1;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;box-shadow:0 4px 12px rgba(0,0,0,0.24)">‹</button>' +
        '<button type="button" data-adsos-dpa-next="1" aria-label="Next products" style="position:absolute;right:4px;top:50%;transform:translateY(-50%);z-index:8;width:36px;height:36px;border-radius:999px;border:1px solid rgba(255,255,255,0.22);background:rgba(15,23,42,0.78);backdrop-filter:blur(6px);color:#fff;font-size:18px;line-height:1;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;box-shadow:0 4px 12px rgba(0,0,0,0.24)">›</button>'
      : '';
    var dotsBar = products.length > 1
      ? '<div data-adsos-dpa-dots="1" style="display:flex;align-items:center;justify-content:center;gap:5px;margin-top:8px">' + dots.join('') + '</div>'
      : '';
    var dpaIcon = sanitizeSafeHref(d.iconUrl || d.icon_url || '');
    var dpaSponsor = escapeAttr(d.sponsor || d.brandName || '');
    var dpaPromoHtml = buildPromoBadgeHtml(d.promoCode || d.promo_code, to);
    var dpaHeader = (dpaSponsor || dpaIcon || dpaPromoHtml)
      ? '<div data-adsos-dpa-header="1" style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:8px;padding-right:52px">' +
          '<div style="display:inline-flex;align-items:center;gap:6px;font-size:11px;font-weight:700;color:' + escapeAttr(mutedCol) + '">' +
            (dpaIcon ? '<img data-adsos-icon="1" src="' + escapeAttr(dpaIcon) + '" alt="" width="18" height="18" style="width:18px;height:18px;border-radius:999px;object-fit:cover;display:block"/>' : '') +
            '<span>' + (dpaSponsor ? ('Sponsored · ' + dpaSponsor) : 'Featured Catalog') + '</span>' +
          '</div>' +
          dpaPromoHtml +
        '</div>'
      : '';
    return (
      '<style>.adsos-dpa-track::-webkit-scrollbar{display:none}.adsos-dpa-slide:hover{transform:translateY(-2px);box-shadow:0 6px 18px rgba(15,23,42,0.12)}@media(prefers-reduced-motion:reduce){.adsos-dpa-track{scroll-behavior:auto!important}.adsos-dpa-slide,.adsos-dpa-slide:hover{transition:none!important;transform:none!important}}</style>' +
      '<div data-adsos-dpa="1" data-adsos-dpa-carousel="1" data-adsos-theme="' + escapeAttr(themeAttr) + '" style="position:relative;width:100%;padding:12px 38px 10px;box-sizing:border-box;background:' + escapeAttr(wrapBg) + ';border-radius:' + escapeAttr(radius) + ';font-family:' + escapeAttr(font) + '">' +
      dpaHeader +
      navBtns +
      '<div data-adsos-dpa-track="1" class="adsos-dpa-track" style="display:flex;flex-wrap:nowrap;gap:12px;overflow-x:auto;scroll-snap-type:x mandatory;scroll-behavior:smooth;scrollbar-width:none;padding:2px 2px 4px">' +
      cards.join('') +
      '</div>' +
      dotsBar +
      '</div>'
    );
  }

  function buildNativeEditorialHtml(decision, navHref, themeOpts) {
    var d = decision || {};
    var to = themeOpts || {};
    var dark = Boolean(to.darkMode);
    var tokens = to.tokens || {};
    var themeAttr = to.theme || (dark ? 'dark' : 'light');
    var bgCol = tokens.bg_color || (dark ? '#0f172a' : '#ffffff');
    var borderCol = tokens.border_color || (dark ? '#1e293b' : '#e2e8f0');
    var textCol = tokens.text_color || (dark ? '#f8fafc' : '#0f172a');
    var mutedCol = tokens.muted_color || (dark ? '#94a3b8' : '#475569');
    var ctaBg = tokens.cta_bg || tokens.accent_color || (dark ? '#38bdf8' : '#2563eb');
    var ctaTxt = tokens.cta_text || computeContrastTextColor(ctaBg, dark ? '#0f172a' : '#ffffff');
    var radius = tokens.border_radius || '12px';
    var pad = tokens.padding || '32px 14px 14px';
    var font = tokens.font_family || 'system-ui,-apple-system,sans-serif';

    // Multi-item recommendation grid (Taboola / Outbrain 2-3 column grid)
    if (Array.isArray(d.items) && d.items.length > 1) {
      var gridCards = [];
      for (var ii = 0; ii < Math.min(d.items.length, 6); ii++) {
        var it = d.items[ii] || {};
        var iImg = sanitizeSafeHref(it.imageUrl || it.image_url || '');
        var iHref = buildProductClickHref(navHref, it);
        var iSp = escapeAttr(it.sponsor || d.sponsor || '');
        var iTitle = escapeAttr(it.title || 'Recommended');
        var iBody = escapeAttr(it.body || '');
        var iCta = escapeAttr(it.cta || d.cta || tokens.cta_label || 'Learn more');
        var cardInner =
          (iImg ? '<div style="width:100%;aspect-ratio:16/9;border-radius:8px;overflow:hidden;margin-bottom:8px;background:' + (dark ? '#0f172a' : '#f1f5f9') + '"><img src="' + escapeAttr(iImg) + '" alt="' + iTitle + '" style="width:100%;height:100%;object-fit:contain;display:block;border:0"/></div>' : '') +
          '<div style="font-size:11px;font-weight:600;color:' + escapeAttr(mutedCol) + ';margin-bottom:4px">Sponsored' + (iSp ? ' · ' + iSp : '') + '</div>' +
          '<div style="font-size:14px;font-weight:700;color:' + escapeAttr(textCol) + ';line-height:1.35;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden">' + iTitle + '</div>' +
          (iBody ? '<div style="font-size:12px;color:' + escapeAttr(mutedCol) + ';line-height:1.45;margin-top:4px;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden">' + iBody + '</div>' : '') +
          '<div style="margin-top:10px"><span data-adsos-native-cta="1" style="display:inline-flex;align-items:center;padding:6px 12px;border-radius:999px;background:' + escapeAttr(ctaBg) + ';color:' + escapeAttr(ctaTxt) + ';font-size:11px;font-weight:700">' + iCta + ' →</span></div>';
        gridCards.push(
          '<div data-adsos-native-item="1" style="border:1px solid ' + escapeAttr(borderCol) + ';border-radius:' + escapeAttr(radius) + ';padding:12px;background:' + escapeAttr(bgCol) + ';box-sizing:border-box;display:flex;flex-direction:column">' +
          (iHref ? '<a href="' + escapeAttr(iHref) + '" target="_blank" rel="noopener noreferrer" style="display:flex;flex-direction:column;height:100%;color:inherit;text-decoration:none">' + cardInner + '</a>' : cardInner) +
          '</div>'
        );
      }
      return '<div data-adsos-native="1" data-adsos-native-grid="1" data-adsos-theme="' + escapeAttr(themeAttr) + '" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:12px;width:100%;box-sizing:border-box;font-family:' + escapeAttr(font) + '">' + gridCards.join('') + '</div>';
    }

    var natImg = sanitizeSafeHref(d.imageUrl || '');
    var natSrcset = buildImageSrcsetAttr(natImg, d);
    var iconSrc = sanitizeSafeHref(d.iconUrl || d.icon_url || '');
    var sponsorText = escapeAttr(d.sponsor || d.brandName || '');
    var ctaText = escapeAttr(d.cta || tokens.cta_label || 'Learn more');
    var promoHtml = buildPromoBadgeHtml(d.promoCode || d.promo_code, to);
    var iconHtml = iconSrc
      ? '<img data-adsos-native-icon="1" data-adsos-icon="1" src="' + escapeAttr(iconSrc) + '" alt="" width="20" height="20" style="width:20px;height:20px;border-radius:999px;object-fit:cover;display:block;flex:0 0 20px"/>'
      : '<span style="width:18px;height:18px;border-radius:999px;background:' + escapeAttr(ctaBg) + ';color:' + escapeAttr(ctaTxt) + ';display:inline-flex;align-items:center;justify-content:center;font-size:10px;font-weight:800;flex:0 0 18px">' + escapeAttr((d.sponsor || d.title || 'A').charAt(0).toUpperCase()) + '</span>';
    var slotWidth = (typeof to.containerWidth === 'number' && to.containerWidth > 0) ? to.containerWidth : (d.width || 0);
    var slotHeight = (typeof d.height === 'number' && d.height > 0) ? d.height : 0;
    var useRowLayout = slotWidth >= 480;
    var isCompactNative = !useRowLayout && slotWidth > 0 && slotWidth <= 320 && slotHeight > 0 && slotHeight <= 260;
    var mediaCss = useRowLayout
      ? ('flex:0 0 42%;width:42%;max-width:300px;aspect-ratio:16/9;border-radius:10px;overflow:hidden;background:' + (dark ? '#0b2239' : '#f1f5f9'))
      : isCompactNative
        ? ('width:100%;max-height:100px;height:100px;border-radius:8px;overflow:hidden;background:' + (dark ? '#0b2239' : '#f1f5f9') + ';flex:0 0 auto')
        : ('width:100%;aspect-ratio:16/9;border-radius:10px;overflow:hidden;background:' + (dark ? '#0b2239' : '#f1f5f9') + ';flex:0 0 auto');
    var natMediaImgCss = isCompactNative
      ? 'width:100%;height:100%;max-height:100px;object-fit:contain;display:block;border:0'
      : 'width:100%;height:100%;object-fit:contain;display:block;border:0';
    var natMediaHtml = natImg
      ? '<div class="adsos-nat-media" style="' + mediaCss + '"><img src="' + escapeAttr(natImg) + '"' + natSrcset + ' alt="' + escapeAttr(d.title || '') + '" style="' + natMediaImgCss + '"/></div>'
      : '';
    // Keep all theme & layout CSS inline on the card elements so live inline (!useSandbox) DOMParser
    // rendering preserves 100% of theme tokens and never leaks/collides across multiple slots on one page.
    var effectivePad = isCompactNative ? '26px 12px 10px' : pad;
    var cardLayoutCss = useRowLayout
      ? 'display:flex;flex-direction:row;align-items:center;gap:16px;'
      : isCompactNative
        ? ('display:flex;flex-direction:column;gap:6px;height:' + slotHeight + 'px;max-height:' + slotHeight + 'px;')
        : 'display:flex;flex-direction:column;gap:12px;';
    var cardInlineCss =
      cardLayoutCss +
      'width:100%;max-width:100%;border:1px solid ' + escapeAttr(borderCol) +
      ';border-radius:' + escapeAttr(radius) +
      ';padding:' + escapeAttr(effectivePad) +
      ';background:' + escapeAttr(bgCol) +
      ';color:' + escapeAttr(textCol) +
      ';font-family:' + escapeAttr(font) +
      ';box-sizing:border-box;box-shadow:0 2px 12px rgba(15,23,42,0.06);overflow:hidden';
    var titleFontCss = isCompactNative
      ? 'font-size:13px;font-weight:700;color:' + escapeAttr(textCol) + ';line-height:1.25;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden'
      : 'font-size:16px;font-weight:700;color:' + escapeAttr(textCol) + ';line-height:1.3;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden';
    var bodyFontCss = isCompactNative
      ? 'font-size:11px;color:' + escapeAttr(mutedCol) + ';line-height:1.3;display:-webkit-box;-webkit-line-clamp:1;-webkit-box-orient:vertical;overflow:hidden'
      : 'font-size:13px;color:' + escapeAttr(mutedCol) + ';line-height:1.45;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden';
    var ctaRowCss = isCompactNative
      ? 'margin-top:auto;display:flex;align-items:center;gap:6px;flex-wrap:wrap'
      : 'margin-top:6px;display:flex;align-items:center;gap:8px;flex-wrap:wrap';
    var ctaBtnCss = isCompactNative
      ? 'display:inline-flex;align-items:center;gap:4px;padding:5px 12px;border-radius:999px;background:' + escapeAttr(ctaBg) + ';color:' + escapeAttr(ctaTxt) + ';font-size:11px;font-weight:700;letter-spacing:0.01em'
      : 'display:inline-flex;align-items:center;gap:4px;padding:7px 14px;border-radius:999px;background:' + escapeAttr(ctaBg) + ';color:' + escapeAttr(ctaTxt) + ';font-size:12px;font-weight:700;letter-spacing:0.01em';
    var nativeInner =
      '<div data-adsos-native="1" data-adsos-theme="' + escapeAttr(themeAttr) + '" class="adsos-nat-card" style="' + cardInlineCss + '">' +
      natMediaHtml +
      '<div class="adsos-nat-copy" style="display:flex;flex-direction:column;justify-content:center;gap:' + (isCompactNative ? '4px' : '6px') + ';min-width:0;flex:1 1 auto;overflow:hidden">' +
      '<div data-adsos-native-sponsor="1" style="display:inline-flex;align-items:center;gap:6px;font-size:11px;font-weight:600;color:' + escapeAttr(mutedCol) + ';letter-spacing:0.01em">' + iconHtml + '<span>Sponsored' + (sponsorText ? ' · ' + sponsorText : '') + '</span></div>' +
      '<div style="' + titleFontCss + '">' + escapeAttr(d.title || '') + '</div>' +
      (d.body ? '<div style="' + bodyFontCss + '">' + escapeAttr(d.body) + '</div>' : '') +
      '<div style="' + ctaRowCss + '"><span data-adsos-native-cta="1" style="' + ctaBtnCss + '">' + ctaText + ' →</span>' + promoHtml + '</div>' +
      '</div>' +
      '</div>';
    return navHref
      ? '<a href="' + escapeAttr(navHref) + '" target="_blank" rel="noopener noreferrer" style="display:block;color:inherit;text-decoration:none">' + nativeInner + '</a>'
      : nativeInner;
  }

  function isSynthesizedNativeCardHtml(decision) {
    if (!decision || typeof decision.html !== 'string') return false;
    if (decision.structuredTemplate === true) return true;
    var kind = String(decision.kind || '').toLowerCase();
    if (kind !== 'native_assets') return false;
    var trimmed = decision.html.trim();
    if (!trimmed) return true;
    // Detect auto-synthesized native card scaffolds (<div class="adsos-native"...> with no scripts/iframes/embeds)
    // so structured adaptive templates (light/dark frosted glass push toast & editorial native) render cleanly.
    if (/^<div\s+class="adsos-native"/i.test(trimmed) && !/<(?:script|iframe|object|embed|style|svg)\b/i.test(trimmed)) {
      return true;
    }
    return false;
  }

  function estimateCtaTextWeight(raw) {
    var s = String(raw || '').trim();
    var weight = 0;
    for (var i = 0; i < s.length; i++) {
      var code = s.charCodeAt(i);
      // CJK Unified Ideographs / Fullwidth / Kana / Hangul count as 2 units each.
      weight += (code >= 0x2e80 && code <= 0x9fff) || (code >= 0xac00 && code <= 0xd7af) || (code >= 0xff00 && code <= 0xffef) ? 2 : 1;
    }
    return weight;
  }

  function isTallStaticOverlayImageOnMobile(key, decision) {
    if (!isMobileViewport() || !decision) return false;
    if (key !== 'layer' && key !== 'slider' && key !== 'floating' && key !== 'sticky_bar') return false;
    var kind = String(decision.kind || '').toLowerCase();
    var h = Number(decision.height || 0);
    if (h <= 100 || decision.responsive === true) return false;
    if (kind && kind !== 'image') return false;
    if (!decision.imageUrl && decision.html) return false;
    return true;
  }

  function buildFormatTemplate(presentation, decision, innerHtml, themeOpts) {
    var key = normalizeClientPresentation(presentation || (decision && decision.presentation) || '');
    var tpl = FORMAT_TEMPLATES[key];
    if (!tpl) return null;
    var defaultW = key === 'sticky_bar' ? 320 : (key === 'in_page_push' ? 368 : 300);
    var defaultH = key === 'sticky_bar' ? 50 : (key === 'in_page_push' ? 108 : 250);
    var w = decision && decision.width > 0 ? decision.width : defaultW;
    var h = decision && decision.height > 0 ? decision.height : defaultH;
    var aspect = w > 0 && h > 0 ? w + '/' + h : tpl.defaultAspect;
    var hasRawHtml = Boolean(innerHtml) || (Boolean(decision && decision.html) && !isSynthesizedNativeCardHtml(decision));
    var body = String(innerHtml || (decision && decision.html) || '');
    var isDarkSurface = Boolean(themeOpts && themeOpts.darkMode);
    var isNativeKey = (key === 'native_widget' || key === 'native_feed' || key === 'native_content');
    var isDpaKey = (key === 'dpa' || key === 'carousel');
    var hasNativeFields = Boolean(decision && (decision.title || decision.body || decision.sponsor || decision.promoCode || decision.promo_code || (Array.isArray(decision.items) && decision.items.length > 0)));
    var pushTwoZone = false;
    var mobileOverlayReflowed = false;
    var mobileOverlayTallExcluded = false;
    if (isTallStaticOverlayImageOnMobile(key, decision)) {
      var hasReflowCopy = Boolean(decision && decision.title && decision.cta);
      if (hasReflowCopy) {
        mobileOverlayReflowed = true;
        var rfClick = sanitizeSafeHref(decision.clickRedirectUrl || decision.click_redirect_url || (decision.trackers && decision.trackers.click) || '');
        if (rfClick && rfClick.indexOf('redirect=1') === -1) rfClick += (rfClick.indexOf('?') === -1 ? '?redirect=1' : '&redirect=1');
        var rfTokens = (themeOpts && themeOpts.tokens) || {};
        var rfBg = isDarkSurface ? '#0f172a' : '#ffffff';
        var rfTxt = isDarkSurface ? '#f8fafc' : '#0f172a';
        var rfCtaBg = rfTokens.cta_bg || rfTokens.accent_color || (isDarkSurface ? '#38bdf8' : '#2563eb');
        var rfCtaTxt = rfTokens.cta_text || computeContrastTextColor(rfCtaBg, isDarkSurface ? '#0f172a' : '#ffffff');
        var rfImg = sanitizeSafeHref(decision.iconUrl || decision.icon_url || decision.imageUrl || '');
        var rfThumb = rfImg ? '<img src="' + escapeAttr(rfImg) + '" alt="" width="64" height="64" style="flex:0 0 64px;width:64px;height:64px;object-fit:contain;background:rgba(15,23,42,0.08);border-radius:8px;display:block"/>' : '';
        var rfCta = rfClick
          ? '<a data-adsos-overlay-cta="1" href="' + escapeAttr(rfClick) + '" target="_blank" rel="noopener noreferrer" style="flex:0 0 auto;max-width:38%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;padding:6px 10px;border-radius:999px;background:' + escapeAttr(rfCtaBg) + ';color:' + escapeAttr(rfCtaTxt) + ';font-size:11px;font-weight:700;text-decoration:none">' + escapeAttr(decision.cta) + '</a>'
          : '<span data-adsos-overlay-cta="1" style="flex:0 0 auto;max-width:38%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;padding:6px 10px;border-radius:999px;background:' + escapeAttr(rfCtaBg) + ';color:' + escapeAttr(rfCtaTxt) + ';font-size:11px;font-weight:700">' + escapeAttr(decision.cta) + '</span>';
        body = '<div data-adsos-mobile-overlay-reflow="1" style="display:flex;align-items:center;gap:10px;width:100%;height:100%;padding:22px 10px 8px;box-sizing:border-box;background:' + rfBg + ';color:' + rfTxt + ';font-family:system-ui,-apple-system,sans-serif;overflow:hidden">' +
          rfThumb +
          '<div style="flex:1 1 auto;min-width:0;overflow:hidden"><div style="font-size:12px;font-weight:700;line-height:1.25;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">' + escapeAttr(decision.title) + '</div>' +
          (decision.body ? '<div style="font-size:11px;opacity:.82;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin-top:2px">' + escapeAttr(decision.body) + '</div>' : '') +
          '</div>' + rfCta + '</div>';
      } else {
        mobileOverlayTallExcluded = true;
      }
    }
    if ((isNativeKey || isDpaKey) && !hasRawHtml && decision) {
      var nativeClick = decision.clickRedirectUrl || decision.click_redirect_url || (decision.trackers && decision.trackers.click) || '';
      var navHref = sanitizeSafeHref(nativeClick);
      if (navHref && navHref.indexOf('redirect=1') === -1) {
        navHref += (navHref.indexOf('?') === -1 ? '?redirect=1' : '&redirect=1');
      }
      if (Array.isArray(decision.products) && decision.products.length > 0) {
        var dpaHtml = buildDpaCarouselHtml(decision, nativeClick, themeOpts);
        if (dpaHtml) {
          body = dpaHtml;
        } else if (hasNativeFields || decision.imageUrl) {
          body = buildNativeEditorialHtml(decision, navHref, themeOpts);
        } else {
          body = '<div data-adsos-dpa-empty="1" style="display:none"></div>';
        }
      } else if (isNativeKey && (hasNativeFields || !body)) {
        body = buildNativeEditorialHtml(decision, navHref, themeOpts);
      } else if (isDpaKey && !body) {
        if (hasNativeFields || decision.imageUrl) {
          body = buildNativeEditorialHtml(decision, navHref, themeOpts);
        } else {
          body = '<div data-adsos-dpa-empty="1" style="display:none"></div>';
        }
      }
    } else if (key === 'in_page_push' && !hasRawHtml && decision && (decision.title || decision.body) && (String(decision.kind || '').toLowerCase() !== 'image' || Boolean(decision.body))) {
      var pushClick = decision.clickRedirectUrl || decision.click_redirect_url || (decision.trackers && decision.trackers.click) || '';
      var pushHref = sanitizeSafeHref(pushClick);
      if (pushHref && pushHref.indexOf('redirect=1') === -1) {
        pushHref += (pushHref.indexOf('?') === -1 ? '?redirect=1' : '&redirect=1');
      }
      var pushTokens = (themeOpts && themeOpts.tokens) || {};
      var pushDark = isDarkSurface;
      var pushCardBg = pushDark
        ? 'linear-gradient(135deg,rgba(15,23,42,0.96),rgba(30,41,59,0.94))'
        : 'linear-gradient(135deg,rgba(255,255,255,0.98),rgba(248,250,252,0.96))';
      var pushTitleCol = pushDark ? '#f8fafc' : '#0f172a';
      var pushBodyCol = pushDark ? '#e2e8f0' : '#1e293b';
      var pushCtaBg = pushTokens.cta_bg || pushTokens.accent_color || (pushDark ? '#38bdf8' : '#2563eb');
      var pushCtaTxt = pushTokens.cta_text || computeContrastTextColor(pushCtaBg, pushDark ? '#0f172a' : '#ffffff');
      var pushIcon = sanitizeSafeHref(decision.iconUrl || decision.icon_url || decision.imageUrl || '');
      var pushIconHtml = pushIcon
        ? '<img src="' + escapeAttr(pushIcon) + '" data-adsos-icon="1" alt="" width="44" height="44" style="flex:0 0 44px;width:44px;height:44px;object-fit:cover;border-radius:10px;display:block;box-shadow:0 2px 8px rgba(15,23,42,' + (pushDark ? '0.28' : '0.12') + ')"/>'
        : '';
      var rawPushCta = String(decision.cta || 'Open').trim();
      var pushCtaLabel = escapeAttr(rawPushCta);
      // §2.4: Enforce CTA width budget so title ALWAYS retains >= 8 CJK chars readable width.
      // CTA > 6 CJK chars or > 12 Latin chars (weight > 12) automatically switches to 2-zone layout.
      pushTwoZone = estimateCtaTextWeight(rawPushCta) > 12;
      var pushCtaStyle = pushTwoZone
        ? 'display:inline-flex;align-items:center;justify-content:center;max-width:100%;overflow:hidden;text-overflow:ellipsis;padding:6px 12px;border-radius:999px;background:' + escapeAttr(pushCtaBg) + ';color:' + escapeAttr(pushCtaTxt) + ';font-size:12px;font-weight:700;text-decoration:none;white-space:nowrap;box-sizing:border-box'
        : 'flex:0 0 auto;max-width:36%;overflow:hidden;text-overflow:ellipsis;display:inline-flex;align-items:center;justify-content:center;padding:6px 12px;border-radius:999px;background:' + escapeAttr(pushCtaBg) + ';color:' + escapeAttr(pushCtaTxt) + ';font-size:12px;font-weight:700;text-decoration:none;white-space:nowrap;box-sizing:border-box';
      var pushCtaHtml = pushHref
        ? '<a data-adsos-push-cta="1" href="' + escapeAttr(pushHref) + '" target="_blank" rel="noopener noreferrer" style="' + pushCtaStyle + '">' + pushCtaLabel + '</a>'
        : '<span data-adsos-push-cta="1" style="' + pushCtaStyle + '">' + pushCtaLabel + '</span>';
      if (pushTwoZone) {
        body =
          '<div data-adsos-push-card="1" data-adsos-push-layout="two-zone" data-adsos-theme="' + (pushDark ? 'dark' : 'light') + '" style="display:flex;flex-direction:column;gap:8px;width:100%;min-height:100%;padding:34px 12px 10px;box-sizing:border-box;background:' + pushCardBg + ';color:' + pushTitleCol + ';font-family:system-ui,-apple-system,sans-serif;overflow:hidden">' +
          '<div style="display:flex;align-items:center;gap:10px;width:100%;min-width:0">' +
          pushIconHtml +
          '<div data-adsos-push-copy="1" style="flex:1 1 auto;min-width:0;overflow:hidden">' +
          '<div data-adsos-push-title="1" style="font-size:13px;font-weight:700;line-height:1.25;color:' + pushTitleCol + ';display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;white-space:normal;overflow:hidden">' + escapeAttr(decision.title || '') + '</div>' +
          (decision.body ? '<div data-adsos-push-body="1" style="font-size:11px;line-height:1.3;color:' + pushBodyCol + ';white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin-top:3px">' + escapeAttr(decision.body) + '</div>' : '') +
          '</div></div>' +
          '<div data-adsos-push-actions="1" style="display:flex;justify-content:flex-end;width:100%">' + pushCtaHtml + '</div>' +
          '</div>';
      } else {
        body =
          '<div data-adsos-push-card="1" data-adsos-push-layout="single-row" data-adsos-theme="' + (pushDark ? 'dark' : 'light') + '" style="display:flex;align-items:center;gap:10px;width:100%;height:100%;padding:34px 12px 10px;box-sizing:border-box;background:' + pushCardBg + ';color:' + pushTitleCol + ';font-family:system-ui,-apple-system,sans-serif;overflow:hidden">' +
          pushIconHtml +
          '<div data-adsos-push-copy="1" style="flex:1 1 auto;min-width:0;overflow:hidden">' +
          '<div data-adsos-push-title="1" style="font-size:13px;font-weight:700;line-height:1.25;color:' + pushTitleCol + ';display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;white-space:normal;overflow:hidden">' + escapeAttr(decision.title || '') + '</div>' +
          (decision.body ? '<div data-adsos-push-body="1" style="font-size:11px;line-height:1.3;color:' + pushBodyCol + ';white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin-top:3px">' + escapeAttr(decision.body) + '</div>' : '') +
          '</div>' +
          pushCtaHtml +
          '</div>';
      }
    }
    var closeBtn = tpl.dismissible
      ? '<button type="button" data-adsos-close="1" aria-label="Close ad" style="position:absolute;top:6px;right:8px;min-width:44px;min-height:44px;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;border:0;background:rgba(15,23,42,.72);color:#fff;border-radius:999px;padding:2px 8px;font-size:12px">&times;</button>'
      : '';
    var isFullViewportOverlay = (tpl.position === 'overlay' || tpl.position === 'fullscreen');
    var fixedMaxH = h + 44;
    var cappedH = 0;
    var mobileVp = isMobileViewport();
    // UX-4 (Coalition for Better Ads): cap mobile sticky_bar height to <= min(90px, 15% viewport height).
    if (key === 'sticky_bar' && mobileVp) {
      var mobVh = (typeof window.innerHeight === 'number' && window.innerHeight > 0) ? window.innerHeight : 667;
      var mobCapH = Math.max(44, Math.min(90, Math.floor(mobVh * 0.15)));
      if (h > mobCapH) h = mobCapH;
      fixedMaxH = mobCapH;
      cappedH = mobCapH;
    } else if (key === 'sticky_bar') {
      cappedH = fixedMaxH;
    }
    var baseCss = tpl.css;
    // V1: Host-adaptive frosted light/dark glass chrome for in_page_push & floating/slider/layer wrappers
    // so light host pages NEVER render dark text on a dark navy glass surface.
    // Permanently anchor at top:0px;left:0px;right:auto;bottom:auto with GPU-composited translate3d
    // so initial placement and scroll/collision repositioning produce 0.0000 CLS.
    var initVw = (typeof window !== 'undefined' && typeof window.innerWidth === 'number' && window.innerWidth > 0) ? window.innerWidth : 1280;
    var initVh = (typeof window !== 'undefined' && typeof window.innerHeight === 'number' && window.innerHeight > 0) ? window.innerHeight : 800;
    if (key === 'in_page_push') {
      var pushWrapSurface = isDarkSurface
        ? 'background:rgba(15,23,42,0.94);color:#f8fafc;border:1px solid rgba(255,255,255,0.16);box-shadow:0 14px 36px rgba(0,0,0,.42);'
        : 'background:rgba(255,255,255,0.96);color:#0f172a;border:1px solid rgba(15,23,42,0.14);box-shadow:0 12px 32px rgba(15,23,42,.16);';
      if (!mobileVp) {
        w = Math.max(w, 368);
        h = Math.max(h, 108);
        fixedMaxH = Math.max(fixedMaxH, 152);
      }
      if (pushTwoZone) {
        h = Math.max(h, 136);
        fixedMaxH = Math.max(fixedMaxH, 156);
      }
      var initHdrBtm = measureTopHeaderBottom();
      var initPushGap = mobileVp ? 12 : 16;
      var initPushW = mobileVp ? Math.min(340, Math.max(200, initVw - 24)) : Math.min(w, Math.max(200, initVw - 32));
      var initPushX = Math.max(initPushGap, Math.round(initVw - initPushGap - initPushW));
      var initPushTop = mobileVp
        ? Math.max(initPushGap, Math.round(initVh - initPushGap - h))
        : (initHdrBtm > 0 ? Math.max(initPushGap, Math.ceil(initHdrBtm) + 12) : initPushGap);
      var pushWrapPos = mobileVp
        ? ('position:fixed;bottom:' + initPushGap + 'px;right:' + initPushGap + 'px;top:auto;left:auto;transform:none;will-change:auto;z-index:2147483200;width:min(340px,calc(100vw - 24px));max-width:calc(100vw - 24px);')
        : ('position:fixed;top:0px;left:0px;right:auto;bottom:auto;transform:translate3d(' + initPushX + 'px, ' + initPushTop + 'px, 0);will-change:transform;z-index:2147483200;width:' + w + 'px;max-width:calc(100vw - 32px);');
      baseCss = pushWrapPos + 'padding:0;border-radius:14px;' + pushWrapSurface + 'backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px);overflow:hidden;box-sizing:border-box;pointer-events:none;transition:opacity .28s ease;';
    } else if (key === 'floating' || key === 'slider' || key === 'layer') {
      var floatWrapSurface = isDarkSurface
        ? 'background:rgba(15,23,42,0.94);color:#f8fafc;border:1px solid rgba(255,255,255,0.16);box-shadow:0 14px 36px rgba(0,0,0,.42);'
        : 'background:rgba(255,255,255,0.96);color:#0f172a;border:1px solid rgba(15,23,42,0.14);box-shadow:0 12px 32px rgba(15,23,42,.16);';
      var initFloatGap = mobileVp ? 12 : 16;
      if (mobileVp) {
        // V2: Compact mobile floating/slider to <= 100px tall and <= calc(100vw - 24px) wide, cleanly anchored to bottom/right.
        var mobFloatH = Math.min(h > 0 ? h : 100, 100);
        h = mobFloatH;
        cappedH = 100;
        baseCss = 'position:fixed;bottom:' + initFloatGap + 'px;right:' + initFloatGap + 'px;top:auto;left:auto;transform:none;will-change:auto;z-index:2147483100;width:min(' + w + 'px,calc(100vw - 24px));max-width:calc(100vw - 24px);height:' + mobFloatH + 'px;max-height:100px;' + floatWrapSurface + 'backdrop-filter:blur(12px);-webkit-backdrop-filter:blur(12px);border-radius:14px;overflow:hidden;box-sizing:border-box;pointer-events:none;';
      } else {
        var initDeskFloatW = Math.min(w, Math.max(200, initVw - 32));
        var initDeskFloatX = Math.max(initFloatGap, Math.round(initVw - initFloatGap - initDeskFloatW));
        var initDeskFloatY = Math.max(initFloatGap, Math.round(initVh - initFloatGap - h));
        baseCss = 'position:fixed;top:0px;left:0px;right:auto;bottom:auto;transform:translate3d(' + initDeskFloatX + 'px, ' + initDeskFloatY + 'px, 0);will-change:transform;z-index:2147483100;max-width:calc(100vw - 32px);' + floatWrapSurface + 'backdrop-filter:blur(12px);-webkit-backdrop-filter:blur(12px);border-radius:14px;overflow:hidden;box-sizing:border-box;pointer-events:none;';
      }
    }
    var styleStr = tpl.fixedHeight
      ? (baseCss + 'width:100%;max-width:' + (mobileVp && key === 'in_page_push' ? 'calc(100vw - 24px)' : (w + 'px')) + ';min-height:' + h + 'px;max-height:' + fixedMaxH + 'px;')
      : tpl.fluidHeight
        ? baseCss
        : isFullViewportOverlay
          ? (baseCss + 'width:100vw;height:100vh;max-width:100vw;max-height:100vh;overflow:auto;box-sizing:border-box;')
          : (mobileVp && (key === 'floating' || key === 'slider' || key === 'layer'))
            ? baseCss
            : (baseCss + 'aspect-ratio:' + aspect + ';');
    return {
      format: key,
      role: tpl.role,
      dismissible: Boolean(tpl.dismissible),
      fixedHeight: Boolean(tpl.fixedHeight),
      fluidHeight: Boolean(tpl.fluidHeight),
      responsiveFrame: Boolean(tpl.responsiveFrame),
      isFullViewportOverlay: isFullViewportOverlay,
      mobileOverlayReflowed: mobileOverlayReflowed,
      mobileOverlayTallExcluded: mobileOverlayTallExcluded,
      pushTwoZone: pushTwoZone,
      cappedHeight: cappedH,
      aspectRatio: aspect,
      countdownSec: Math.min(5, tpl.countdownSec || 0),
      innerHtml: body,
      style: styleStr,
      html: '<div data-adsos-format="' + escapeAttr(key) + '" role="' + tpl.role + '" style="' + styleStr + '">' + closeBtn + body + '</div>',
    };
  }

  function isValidServerDebugGrant(grant, nowMs) {
    if (!grant || typeof grant !== 'object' || grant.enabled !== true) return false;
    var tok = String(grant.debug_token || grant.debugToken || '').trim();
    if (!tok || !/^dbg_[A-Za-z0-9._-]{4,128}$/.test(tok)) return false;
    var rawExp = grant.debug_expires_at !== undefined ? grant.debug_expires_at : grant.debugExpiresAt;
    if (rawExp === undefined || rawExp === null || rawExp === '') return false;
    var expMs = typeof rawExp === 'number'
      ? (rawExp < 1e12 ? rawExp * 1000 : rawExp)
      : Date.parse(String(rawExp));
    if (!Number.isFinite(expMs)) return false;
    var now = typeof nowMs === 'number' && Number.isFinite(nowMs) ? nowMs : Date.now();
    if (expMs <= now) return false;
    if (expMs - now > MAX_DEBUG_WINDOW_MS) return false;
    return true;
  }

  function formatSdkDebugEntry(raw) {
    var src = raw && typeof raw === 'object' ? raw : {};
    var out = {};
    for (var i = 0; i < SDK_DEBUG_ALLOWLIST.length; i++) {
      var k = SDK_DEBUG_ALLOWLIST[i];
      if (src[k] !== undefined && src[k] !== null && src[k] !== '') {
        var v = src[k];
        if (k === 'elapsed_ms') {
          var n = Number(v);
          if (Number.isFinite(n) && n >= 0) out[k] = Math.round(n);
        } else {
          out[k] = String(v).slice(0, 160);
        }
      }
    }
    if (!out.ts) out.ts = new Date().toISOString();
    if (!out.sdk_version) out.sdk_version = SDK_VERSION;
    if (!out.platform) out.platform = 'web';
    return out;
  }

  function createDebugLogger(getGrantFn, logFn) {
    var sink = typeof logFn === 'function'
      ? logFn
      : (typeof console !== 'undefined' && typeof console.log === 'function' ? console.log.bind(console) : null);
    return function emitDebug(entry) {
      if (!sink || typeof getGrantFn !== 'function') return false;
      var grant = getGrantFn();
      if (!isValidServerDebugGrant(grant, Date.now())) return false;
      try {
        sink('[AdsOS]', formatSdkDebugEntry(entry));
        return true;
      } catch (_) {
        return false;
      }
    };
  }

  function sanitizeStyleTokenValue(val) {
    var s = String(val || '').trim();
    if (!s || s.length > 128) return '';
    if (/url\s*\(|javascript\s*:|expression\s*\(|[;{}<>\\]/i.test(s)) return '';
    return s;
  }

  function validateStylePackage(style) {
    if (!style || typeof style !== 'object') return { active: false, reason: 'none' };
    var schema = String(style.schema_version || style.schemaVersion || '').trim();
    if (schema && schema !== STYLE_SCHEMA_VERSION) {
      return { active: false, reason: 'unsupported_schema' };
    }
    var layout = style.layout && typeof style.layout === 'object' ? style.layout : null;
    if (layout) {
      var reqBlocks = Array.isArray(layout.required_blocks) ? layout.required_blocks
        : (Array.isArray(layout.requiredBlocks) ? layout.requiredBlocks : []);
      for (var i = 0; i < reqBlocks.length; i++) {
        var rb = String(reqBlocks[i] || '').toLowerCase().trim();
        if (rb && !SUPPORTED_STYLE_L2_BLOCKS[rb]) {
          return { active: false, reason: 'unsupported_block' };
        }
      }
      var blocks = Array.isArray(layout.blocks) ? layout.blocks : [];
      if (blocks.length > 0 && reqBlocks.length === 0) {
        var hasAnySupported = false;
        for (var j = 0; j < blocks.length; j++) {
          var blk = String(blocks[j] || '').toLowerCase().trim();
          if (SUPPORTED_STYLE_L2_BLOCKS[blk]) hasAnySupported = true;
        }
        if (!hasAnySupported) return { active: false, reason: 'unsupported_block' };
      }
    }
    var l3Url = String(style.l3_url || style.l3Url || '').trim();
    var safeL3 = '';
    if (l3Url) {
      var checked = sanitizeSafeHref(l3Url);
      if (checked && STYLE_L3_URL_RE.test(checked)) {
        safeL3 = checked;
      } else {
        return { active: false, reason: 'invalid_l3_url' };
      }
    }
    var cleanTokens = {};
    if (style.tokens && typeof style.tokens === 'object') {
      Object.keys(style.tokens).forEach(function (k) {
        var nk = String(k || '').toLowerCase().trim();
        var nv = sanitizeStyleTokenValue(style.tokens[k]);
        if (nk && nv) cleanTokens[nk] = nv;
      });
    }
    return {
      active: true,
      styleId: String(style.style_id || style.styleId || ''),
      version: String(style.version || '1.0.0'),
      hash: String(style.hash || ''),
      level: String(style.level || (safeL3 ? 'L3' : (layout ? 'L2' : 'L1'))).toUpperCase(),
      tokens: cleanTokens,
      layout: layout,
      l3Url: safeL3,
    };
  }

  function applyStyleL1Tokens(targetEl, tokens) {
    if (!targetEl || !targetEl.style || !tokens) return;
    if (tokens.bg_color) targetEl.style.backgroundColor = tokens.bg_color;
    if (tokens.text_color) targetEl.style.color = tokens.text_color;
    if (tokens.border_color) targetEl.style.border = '1px solid ' + tokens.border_color;
    if (tokens.border_radius) targetEl.style.borderRadius = tokens.border_radius;
    if (tokens.font_family) targetEl.style.fontFamily = tokens.font_family;
    if (tokens.padding) targetEl.style.padding = tokens.padding;
  }

  function buildStyleL2Html(decision, styleInfo, width, height, safeClickHref) {
    var layout = styleInfo.layout || {};
    var tokens = styleInfo.tokens || {};
    if (Array.isArray(decision && decision.products) && decision.products.length > 0) {
      var dpaDark = parseCssColorLuminance(tokens.bg_color);
      return '<div data-adsos-style-l2="1" style="width:100%;max-width:100%;box-sizing:border-box">' +
        buildDpaCarouselHtml(decision, safeClickHref, { tokens: tokens, darkMode: dpaDark !== null ? dpaDark < 0.45 : String(tokens.theme || '').toLowerCase() === 'dark' }) +
        '</div>';
    }
    var dir = String(layout.direction || 'column').toLowerCase() === 'row' ? 'row' : 'column';
    var gap = sanitizeStyleTokenValue(layout.gap) || '10px';
    var blocks = Array.isArray(layout.blocks) && layout.blocks.length ? layout.blocks : ['media', 'title', 'body', 'cta'];
    var mediaParts = [];
    var textParts = [];
    var parts = [];
    for (var i = 0; i < blocks.length; i++) {
      var blk = String(blocks[i] || '').toLowerCase().trim();
      if (!SUPPORTED_STYLE_L2_BLOCKS[blk]) continue;
      if ((blk === 'media' || blk === 'image') && decision.imageUrl) {
        var imgSrc = sanitizeSafeHref(decision.imageUrl);
        if (imgSrc) {
          var imgSrcset = buildImageSrcsetAttr(imgSrc, decision);
          var isWideBannerL2 = (width > 0 && height > 0 && (width / height) > 2.1);
          var imgFitL2 = isWideBannerL2 ? 'contain' : 'cover';
          var imgTag = '<img src="' + escapeAttr(imgSrc) + '"' + imgSrcset + ' alt="' + escapeAttr(decision.title || '') + '" style="width:100%;height:auto;max-width:100%;object-fit:' + imgFitL2 + ';border-radius:8px;display:block;border:0"/>';
          var mHtml = safeClickHref ? '<a href="' + escapeAttr(safeClickHref) + '" target="_blank" rel="noopener noreferrer" style="display:block">' + imgTag + '</a>' : imgTag;
          mediaParts.push(mHtml);
          parts.push(mHtml);
        }
      } else if (blk === 'video' && decision.videoUrl) {
        var vidSrc = sanitizeSafeHref(decision.videoUrl);
        if (vidSrc) {
          var vHtml = '<video muted playsinline autoplay preload="auto" src="' + escapeAttr(vidSrc) + '" style="display:block;max-width:100%;border-radius:8px"></video>';
          mediaParts.push(vHtml);
          parts.push(vHtml);
        }
      } else if (blk === 'icon' && (decision.iconUrl || decision.icon_url)) {
        var icSrc = sanitizeSafeHref(decision.iconUrl || decision.icon_url);
        if (icSrc) {
          var icNode = '<img data-adsos-style-block="icon" data-adsos-icon="1" src="' + escapeAttr(icSrc) + '" alt="" width="36" height="36" style="width:36px;height:36px;border-radius:8px;object-fit:cover;display:block;flex:0 0 36px"/>';
          textParts.push(icNode);
          parts.push(icNode);
        }
      } else if (blk === 'title' && decision.title) {
        var tHtml = '<div data-adsos-style-block="title" style="font-weight:700;font-size:15px;line-height:1.3">' + escapeAttr(decision.title) + '</div>';
        var tNode = safeClickHref ? '<a href="' + escapeAttr(safeClickHref) + '" target="_blank" rel="noopener noreferrer" style="color:inherit;text-decoration:none">' + tHtml + '</a>' : tHtml;
        textParts.push(tNode);
        parts.push(tNode);
      } else if ((blk === 'body' || blk === 'description' || blk === 'text') && decision.body) {
        var bNode = '<div data-adsos-style-block="' + escapeAttr(blk === 'description' ? 'description' : 'body') + '" style="font-size:13px;line-height:1.45;opacity:.86">' + escapeAttr(decision.body) + '</div>';
        textParts.push(bNode);
        parts.push(bNode);
      } else if (blk === 'sponsor' || blk === 'badge' || blk === 'ad_label') {
        var l2Icon = sanitizeSafeHref(decision.iconUrl || decision.icon_url || '');
        var l2IconHtml = l2Icon ? '<img data-adsos-icon="1" src="' + escapeAttr(l2Icon) + '" alt="" width="18" height="18" style="width:18px;height:18px;border-radius:999px;object-fit:cover;display:block"/>' : '';
        var spText = 'Sponsored' + (decision.sponsor ? (' · ' + escapeAttr(decision.sponsor)) : '');
        var sNode = '<div data-adsos-style-block="' + escapeAttr(blk) + '" style="display:inline-flex;align-items:center;gap:6px;font-size:11px;font-weight:600;opacity:.78">' + l2IconHtml + '<span>' + spText + '</span></div>';
        textParts.push(sNode);
        parts.push(sNode);
      } else if (blk === 'price') {
        var rawPrice = decision.price || (decision.priceMicros != null ? ('$' + (Number(decision.priceMicros) / 1000000).toFixed(2)) : (decision.price_micros != null ? ('$' + (Number(decision.price_micros) / 1000000).toFixed(2)) : ''));
        var rawMsrp = decision.msrp || decision.originalPrice || decision.original_price || '';
        if (rawPrice) {
          var pNode = '<div data-adsos-style-block="price" style="display:inline-flex;align-items:baseline;gap:6px;font-weight:800;font-size:15px">' +
            '<span>' + escapeAttr(String(rawPrice)) + '</span>' +
            (rawMsrp ? '<span style="font-size:12px;font-weight:500;opacity:0.65;text-decoration:line-through">' + escapeAttr(String(rawMsrp)) + '</span>' : '') +
            '</div>';
          textParts.push(pNode);
          parts.push(pNode);
        }
      } else if (blk === 'promo') {
        var pCode = decision.promoCode || decision.promo_code || '';
        var l2BgLum = parseCssColorRelativeLuminance(tokens.bg_color || '');
        var l2IsDark = String(tokens.theme || '').toLowerCase() === 'dark' || (l2BgLum !== null && l2BgLum < 0.45);
        var pBadge = buildPromoBadgeHtml(pCode, { tokens: tokens, darkMode: l2IsDark });
        if (pBadge) {
          var prNode = '<div data-adsos-style-block="promo">' + pBadge + '</div>';
          textParts.push(prNode);
          parts.push(prNode);
        }
      } else if (blk === 'rating') {
        var rVal = Number(decision.rating);
        if (isFinite(rVal) && rVal > 0) {
          var clamped = Math.max(0, Math.min(5, rVal));
          var fullStars = Math.round(clamped);
          var stars = '';
          for (var rs = 0; rs < 5; rs++) stars += rs < fullStars ? '★' : '☆';
          var revCnt = decision.reviewCount || decision.review_count || '';
          var rtBgLum = parseCssColorRelativeLuminance(tokens.bg_color || '');
          var rtIsDark = String(tokens.theme || '').toLowerCase() === 'dark' || (rtBgLum !== null && rtBgLum < 0.45);
          var rtCol = rtIsDark ? '#fbbf24' : '#b45309';
          var rtNode = '<div data-adsos-style-block="rating" style="display:inline-flex;align-items:center;gap:4px;font-size:12px;font-weight:700;color:' + rtCol + '">' +
            '<span>' + stars + '</span><span style="color:inherit;opacity:0.92">' + clamped.toFixed(1) + (revCnt ? (' (' + escapeAttr(String(revCnt)) + ')') : '') + '</span></div>';
          textParts.push(rtNode);
          parts.push(rtNode);
        }
      } else if (blk === 'cta') {
        var ctaBg = tokens.cta_bg || tokens.accent_color || '#2563eb';
        var ctaTxt = tokens.cta_text || computeContrastTextColor(ctaBg, '#ffffff');
        var ctaLabel = escapeAttr(decision.cta || 'Learn more');
        var ctaBgLum = parseCssColorRelativeLuminance(tokens.bg_color || '');
        var ctaIsDark = String(tokens.theme || '').toLowerCase() === 'dark' || (ctaBgLum !== null && ctaBgLum < 0.45);
        var l2Promo = buildPromoBadgeHtml(decision.promoCode || decision.promo_code, { tokens: tokens, darkMode: ctaIsDark });
        var cLink = safeClickHref
          ? '<a data-adsos-style-block="cta" href="' + escapeAttr(safeClickHref) + '" target="_blank" rel="noopener noreferrer" style="display:inline-flex;align-items:center;padding:7px 14px;border-radius:999px;background:' + escapeAttr(ctaBg) + ';color:' + escapeAttr(ctaTxt) + ';text-decoration:none;font-weight:700;font-size:12px">' + ctaLabel + ' →</a>'
          : '<span data-adsos-style-block="cta" style="display:inline-flex;align-items:center;padding:7px 14px;border-radius:999px;background:' + escapeAttr(ctaBg) + ';color:' + escapeAttr(ctaTxt) + ';font-weight:700;font-size:12px">' + ctaLabel + '</span>';
        var cNode = l2Promo ? ('<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">' + cLink + l2Promo + '</div>') : cLink;
        textParts.push(cNode);
        parts.push(cNode);
      }
    }
    var cardBg = tokens.bg_color ? 'background:' + escapeAttr(tokens.bg_color) + ';' : '';
    var cardTxt = tokens.text_color ? 'color:' + escapeAttr(tokens.text_color) + ';' : '';
    var cardBorder = tokens.border_color ? 'border:1px solid ' + escapeAttr(tokens.border_color) + ';' : '';
    var cardRad = tokens.border_radius ? 'border-radius:' + escapeAttr(tokens.border_radius) + ';' : 'border-radius:12px;';
    var cardPad = tokens.padding ? 'padding:' + escapeAttr(tokens.padding) + ';' : 'padding:12px;';
    var cardFont = tokens.font_family ? 'font-family:' + escapeAttr(tokens.font_family) + ';' : 'font-family:system-ui,-apple-system,sans-serif;';
    var inner = (dir === 'row' && mediaParts.length > 0 && textParts.length > 0)
      ? ('<div style="flex:0 0 42%;max-width:280px">' + mediaParts.join('') + '</div><div style="flex:1 1 auto;min-width:0;display:flex;flex-direction:column;justify-content:center;gap:6px">' + textParts.join('') + '</div>')
      : parts.join('');
    return '<div data-adsos-style-l2="1" style="display:flex;flex-direction:' + dir + ';align-items:' + (dir === 'row' ? 'center' : 'stretch') + ';gap:' + escapeAttr(gap) + ';box-sizing:border-box;width:100%;max-width:100%;' + cardBg + cardTxt + cardBorder + cardRad + cardPad + cardFont + '">' + inner + '</div>';
  }

  function isElementHiddenOrClosed(el) {
    if (!el) return true;
    if (el.hidden === true) return true;
    if (typeof el.getAttribute === 'function' && (el.getAttribute('data-adsos-closed') === '1' || el.getAttribute('data-adsos-muted') === '1' || el.getAttribute('hidden') !== null)) return true;
    if (el.style && (el.style.display === 'none' || el.style.visibility === 'hidden' || el.style.contentVisibility === 'hidden' || String(el.style.opacity) === '0')) return true;
    try {
      if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
        var cs = window.getComputedStyle(el);
        if (cs && (cs.display === 'none' || cs.visibility === 'hidden' || cs.contentVisibility === 'hidden' || parseFloat(cs.opacity || '1') === 0)) return true;
      }
    } catch (_) {}
    return false;
  }

  function isAncestorChainHiddenOrDetached(el) {
    if (!el) return true;
    if (el.isConnected === false) return true;
    var cur = el;
    var hops = 0;
    while (cur && hops < 64) {
      hops++;
      if (cur.nodeType === 9) break; // Document
      if (isElementHiddenOrClosed(cur)) return true;
      cur = cur.parentElement || cur.parentNode || null;
      if (cur && cur.nodeType === 11) break; // ShadowRoot
    }
    return false;
  }

  function isSlotRenderableInDocument(slot, viewTarget, isFixedChrome, preRender) {
    if (!slot) return false;
    if (slot.isConnected === false) return false;
    if (isAncestorChainHiddenOrDetached(slot)) return false;
    var checkEl = (viewTarget && viewTarget !== slot) ? viewTarget : slot;
    if (checkEl !== slot && isAncestorChainHiddenOrDetached(checkEl)) return false;
    // In real browser DOMs (where getClientRects is available):
    // - Always reject display:none / unlaid-out elements (getClientRects().length === 0).
    // - Post-render (!preRender, or when a mounted viewTarget !== slot is provided), also require
    //   a non-zero layout box (width >= 1 && height >= 1). Pre-render empty unstyled <div> slots
    //   legitimately have height === 0 until creative markup is mounted.
    try {
      if (typeof checkEl.getClientRects === 'function' && typeof checkEl.getBoundingClientRect === 'function') {
        var checkGeometry = !isFixedChrome || checkEl !== slot;
        if (checkGeometry) {
          var rects = checkEl.getClientRects();
          if (!rects || rects.length === 0) return false;
          if (!preRender || checkEl !== slot) {
            var br = checkEl.getBoundingClientRect();
            if (!br || !(br.width >= 1 && br.height >= 1)) return false;
          }
        }
      }
    } catch (_) {}
    return true;
  }

  async function postFeedbackWithRetry(fetchImpl, url, headers, payload, opts) {
    var o = opts || {};
    var maxRetries = typeof o.maxRetries === 'number' ? Math.max(0, Math.min(3, Math.floor(o.maxRetries))) : 2;
    var baseDelay = typeof o.retryDelayMs === 'number' && o.retryDelayMs >= 0 ? Math.min(2000, o.retryDelayMs) : 150;
    if (!fetchImpl || !url) {
      return { ok: false, acked: false, status: 0, attempts: 0, data: null, error: 'transport_unavailable' };
    }
    var attempts = 0;
    var lastStatus = 0;
    var lastData = null;
    var lastErr = 'feedback_failed';
    for (var i = 0; i <= maxRetries; i++) {
      attempts++;
      try {
        var resp = await fetchImpl(url, {
          method: 'POST',
          headers: headers,
          keepalive: true,
          body: JSON.stringify(payload),
        });
        lastStatus = resp && typeof resp.status === 'number' ? resp.status : 0;
        var parsed = null;
        var hasBodyReader = false;
        if (resp && typeof resp.text === 'function') {
          hasBodyReader = true;
          var txt = await resp.text();
          if (txt) {
            try { parsed = JSON.parse(txt); } catch (_) { parsed = txt; }
          }
        } else if (resp && typeof resp.json === 'function') {
          hasBodyReader = true;
          try { parsed = await resp.json(); } catch (_) { parsed = null; }
        }
        lastData = parsed;
        if (resp && resp.ok) {
          var acked = hasBodyReader
            ? Boolean(parsed && typeof parsed === 'object' && parsed.ok === true)
            : Boolean(lastStatus >= 200 && lastStatus < 300);
          if (acked) {
            return { ok: true, acked: true, status: lastStatus, attempts: attempts, data: parsed };
          }
          lastErr = (parsed && parsed.error) || 'feedback_not_acknowledged';
          // Non-ACKed 2xx business rejection: do not retry endlessly.
          return { ok: false, acked: false, status: lastStatus, attempts: attempts, data: parsed, error: lastErr };
        }
        lastErr = (parsed && parsed.error) || ('http_' + lastStatus);
        var transient = lastStatus === 0 || lastStatus === 408 || lastStatus === 429 || lastStatus >= 500;
        if (!transient || i === maxRetries) {
          return { ok: false, acked: false, status: lastStatus, attempts: attempts, data: parsed, error: lastErr };
        }
      } catch (err) {
        lastStatus = 0;
        lastErr = (err && err.message) ? String(err.message) : 'network_error';
        if (i === maxRetries) {
          return { ok: false, acked: false, status: 0, attempts: attempts, data: null, error: lastErr };
        }
      }
      if (baseDelay > 0) {
        await new Promise(function (resolve) { setTimeout(resolve, baseDelay * Math.pow(2, i)); });
      }
    }
    return { ok: false, acked: false, status: lastStatus, attempts: attempts, data: lastData, error: lastErr };
  }

  function buildEndpointUrl(endpoint, targetPath) {
    var tp = String(targetPath || '');
    if (/^https?:\/\//i.test(tp)) return tp;
    var normPath = tp.charAt(0) === '/' ? tp : ('/' + tp);
    var ep = String(endpoint || '').trim();
    if (!ep) return normPath;
    var qIdx = ep.indexOf('?');
    if (qIdx >= 0) {
      var basePart = ep.slice(0, qIdx);
      var queryPart = ep.slice(qIdx + 1);
      if (/(?:^|&)path(?:=|$|&)/.test(queryPart)) {
        var parts = queryPart.split('&').filter(function (p) {
          return p && p !== 'path' && p.indexOf('path=') !== 0;
        });
        parts.push('path=' + encodeURIComponent(normPath).replace(/%2F/g, '/'));
        return basePart + '?' + parts.join('&');
      }
    }
    return ep.replace(/\/+$/, '') + normPath;
  }

  function normalizeEventsBatchTarget(raw, fallbackEndpoint) {
    var val = String(raw || '').trim();
    if (!val || /[\u0000-\u001F\u007F]/.test(val)) return '';
    if (val.charAt(0) === '/') {
      if (val.charAt(1) === '/' || val.charAt(1) === '\\') return '';
      if (/\/v1\/events\/batch(?:[/?#]|$)/i.test(val)) {
        return buildEndpointUrl(fallbackEndpoint, val);
      }
      return buildEndpointUrl(fallbackEndpoint, val.replace(/\/+$/, '') + SDK_PATHS.eventsBatch);
    }
    if (!/^https?:\/\//i.test(val)) return '';
    var qIdx = val.indexOf('?');
    if (qIdx >= 0 && /(?:^|&)path(?:=|$|&)/.test(val.slice(qIdx + 1))) {
      return buildEndpointUrl(val, SDK_PATHS.eventsBatch);
    }
    var noHash = val.split('#')[0];
    var pathPart = noHash.split('?')[0].replace(/\/+$/, '');
    if (/\/v1\/events\/batch$/i.test(pathPart)) {
      return noHash;
    }
    return buildEndpointUrl(noHash, SDK_PATHS.eventsBatch);
  }

  function resolveEventsBatchOverride(config, sdkConfig, fallbackEndpoint) {
    var cfg = config || {};
    var ep = fallbackEndpoint !== undefined ? fallbackEndpoint : (cfg.endpoint || '');
    var explicit = cfg.eventsBatchUrl || cfg.events_batch_url || cfg.eventsOrigin || cfg.events_origin || '';
    if (explicit) {
      var normExplicit = normalizeEventsBatchTarget(explicit, ep);
      if (normExplicit) return normExplicit;
    }
    var sc = sdkConfig || cfg.sdkConfig || null;
    if (sc && typeof sc === 'object') {
      var epMap = sc.endpoints && typeof sc.endpoints === 'object' ? sc.endpoints : null;
      var fromConfig = (epMap && (epMap.events_batch || epMap.eventsBatch)) || sc.events_origin || sc.eventsOrigin || '';
      if (fromConfig) {
        var normCfg = normalizeEventsBatchTarget(fromConfig, ep);
        if (normCfg) return normCfg;
      }
    }
    return '';
  }

  function resolveEventsBatchUrl(config, sdkConfig, fallbackEndpoint) {
    var cfg = config || {};
    var ep = fallbackEndpoint !== undefined ? fallbackEndpoint : (cfg.endpoint || '');
    var override = resolveEventsBatchOverride(cfg, sdkConfig, ep);
    if (override) return override;
    return buildEndpointUrl(ep, SDK_PATHS.eventsBatch);
  }

  function buildSandboxFrameUrl(sandboxOrigin, decision, parentOrigin) {
    if (!sandboxOrigin || !decision || !decision.trackers || !decision.trackers.impression) {
      return '';
    }
    var proof = parseProofFromUrl(decision.trackers.impression);
    if (!proof.rid || !proof.exp || !proof.sig) return '';
    var baseUrl = buildEndpointUrl(sandboxOrigin, SDK_PATHS.sandboxFrame);
    var u = new URL(baseUrl, typeof location !== 'undefined' && location.href ? location.href : 'https://adsos.invalid');
    if (u.searchParams && u.searchParams.has('path')) {
      var q = 'rid=' + encodeURIComponent(proof.rid) + '&exp=' + encodeURIComponent(proof.exp) + '&sig=' + encodeURIComponent(proof.sig);
      if (parentOrigin && parentOrigin !== 'null') {
        q += '&parent_origin=' + encodeURIComponent(parentOrigin);
      }
      return buildEndpointUrl(sandboxOrigin, SDK_PATHS.sandboxFrame + '?' + q);
    }
    u.searchParams.set('rid', proof.rid);
    u.searchParams.set('exp', proof.exp);
    u.searchParams.set('sig', proof.sig);
    if (parentOrigin && parentOrigin !== 'null') {
      u.searchParams.set('parent_origin', parentOrigin);
    }
    return u.toString();
  }

  function verifySandboxMessage(ev, expectedSource, expectedOrigin, expectedRequestId) {
    if (!ev || !ev.data || typeof ev.data !== 'object') return { ok: false, reason: 'invalid_payload' };
    if (expectedSource && ev.source !== expectedSource) return { ok: false, reason: 'source_mismatch' };
    if (expectedOrigin && expectedOrigin !== '*' && ev.origin !== expectedOrigin) {
      return { ok: false, reason: 'origin_mismatch' };
    }
    var d = ev.data;
    if (d.schema !== SANDBOX_MSG_SCHEMA) {
      return { ok: false, reason: 'schema_mismatch' };
    }
    if (expectedRequestId && d.requestId && d.requestId !== expectedRequestId) {
      return { ok: false, reason: 'request_id_mismatch' };
    }
    if (
      d.type !== 'adsos-sandbox-click' &&
      d.type !== 'adsos:sandbox-click' &&
      d.type !== 'adsos-sandbox-pong' &&
      d.type !== 'adsos-sandbox-resize' &&
      d.type !== 'adsos-sandbox-interaction' &&
      d.type !== 'adsos-sandbox-render'
    ) {
      return { ok: false, reason: 'unknown_type' };
    }
    return { ok: true, data: d };
  }

  function randomId(prefix) {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return prefix + '_' + crypto.randomUUID();
    }
    if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
      var buf = new Uint8Array(16);
      crypto.getRandomValues(buf);
      var hex = '';
      for (var i = 0; i < buf.length; i++) {
        hex += buf[i].toString(16).padStart(2, '0');
      }
      return prefix + '_' + hex;
    }
    return prefix + '_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
  }

  function normalizeConsent(input) {
    var c = input || { region: 'NONE' };
    var rawSid = c.gppSid !== undefined ? c.gppSid : c.gpp_sid;
    var filteredSidArr = Array.isArray(rawSid)
      ? rawSid.filter(function (x) { var n = Number(x); return Number.isFinite(n) ? n > 0 : String(x).trim() !== ''; })
      : null;
    var gppSid = filteredSidArr
      ? (filteredSidArr.length ? filteredSidArr.join(',') : undefined)
      : (rawSid !== undefined && rawSid !== null && String(rawSid) !== '' && String(rawSid) !== '0' && String(rawSid) !== '-1' ? String(rawSid) : undefined);
    var navGpc = typeof navigator !== 'undefined' && navigator.globalPrivacyControl === true;
    var gpc = Boolean(c.gpc || navGpc);
    var out = {
      region: (c.region || 'NONE').toUpperCase(),
      tcf: c.tcf || undefined,
      gpp: c.gpp || undefined,
      gppSid: gppSid,
      ccpa: c.ccpa || undefined,
      gpc: gpc || undefined,
      purposeConsents: Array.isArray(c.purposeConsents) ? c.purposeConsents.slice() : undefined,
      withdrawn: Boolean(c.withdrawn),
      denied: Boolean(c.denied)
    };
    if (c.consentModeV2 && typeof c.consentModeV2 === 'object') out.consentModeV2 = c.consentModeV2;
    if (c.piplConsent !== undefined) {
      out.piplConsent = (out.denied || out.withdrawn) ? false : Boolean(c.piplConsent);
    }
    if (c.piplCrossBorderConsent !== undefined) {
      out.piplCrossBorderConsent = (out.denied || out.withdrawn) ? false : Boolean(c.piplCrossBorderConsent);
    }
    if (c.coppaChildDirected !== undefined) out.coppaChildDirected = Boolean(c.coppaChildDirected);
    if (typeof c.visitorAge === 'number' && c.visitorAge > 0) out.visitorAge = Math.floor(c.visitorAge);
    return out;
  }

  var VERIFY_WRAPPER_PATH = '/sdk/adsos-verify-wrapper.js';

  function isLoopbackHost(hostname) {
    var h = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
    return h === 'localhost' || h === '127.0.0.1' || h === '::1';
  }

  function isSecurePlatformUrl(raw) {
    var s = String(raw || '').trim();
    if (!s || /[\u0000-\u001F\u007F]/.test(s)) return false;
    if (s.charAt(0) === '/' && s.charAt(1) !== '/' && s.charAt(1) !== '\\') return true;
    try {
      var u = new URL(s);
      if (u.protocol === 'https:') return Boolean(u.host);
      if (u.protocol === 'http:') return Boolean(u.host) && isLoopbackHost(u.hostname);
      return false;
    } catch (_) {
      return false;
    }
  }

  function sanitizeSafeCssColor(raw) {
    var s = String(raw || '').trim();
    if (!s || s.length > 48) return '';
    if (/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(s)) return s;
    if (/^rgba?\(\s*(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\s*,\s*(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\s*,\s*(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(?:\s*,\s*(?:0|1|0?\.\d{1,4}))?\s*\)$/.test(s)) return s;
    var low = s.toLowerCase();
    var allowedNames = { transparent: 1, black: 1, white: 1, gray: 1, grey: 1, silver: 1, red: 1, maroon: 1, yellow: 1, olive: 1, lime: 1, green: 1, aqua: 1, teal: 1, blue: 1, navy: 1, fuchsia: 1, purple: 1, orange: 1, gold: 1 };
    return allowedNames[low] ? low : '';
  }

  function sanitizeSafeHref(raw, opts) {
    if (raw === null || raw === undefined) return '';
    var s = String(raw).trim();
    if (!s) return '';
    if (/[\u0000-\u001F\u007F]/.test(s)) return '';
    if (s.charAt(0) === '/') {
      if (s.charAt(1) === '/' || s.charAt(1) === '\\') return '';
      return s;
    }
    if (!/^https?:\/\//i.test(s)) return '';
    var allowHttp = Boolean(opts && opts.allowHttp);
    if (typeof URL === 'function') {
      try {
        var parsed = new URL(s);
        if (parsed.protocol === 'https:') {
          if (!parsed.host) return '';
          return parsed.toString();
        }
        if (parsed.protocol === 'http:') {
          if (!parsed.host) return '';
          if (allowHttp || isLoopbackHost(parsed.hostname)) {
            return parsed.toString();
          }
          return '';
        }
        return '';
      } catch (_) {
        return '';
      }
    }
    return /^https:\/\//i.test(s) || allowHttp ? s : '';
  }

  function stripEventAttrsInTag(attrs) {
    var out = '';
    var i = 0;
    var n = attrs.length;
    while (i < n) {
      var sepStart = i;
      while (i < n && /[\s/]/.test(attrs.charAt(i))) i++;
      var sep = attrs.slice(sepStart, i);
      if (i >= n) {
        out += sep;
        break;
      }
      var nameStart = i;
      while (i < n && !/[\s=/]/.test(attrs.charAt(i))) i++;
      var attrName = attrs.slice(nameStart, i);
      var wsStart = i;
      while (i < n && /\s/.test(attrs.charAt(i))) i++;
      var eqAndVal = attrs.slice(wsStart, i);
      var hasEq = i < n && attrs.charAt(i) === '=';
      if (hasEq) {
        i++;
        while (i < n && /\s/.test(attrs.charAt(i))) i++;
        if (i < n) {
          var q = attrs.charAt(i);
          if (q === '"' || q === "'") {
            i++;
            while (i < n && attrs.charAt(i) !== q) i++;
            if (i < n) i++;
          } else {
            while (i < n && !/\s/.test(attrs.charAt(i))) i++;
          }
        }
        eqAndVal = attrs.slice(wsStart, i);
      }
      if (hasEq && /^on[a-z]+$/i.test(attrName)) {
        if (sep.indexOf('/') !== -1) out += ' ';
        else out += sep;
        continue;
      }
      out += sep + attrName + eqAndVal;
    }
    return out;
  }

  function stripInlineScripts(html) {
    var out = String(html || '');
    for (var pass = 0; pass < 10; pass++) {
      var next = out
        .replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, '')
        .replace(/<\/?script\b[^>]*\/?>/gi, '')
        .replace(/<([a-zA-Z][^\s/>]*)((?:"[^"]*"|'[^']*'|[^>"'])*)>/g, function (full, tagName, attrs) {
          if (!attrs) return full;
          return '<' + tagName + stripEventAttrsInTag(attrs) + '>';
        })
        .replace(/(href|action|formaction)\s*=\s*(?:"[\s\u0000-\u001F]*(?:javascript|data|vbscript)\s*:[^"]*"|'[\s\u0000-\u001F]*(?:javascript|data|vbscript)\s*:[^']*'|[\s\u0000-\u001F]*(?:javascript|data|vbscript)\s*:[^\s>]*)/gi, '$1="#"')
        .replace(/src\s*=\s*(?:"[\s\u0000-\u001F]*(?:javascript|vbscript|data\s*:\s*text\/html)\s*:?[^"]*"|'[\s\u0000-\u001F]*(?:javascript|vbscript|data\s*:\s*text\/html)\s*:?[^']*'|[\s\u0000-\u001F]*(?:javascript|vbscript)\s*:[^\s>]*)/gi, 'src="#"');
      if (next === out) break;
      out = next;
    }
    return out;
  }

  function stripExternalScripts(html) {
    return String(html || '')
      .replace(/<script\b(?=[^>]*\bsrc\s*=)[^>]*>(?:[\s\S]*?<\/script\s*>)?/gi, '');
  }

  function readHtmlAttr(tag, attrName) {
    var re = new RegExp('\\b' + attrName + '\\s*=\\s*(?:"([^"]*)"|\'([^\']*)\'|([^\\s>]+))', 'i');
    var m = re.exec(tag);
    if (!m) return '';
    return String(m[1] !== undefined ? m[1] : (m[2] !== undefined ? m[2] : (m[3] || '')));
  }

  function extractVerificationFromHtml(html) {
    var raw = String(html || '');
    var re = /<script\b(?=[^>]*\bsrc\s*=[^>]*adsos-verify-wrapper\.js)[^>]*>(?:[\s\S]*?<\/script\s*>)?/i;
    var m = re.exec(raw);
    if (!m) return null;
    var tag = m[0];
    var src = readHtmlAttr(tag, 'src');
    var requestId = readHtmlAttr(tag, 'data-adsos-request');
    if (!requestId) return null;
    var vendorsRaw = readHtmlAttr(tag, 'data-adsos-vendors') || 'first_party';
    var vendors = vendorsRaw.split(',').map(function (s) { return s.trim(); }).filter(Boolean);
    return {
      enabled: true,
      brand_id: readHtmlAttr(tag, 'data-adsos-brand'),
      request_id: requestId,
      campaign_id: readHtmlAttr(tag, 'data-adsos-campaign'),
      creative_id: readHtmlAttr(tag, 'data-adsos-creative'),
      vendors: vendors.length ? vendors : ['first_party'],
      script_url: src,
      endpoint: readHtmlAttr(tag, 'data-adsos-endpoint'),
    };
  }

  function resolveOriginUrl(pathOrUrl, endpoint) {
    var val = String(pathOrUrl || '').trim();
    if (/[\u0000-\u001F\u007F]/.test(val)) return '';
    if (val && /^https?:\/\//i.test(val)) {
      return isSecurePlatformUrl(val) ? sanitizeSafeHref(val) : '';
    }
    if (val && val.charAt(0) !== '/') {
      if (/^[a-z][a-z0-9+.-]*:/i.test(val)) return '';
    }
    if (val && val.charAt(0) === '/' && (val.charAt(1) === '/' || val.charAt(1) === '\\')) {
      return '';
    }
    if (endpoint) {
      try {
        var built = buildEndpointUrl(endpoint, val || '/');
        if (/^https?:\/\//i.test(built)) {
          var resolved = new URL(built);
          if (resolved.protocol === 'https:') return resolved.toString();
          if (resolved.protocol === 'http:' && isLoopbackHost(resolved.hostname)) return resolved.toString();
          return '';
        }
        return sanitizeSafeHref(built);
      } catch (_) {}
    }
    return sanitizeSafeHref(val);
  }

  function resolveVerificationConfig(decision, endpoint, rawHtml) {
    var d = decision || {};
    var v = (d.verification && typeof d.verification === 'object' && d.verification.enabled !== false)
      ? d.verification
      : extractVerificationFromHtml(rawHtml !== undefined ? rawHtml : d.html);
    if (!v) return null;
    var requestId = v.request_id || v.requestId || d.requestId || '';
    if (!requestId) return null;
    var vendors = Array.isArray(v.vendors) && v.vendors.length ? v.vendors.slice() : ['first_party'];
    var epFallback = v.endpoint || SDK_PATHS.verificationEvents;
    if (!v.endpoint && v.script_url && isSecurePlatformUrl(v.script_url) && /^https?:\/\//i.test(v.script_url)) {
      try {
        epFallback = new URL(v.script_url).origin + SDK_PATHS.verificationEvents;
      } catch (_) {}
    }
    return {
      brandId: v.brand_id || v.brandId || '',
      requestId: requestId,
      campaignId: v.campaign_id || v.campaignId || d.campaignId || '',
      creativeId: v.creative_id || v.creativeId || d.creativeId || '',
      vendors: vendors,
      scriptUrl: resolveOriginUrl(v.script_url || VERIFY_WRAPPER_PATH, endpoint),
      endpoint: resolveOriginUrl(epFallback, endpoint),
    };
  }

  function wrapSandboxDocument(html, width, height, requestId, docOpts) {
    var externalDsp = Boolean(docOpts && docOpts.externalDsp);
    var allowHttpLanding = Boolean(docOpts && docOpts.allowHttpLandingUrls);
    var fluidHeight = Boolean(docOpts && docOpts.fluidHeight);
    var responsiveFrame = Boolean(docOpts && docOpts.responsiveFrame);
    var autoplayVideo = Boolean(docOpts && docOpts.autoplayVideo);
    var videoStartMuted = !(docOpts && docOpts.videoStartMuted === false);
    var footerTheme = (docOpts && docOpts.footerTheme && typeof docOpts.footerTheme === 'object') ? docOpts.footerTheme : null;
    var posterUrl = sanitizeSafeHref((docOpts && docOpts.posterUrl) || '');
    var epStr = String((docOpts && docOpts.endpoint) || '');
    var isLocalLoopback =
      (typeof location !== 'undefined' && (location.hostname === '127.0.0.1' || location.hostname === 'localhost' || location.hostname === '[::1]')) ||
      /^http:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::|\/|$)/i.test(epStr);
    var loopbackMedia = isLocalLoopback ? ' http://127.0.0.1:* http://localhost:*' : '';
    var csp = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src https: data:" + loopbackMedia + "; media-src https: data: blob:" + loopbackMedia + "; connect-src 'none'; base-uri 'none'; form-action 'none'";
    var bridgeOrigin = typeof location !== 'undefined' && location.origin && location.origin !== 'null' ? location.origin : '*';
    var ridLit = JSON.stringify(String(requestId || ''));
    var extLit = externalDsp ? 'true' : 'false';
    var httpLandingLit = allowHttpLanding ? 'true' : 'false';
    var fluidLit = fluidHeight ? 'true' : 'false';
    var autoplayLit = autoplayVideo ? 'true' : 'false';
    var startMutedLit = videoStartMuted ? 'true' : 'false';
    var footerThemeLit = JSON.stringify(footerTheme || { bg: 'rgba(15,23,42,0.96)', text: '#f8fafc', accent: '#2563eb', ctaText: '#ffffff', font: 'system-ui,-apple-system,sans-serif', border: 'rgba(255,255,255,0.1)' });
    var posterLit = JSON.stringify(String(posterUrl || ''));
    var sanitizedHtml = stripInlineScripts(stripExternalScripts(html));
    var bridge =
      '<script>(function(){' +
      'var isExternal=' + extLit + ';' +
      'var allowHttpLanding=' + httpLandingLit + ';' +
      'var isFluid=' + fluidLit + ';' +
      'var autoVideo=' + autoplayLit + ';' +
      'var startMuted=' + startMutedLit + ';' +
      'var footerTheme=' + footerThemeLit + ';' +
      'var fallbackPoster=' + posterLit + ';' +
      'function post(msg){try{parent.postMessage(Object.assign({schema:"' + SANDBOX_MSG_SCHEMA + '",requestId:' + ridLit + ',ts:Date.now()},msg),"' + bridgeOrigin + '");}catch(e){}}' +
      'if(typeof window!=="undefined"){window.open=function(u){post({type:"adsos-sandbox-click",href:String(u||""),external:isExternal});return null;};}' +
      'document.addEventListener("click",function(ev){' +
      'var promoBtn=ev.target&&ev.target.closest?ev.target.closest("[data-adsos-promo-code]"):null;' +
      'if(promoBtn){ev.preventDefault();ev.stopPropagation();var code=promoBtn.getAttribute("data-adsos-promo-code")||"";' +
      'if(code){try{if(navigator&&navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(code).catch(function(){});}}catch(_){}' +
      'promoBtn.setAttribute("data-adsos-promo-copied","1");promoBtn.textContent="Copied: "+code+" ✓";' +
      'post({type:"adsos-sandbox-interaction",interaction:"promo_code_copy",promoCode:code});}return;}' +
      'var expBtn=ev.target&&ev.target.closest?ev.target.closest(".adsos-rm-expand-btn"):null;' +
      'if(expBtn){ev.preventDefault();ev.stopPropagation();var box=expBtn.closest("[data-adsos-template=expandable]");' +
      'if(box){var ch=parseInt(box.getAttribute("data-collapsed-height")||"90",10);var eh=parseInt(box.getAttribute("data-expanded-height")||"320",10);' +
      'var isExp=box.getAttribute("data-expanded")==="1";isExp=!isExp;box.setAttribute("data-expanded",isExp?"1":"0");' +
      'var nh=isExp?eh:ch;box.style.height=nh+"px";document.documentElement.style.height=nh+"px";document.body.style.height=nh+"px";' +
      'expBtn.textContent=isExp?"Collapse":"Expand";post({type:"adsos-sandbox-interaction",interaction:isExp?"expand":"collapse",height:nh});}return;}' +
      'var a=ev.target&&ev.target.closest?ev.target.closest("a"):null;if(!a)return;' +
      'var href=a.getAttribute("href")||"";' +
      'var extSchemeOk=allowHttpLanding?/^https?:\\/\\//i.test(href):/^https:\\/\\//i.test(href);' +
      'if(isExternal&&extSchemeOk){a.setAttribute("target","_blank");a.setAttribute("rel","noopener noreferrer");post({type:"adsos-sandbox-click",href:href,external:true});return;}' +
      'ev.preventDefault();ev.stopPropagation();' +
      'post({type:"adsos-sandbox-click",href:href});},true);' +
      'var carTrack=document.querySelector(".adsos-rm-carousel-track");' +
      'if(carTrack){var carSent=false;carTrack.addEventListener("scroll",function(){if(carSent)return;carSent=true;post({type:"adsos-sandbox-interaction",interaction:"carousel_slide"});},{passive:true});}' +
      // Upgrade server-rendered .adsos-dpa-grid into interactive scroll-snap DPA carousel & wire prev/next/dots
      'function initDpaCarousels(){' +
      'var srvGrids=document.querySelectorAll?document.querySelectorAll(".adsos-dpa-grid"):[];' +
      'for(var gi=0;gi<srvGrids.length;gi++){var g=srvGrids[gi];if(g.getAttribute("data-adsos-dpa-upgraded")==="1")continue;' +
      'g.setAttribute("data-adsos-dpa-upgraded","1");g.setAttribute("data-adsos-dpa-track","1");' +
      'g.style.display="flex";g.style.flexWrap="nowrap";g.style.overflowX="auto";g.style.scrollSnapType="x mandatory";g.style.scrollBehavior="smooth";g.style.gap="12px";g.style.padding="10px";g.style.scrollbarWidth="none";' +
      'var gCards=g.querySelectorAll(".adsos-dpa-card");for(var ci=0;ci<gCards.length;ci++){gCards[ci].style.flex="0 0 200px";gCards[ci].style.scrollSnapAlign="start";gCards[ci].style.borderRadius="12px";gCards[ci].style.boxShadow="0 2px 10px rgba(15,23,42,0.06)";}' +
      'if(gCards.length>1&&g.parentNode){var cw=document.createElement("div");cw.setAttribute("data-adsos-dpa-carousel","1");cw.style.cssText="position:relative;width:100%;box-sizing:border-box;";g.parentNode.insertBefore(cw,g);cw.appendChild(g);' +
      'var pB=document.createElement("button");pB.type="button";pB.setAttribute("data-adsos-dpa-prev","1");pB.textContent="‹";pB.style.cssText="position:absolute;left:6px;top:50%;transform:translateY(-50%);z-index:8;width:32px;height:32px;border-radius:999px;border:1px solid rgba(255,255,255,0.22);background:rgba(15,23,42,0.74);color:#fff;font-size:16px;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;";' +
      'var nB=document.createElement("button");nB.type="button";nB.setAttribute("data-adsos-dpa-next","1");nB.textContent="›";nB.style.cssText="position:absolute;right:6px;top:50%;transform:translateY(-50%);z-index:8;width:32px;height:32px;border-radius:999px;border:1px solid rgba(255,255,255,0.22);background:rgba(15,23,42,0.74);color:#fff;font-size:16px;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;";' +
      'cw.appendChild(pB);cw.appendChild(nB);}}' +
      'var carousels=document.querySelectorAll?document.querySelectorAll("[data-adsos-dpa-carousel=\\"1\\"]"):[];' +
      'for(var di=0;di<carousels.length;di++){(function(root){' +
      'var tr=root.querySelector("[data-adsos-dpa-track=\\"1\\"]");if(!tr)return;' +
      'var dots=root.querySelectorAll("[data-adsos-dpa-dot]");' +
      'function syncDots(idx){for(var k=0;k<dots.length;k++){dots[k].style.width=k===idx?"16px":"6px";dots[k].style.opacity=k===idx?"1":"0.45";}}' +
      'var prev=root.querySelector("[data-adsos-dpa-prev=\\"1\\"]");var next=root.querySelector("[data-adsos-dpa-next=\\"1\\"]");' +
      'if(prev)prev.addEventListener("click",function(e){e.preventDefault();e.stopPropagation();tr.scrollBy({left:-222,behavior:"smooth"});post({type:"adsos-sandbox-interaction",interaction:"dpa_carousel_prev"});});' +
      'if(next)next.addEventListener("click",function(e){e.preventDefault();e.stopPropagation();tr.scrollBy({left:222,behavior:"smooth"});post({type:"adsos-sandbox-interaction",interaction:"dpa_carousel_next"});});' +
      'for(var dk=0;dk<dots.length;dk++){(function(idx){dots[idx].addEventListener("click",function(e){e.preventDefault();e.stopPropagation();tr.scrollTo({left:idx*222,behavior:"smooth"});syncDots(idx);});})(dk);}' +
      'tr.addEventListener("scroll",function(){if(!dots.length)return;var idx=Math.max(0,Math.min(dots.length-1,Math.round(tr.scrollLeft/222)));syncDots(idx);},{passive:true});' +
      '})(carousels[di]);}}' +
      'initDpaCarousels();' +
      'var skin=document.querySelector("[data-adsos-template=skin_wallpaper]");' +
      'if(skin){post({type:"adsos-sandbox-interaction",interaction:"skin_wallpaper_apply",wallpaperImage:skin.getAttribute("data-wallpaper-image")||"",wallpaperColor:skin.getAttribute("data-wallpaper-color")||""});}' +
      'function postFluidHeight(){' +
      'if(!isFluid||!document.body)return;' +
      'var h=Math.ceil(Math.max(document.body.scrollHeight||0,(document.documentElement&&document.documentElement.scrollHeight)||0));' +
      'if(h>0)post({type:"adsos-sandbox-resize",height:h});}' +
      'if(isFluid&&typeof setTimeout==="function"){setTimeout(postFluidHeight,50);setTimeout(postFluidHeight,250);}' +
      // Teads-grade custom out-stream video skin: hides native <video controls>, mounts Ad countdown pill,
      // circular mute toggle, bottom progress bar, companion footer CTA pill, Post-Play End-Card + Replay,
      // and responds to parent IntersectionObserver visibility play/pause messages.
      'var enhancedVideos=[];' +
      'function fmtVidTime(sec){var s=Math.max(0,Math.ceil(Number(sec)||0));var m=Math.floor(s/60);var r=s%60;return m+":"+(r<10?"0":"")+r;}' +
      'function enhanceVideos(){' +
      'var vids=document.querySelectorAll?document.querySelectorAll("video"):[];' +
      'for(var vi=0;vi<vids.length;vi++){(function(v){' +
      'if(v.getAttribute("data-adsos-video-skinned")==="1")return;' +
      'if(fallbackPoster&&!v.getAttribute("poster"))v.setAttribute("poster",fallbackPoster);' +
      'if(!autoVideo)return;' +
      'v.setAttribute("data-adsos-video-skinned","1");' +
      'v.controls=false;v.removeAttribute("controls");' +
      'v.muted=startMuted;v.defaultMuted=startMuted;v.playsInline=true;v.loop=false;v.preload="auto";' +
      'if(startMuted){v.setAttribute("muted","");}else{v.removeAttribute("muted");}' +
      'v.setAttribute("playsinline","");v.setAttribute("autoplay","");v.removeAttribute("loop");' +
      'var vp=v.parentElement;' +
      'if(vp&&vp!==document.body){vp.style.display="flex";vp.style.flexDirection="column";vp.style.width="100%";vp.style.height="100%";vp.style.background="#0f172a";vp.style.overflow="hidden";}' +
      'var nextEl=v.nextElementSibling;' +
      'var stage=document.createElement("div");stage.setAttribute("data-adsos-video-stage","1");' +
      'stage.style.cssText="position:relative;flex:1 1 auto;min-height:0;width:100%;overflow:hidden;background:#0f172a;";' +
      'if(vp)vp.insertBefore(stage,v);' +
      'var effectivePoster=v.getAttribute("poster")||fallbackPoster||"";' +
      'var posterImg=null;' +
      'if(effectivePoster){posterImg=document.createElement("img");posterImg.setAttribute("data-adsos-video-poster","1");posterImg.src=effectivePoster;posterImg.alt="";posterImg.style.cssText="position:absolute;inset:0;width:100%;height:100%;object-fit:cover;pointer-events:none;z-index:1;display:block;";posterImg.addEventListener("error",function(){posterImg.setAttribute("data-adsos-poster-failed","1");posterImg.style.display="none";},{once:true});stage.appendChild(posterImg);v.__adsosPosterImg=posterImg;}' +
      'stage.appendChild(v);' +
      'v.style.cssText="position:relative;z-index:2;width:100%;height:100%;object-fit:cover;background:transparent;display:block;opacity:0;transition:opacity 0.16s ease;";' +
      'function hidePosterOnFrame(){if((v.readyState>=2&&v.videoWidth>0)||(v.currentTime>0&&v.videoWidth>0)){v.style.opacity="1";if(posterImg)posterImg.style.display="none";}}' +
      'v.addEventListener("loadeddata",hidePosterOnFrame);v.addEventListener("canplay",hidePosterOnFrame);v.addEventListener("playing",hidePosterOnFrame);v.addEventListener("timeupdate",hidePosterOnFrame);' +
      'var pill=document.createElement("div");pill.setAttribute("data-adsos-video-countdown","1");' +
      'pill.style.cssText="position:absolute;bottom:12px;left:12px;z-index:6;padding:3px 9px;border-radius:999px;background:rgba(15,23,42,0.74);backdrop-filter:blur(6px);border:1px solid rgba(255,255,255,0.16);color:#f8fafc;font:600 11px/1.3 system-ui,-apple-system,sans-serif;pointer-events:none;";' +
      'pill.textContent="Ad";stage.appendChild(pill);' +
      'var mBtn=document.createElement("button");mBtn.type="button";mBtn.setAttribute("data-adsos-video-mute","1");mBtn.setAttribute("aria-label","Toggle mute");' +
      'mBtn.style.cssText="position:absolute;bottom:12px;right:10px;z-index:7;width:30px;height:30px;border-radius:999px;border:1px solid rgba(255,255,255,0.22);background:rgba(15,23,42,0.78);backdrop-filter:blur(6px);color:#fff;font-size:13px;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;padding:0;box-shadow:0 2px 8px rgba(0,0,0,0.3);";' +
      'mBtn.textContent=startMuted?"🔇":"🔊";' +
      'mBtn.addEventListener("click",function(e){e.preventDefault();e.stopPropagation();v.muted=!v.muted;mBtn.textContent=v.muted?"🔇":"🔊";});' +
      'stage.appendChild(mBtn);' +
      'var pTrack=document.createElement("div");pTrack.style.cssText="position:absolute;left:0;right:0;bottom:0;height:3px;background:rgba(255,255,255,0.22);z-index:6;";' +
      'var pFill=document.createElement("div");pFill.setAttribute("data-adsos-video-progress","1");pFill.style.cssText="height:100%;width:0%;background:linear-gradient(90deg,"+footerTheme.accent+",#2563eb);transition:width 0.2s linear;";' +
      'pTrack.appendChild(pFill);stage.appendChild(pTrack);' +
      'var ctaHref="";var ctaText="Learn more";var titleText="";' +
      'if(nextEl){nextEl.setAttribute("data-adsos-video-footer","1");nextEl.style.cssText="flex:0 0 auto;display:flex;align-items:center;justify-content:space-between;gap:10px;padding:8px 12px;margin:0;width:100%;background:"+footerTheme.bg+";border-top:1px solid "+footerTheme.border+";color:"+footerTheme.text+";text-decoration:none;font:600 12px/1.3 "+footerTheme.font+";box-sizing:border-box;";' +
      'var na=nextEl.tagName==="A"?nextEl:(nextEl.querySelector&&nextEl.querySelector("a"));' +
      'if(na){ctaHref=na.getAttribute("href")||"";if(na!==nextEl){na.style.cssText="display:flex;align-items:center;justify-content:space-between;gap:10px;width:100%;color:"+footerTheme.text+";text-decoration:none;font:600 12px/1.3 "+footerTheme.font+";";}var tSpan=na.querySelector&&na.querySelector(".adsos-video-title");if(tSpan){titleText=tSpan.textContent||"";tSpan.style.cssText="flex:1 1 auto;min-width:0;color:"+footerTheme.text+";font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;";}var spans=na.querySelectorAll?na.querySelectorAll("span"):[];if(spans.length){var lastSp=spans[spans.length-1];ctaText=lastSp.textContent||ctaText;lastSp.style.cssText="flex:0 0 auto;max-width:42%;overflow:hidden;text-overflow:ellipsis;padding:5px 12px;border-radius:999px;background:"+footerTheme.accent+";color:"+footerTheme.ctaText+";font-size:11px;font-weight:700;text-decoration:none;white-space:nowrap;box-sizing:border-box;";}else{ctaText=na.textContent||ctaText;}}}' +
      'var endCard=document.createElement("div");endCard.setAttribute("data-adsos-video-endcard","1");endCard.setAttribute("data-adsos-endcard","1");' +
      'endCard.style.cssText="display:none;position:absolute;inset:0;z-index:8;flex-direction:column;align-items:center;justify-content:center;gap:12px;padding:16px;text-align:center;background:rgba(15,23,42,0.86);backdrop-filter:blur(10px);color:#f8fafc;font-family:"+footerTheme.font+";";' +
      'var ecTitle=document.createElement("div");ecTitle.style.cssText="font-size:15px;font-weight:700;max-width:90%;";ecTitle.textContent=titleText||"Sponsored Video";endCard.appendChild(ecTitle);' +
      'var ecRow=document.createElement("div");ecRow.style.cssText="display:flex;align-items:center;gap:10px;flex-wrap:wrap;justify-content:center;";' +
      'if(ctaHref){var ecA=document.createElement("a");ecA.href=ctaHref;ecA.target="_blank";ecA.rel="noopener noreferrer";ecA.textContent=ctaText+" →";ecA.style.cssText="padding:8px 16px;border-radius:999px;background:"+footerTheme.accent+";color:"+footerTheme.ctaText+";font-size:12px;font-weight:700;text-decoration:none;";ecRow.appendChild(ecA);}' +
      'var repBtn=document.createElement("button");repBtn.type="button";repBtn.setAttribute("data-adsos-video-replay","1");repBtn.textContent="↺ Replay";' +
      'repBtn.style.cssText="padding:8px 14px;border-radius:999px;border:1px solid rgba(255,255,255,0.28);background:rgba(255,255,255,0.12);color:#f8fafc;font-size:12px;font-weight:600;cursor:pointer;";' +
      'repBtn.addEventListener("click",function(e){e.preventDefault();e.stopPropagation();endCard.style.display="none";v.currentTime=0;try{var pr=v.play();if(pr&&pr.catch)pr.catch(function(){});}catch(_){}});' +
      'ecRow.appendChild(repBtn);endCard.appendChild(ecRow);stage.appendChild(endCard);' +
      'function syncVidUi(){var dur=isFinite(v.duration)&&v.duration>0?v.duration:0;var cur=isFinite(v.currentTime)?v.currentTime:0;' +
      'if(dur>0){pill.textContent="Ad · "+fmtVidTime(Math.max(0,dur-cur));pFill.style.width=Math.min(100,Math.max(0,(cur/dur)*100)).toFixed(1)+"%";}}' +
      'v.addEventListener("loadedmetadata",syncVidUi);v.addEventListener("timeupdate",syncVidUi);' +
      'v.addEventListener("ended",function(){pFill.style.width="100%";endCard.style.display="flex";});' +
      'enhancedVideos.push(v);' +
      'try{var pr=v.play();if(pr&&typeof pr.catch==="function"){pr.catch(function(){if(!v.muted){v.muted=true;mBtn.textContent="🔇";try{var pr2=v.play();if(pr2&&pr2.catch)pr2.catch(function(){});}catch(_){}}});}}catch(_){}' +
      '})(vids[vi]);}}' +
      'if(typeof window!=="undefined"&&typeof window.addEventListener==="function"){' +
      'window.addEventListener("message",function(ev){' +
      'if(ev&&ev.data&&ev.data.type==="adsos-video-visibility"){' +
      'for(var ei=0;ei<enhancedVideos.length;ei++){var evVid=enhancedVideos[ei];if(ev.data.visible){try{var pr=evVid.play();if(pr&&pr.catch)pr.catch(function(){});}catch(_){}}else{try{evVid.pause();}catch(_){}}}}});}' +
      'var renderDone=false,lastRenderMsg=null;' +
      'function reportRender(ok,reason,mode){' +
      'postFluidHeight();' +
      'if(!renderDone){renderDone=true;lastRenderMsg={type:"adsos-sandbox-render",__adsosSandboxRender:true,ok:Boolean(ok),reason:reason||"",mode:mode||""};}' +
      'if(lastRenderMsg)post(lastRenderMsg);}' +
      'if(typeof window!=="undefined"&&typeof window.addEventListener==="function"){' +
      'window.addEventListener("keydown",function(ev){if(ev&&(ev.key==="Escape"||ev.key==="Esc"||ev.keyCode===27)){post({type:"adsos-sandbox-escape"});}});' +
      'window.addEventListener("message",function(ev){' +
      'if(ev&&ev.data&&ev.data.type==="adsos-sandbox-render-ping"&&renderDone){postFluidHeight();post(lastRenderMsg);}});}' +
      'function checkImages(){' +
      'enhanceVideos();' +
      'var allImgs=document.querySelectorAll?document.querySelectorAll("img"):(document.images||[]);' +
      'var imgs=[];' +
      'for(var ai=0;ai<allImgs.length;ai++){var aIm=allImgs[ai];var isAux=aIm.getAttribute&&(aIm.getAttribute("data-adsos-video-poster")==="1"||aIm.getAttribute("data-adsos-avatar")==="1"||aIm.getAttribute("data-adsos-icon")==="1");if(isAux){if(aIm.complete&&aIm.naturalWidth===0){aIm.style.display="none";}else{aIm.addEventListener("error",function(){this.style.display="none";},{once:true});}}else{imgs.push(aIm);}}' +
      'var vids=document.querySelectorAll?document.querySelectorAll("video"):[];' +
      'var auds=document.querySelectorAll?document.querySelectorAll("audio"):[];' +
      'var bgUrls=[];' +
      'try{var bgEls=document.querySelectorAll?document.querySelectorAll("[style*=\\"background\\"]"):[];for(var bi=0;bi<bgEls.length;bi++){var bgS=(window.getComputedStyle?window.getComputedStyle(bgEls[bi]).backgroundImage:(bgEls[bi].style&&bgEls[bi].style.backgroundImage))||"";var bm=/url\\(["\']?([^"\')]+)["\']?\\)/i.exec(bgS);if(bm&&bm[1]&&!/^data:image\\/gif;base64,R0lGOD/i.test(bm[1]))bgUrls.push(bm[1]);}}catch(_){}' +
      'if((!imgs||imgs.length===0)&&(!vids||vids.length===0)&&(!auds||auds.length===0)&&bgUrls.length===0){' +
      'var dpaEmpty=Boolean(document.querySelector&&document.querySelector("[data-adsos-dpa-empty=\\"1\\"]"));' +
      'if(dpaEmpty){reportRender(false,"asset_empty_dpa","error");return;}' +
      'var bodyTxt=String((document.body&&document.body.textContent)||"").replace(/\\s+/g,"");' +
      'var hasVisualEl=Boolean(document.querySelector&&document.querySelector("svg,canvas,a,button,img,video,audio"));' +
      'if(!bodyTxt&&!hasVisualEl){reportRender(false,"asset_empty_html","error");return;}' +
      'if(document.readyState==="complete"||typeof window==="undefined"||typeof window.addEventListener!=="function"){reportRender(true,"","html");}' +
      'else{window.addEventListener("load",function(){reportRender(true,"","html");},{once:true});}' +
      'return;}' +
      'var pending=0,failed=false,failReason="asset_broken_image",renderMode="media";' +
      'function pruneBrokenDpaCard(im){' +
      'var card=im&&im.closest?im.closest("[data-adsos-dpa-card=\\"1\\"],.adsos-dpa-card"):null;' +
      'if(!card)return false;' +
      'var cRoot=card.closest?card.closest("[data-adsos-dpa-carousel=\\"1\\"],[data-adsos-dpa=\\"1\\"]"):null;' +
      'if(card.parentNode)card.parentNode.removeChild(card);' +
      'var rem=cRoot&&cRoot.querySelectorAll?cRoot.querySelectorAll("[data-adsos-dpa-card=\\"1\\"],.adsos-dpa-card").length:0;' +
      'if(cRoot&&rem<=1){var pn=cRoot.querySelectorAll("[data-adsos-dpa-prev=\\"1\\"],[data-adsos-dpa-next=\\"1\\"],[data-adsos-dpa-dots=\\"1\\"]");for(var pi=0;pi<pn.length;pi++)pn[pi].style.display="none";}' +
      'if(cRoot&&rem===0){cRoot.setAttribute("data-adsos-dpa-empty","1");cRoot.style.display="none";return "empty";}' +
      'postFluidHeight();return "pruned";}' +
      'for(var ii=0;ii<imgs.length;ii++){(function(im){' +
      'var rawSrc=(im.getAttribute&&(im.getAttribute("src")||im.getAttribute("srcset")))||im.src||"";' +
      'if(!String(rawSrc).trim()){var pr0=pruneBrokenDpaCard(im);if(pr0==="empty"){failed=true;failReason="asset_empty_dpa";}else if(!pr0){failed=true;}return;}' +
      'if(im.complete){if(!(im.naturalWidth>0)){var pr1=pruneBrokenDpaCard(im);if(pr1==="empty"){failed=true;failReason="asset_empty_dpa";}else if(!pr1){failed=true;}}return;}' +
      'pending++;' +
      'im.addEventListener("load",function(){' +
      'if(typeof im.naturalWidth==="number"&&im.naturalWidth===0){var pr2=pruneBrokenDpaCard(im);if(pr2==="pruned"){pending--;if(pending<=0)reportRender(true,"",renderMode);return;}reportRender(false,pr2==="empty"?"asset_empty_dpa":"asset_broken_image","error");return;}' +
      'postFluidHeight();pending--;if(pending<=0)reportRender(true,"",renderMode);},{once:true});' +
      'im.addEventListener("error",function(){var pr3=pruneBrokenDpaCard(im);if(pr3==="pruned"){pending--;if(pending<=0)reportRender(true,"",renderMode);return;}reportRender(false,pr3==="empty"?"asset_empty_dpa":"asset_broken_image","error");},{once:true});' +
      '})(imgs[ii]);}' +
      'for(var bui=0;bui<bgUrls.length;bui++){(function(u){' +
      'if(typeof Image!=="function")return;' +
      'pending++;var probe=new Image();' +
      'probe.addEventListener("load",function(){if(probe.naturalWidth>0){pending--;if(pending<=0)reportRender(true,"",renderMode);}else{reportRender(false,"asset_broken_bg_image","error");}},{once:true});' +
      'probe.addEventListener("error",function(){reportRender(false,"asset_broken_bg_image","error");},{once:true});' +
      'probe.src=u;' +
      '})(bgUrls[bui]);}' +
      'for(var aui=0;aui<auds.length;aui++){(function(au){' +
      'var aSrc=(au.getAttribute&&au.getAttribute("src"))||au.src||"";' +
      'if(!String(aSrc).trim()){failed=true;failReason="asset_broken_audio";return;}' +
      'if(typeof au.readyState==="number"&&au.readyState>=1&&!au.error)return;' +
      'if(au.error){failed=true;failReason="asset_broken_audio";return;}' +
      'pending++;var aSettled=false;' +
      'function aOk(){if(aSettled)return;aSettled=true;pending--;if(pending<=0)reportRender(true,"","audio");}' +
      'function aFail(){if(aSettled)return;aSettled=true;reportRender(false,"asset_broken_audio","error");}' +
      'au.addEventListener("loadedmetadata",aOk,{once:true});au.addEventListener("canplay",aOk,{once:true});au.addEventListener("error",aFail,{once:true});' +
      'setTimeout(function(){if(!aSettled){if(typeof au.readyState==="number"&&au.readyState>=1&&!au.error)aOk();else aFail();}},2500);' +
      '})(auds[aui]);}' +
      'for(var vi=0;vi<vids.length;vi++){(function(v){' +
      'var vSrc=(v.getAttribute&&v.getAttribute("src"))||v.src||"";' +
      'var pIm=v.__adsosPosterImg||null;' +
      'if(!String(vSrc).trim()&&!pIm){failed=true;failReason="asset_broken_video";return;}' +
      'if(typeof v.readyState==="number"&&v.readyState>=2&&v.videoWidth>0){v.style.opacity="1";if(pIm)pIm.style.display="none";return;}' +
      'pending++;var vSettled=false;' +
      'var pLoaded=Boolean(pIm&&pIm.complete&&pIm.naturalWidth>0&&pIm.getAttribute("data-adsos-poster-failed")!=="1");' +
      'var pFailed=Boolean(!pIm||pIm.getAttribute("data-adsos-poster-failed")==="1"||(pIm.complete&&!(pIm.naturalWidth>0)));' +
      'var vFailed=Boolean(!String(vSrc).trim()||v.error);' +
      'function vSuccess(modeVal){if(vSettled)return;vSettled=true;if(modeVal)renderMode=modeVal;pending--;if(pending<=0)reportRender(true,modeVal==="poster_only"?"video_error_poster_fallback":"",renderMode);}' +
      'function vFail(){if(vSettled)return;vSettled=true;reportRender(false,"asset_broken_video","error");}' +
      'function vEval(){if(vSettled)return;if(typeof v.readyState==="number"&&v.readyState>=2&&v.videoWidth>0){v.style.opacity="1";if(pIm)pIm.style.display="none";vSuccess("video");return;}if(vFailed){if(pLoaded){vSuccess("poster_only");}else if(pFailed){vFail();}}}' +
      'if(pIm&&!pIm.complete){' +
      'pIm.addEventListener("load",function(){if(pIm.naturalWidth>0){pLoaded=true;if(vFailed)vSuccess("poster_only");}else{pFailed=true;pIm.style.display="none";vEval();}},{once:true});' +
      'pIm.addEventListener("error",function(){pFailed=true;pIm.style.display="none";vEval();},{once:true});}' +
      'v.addEventListener("loadeddata",function(){if(v.videoWidth>0){v.style.opacity="1";if(pIm)pIm.style.display="none";vSuccess("video");}else{vEval();}},{once:true});' +
      'v.addEventListener("canplay",function(){if(v.videoWidth>0){v.style.opacity="1";if(pIm)pIm.style.display="none";vSuccess("video");}},{once:true});' +
      'v.addEventListener("error",function(){vFailed=true;v.style.opacity="0";vEval();},{once:true});' +
      'setTimeout(function(){if(vSettled)return;if(typeof v.readyState==="number"&&v.readyState>=2&&v.videoWidth>0){vSuccess("video");}else if(pLoaded){vSuccess("poster_only");}else{vFail();}},2500);' +
      'vEval();' +
      '})(vids[vi]);}' +
      'if(failed){reportRender(false,failReason,"error");}' +
      'else if(pending===0){reportRender(true,"",renderMode);}}' +
      'if(' + (Boolean(docOpts && docOpts.reducedMotion) ? 'true' : '(typeof window!=="undefined"&&typeof window.matchMedia==="function"&&window.matchMedia("(prefers-reduced-motion: reduce)").matches)') + '){' +
      'try{document.documentElement.setAttribute("data-adsos-reduced-motion","1");var rmNodes=document.querySelectorAll("[data-adsos-template]");for(var rmi=0;rmi<rmNodes.length;rmi++){rmNodes[rmi].setAttribute("data-adsos-reduced-motion","1");rmNodes[rmi].style.transition="none";rmNodes[rmi].style.animation="none";rmNodes[rmi].style.transform="none";rmNodes[rmi].style.backgroundAttachment="scroll";}}catch(_){}}' +
      'if(typeof window!=="undefined"&&typeof window.addEventListener==="function"){checkImages();}' +
      '})();<\/script>';
    var docDark = Boolean(docOpts && docOpts.darkMode);
    var docBg = sanitizeSafeCssColor((docOpts && docOpts.bgColor) || '') || (docDark ? '#0f172a' : 'transparent');
    var docText = sanitizeSafeCssColor((docOpts && docOpts.textColor) || '') || (docDark ? '#f8fafc' : '#0f172a');
    var docScheme = docDark ? 'dark' : 'light';
    var compactNativeNoScroll = Boolean(docOpts && docOpts.compactNativeNoScroll);
    var reducedMotionCss = '@media(prefers-reduced-motion:reduce){*,*::before,*::after{animation:none!important;transition:none!important;scroll-behavior:auto!important}[data-adsos-template],.adsos-dpa-slide:hover{transform:none!important;background-attachment:scroll!important}}';
    var docStyle = (compactNativeNoScroll
      ? ('html,body{margin:0;padding:0;width:100%;height:' + height + 'px;max-height:' + height + 'px;overflow:hidden;box-sizing:border-box;background:' + docBg + ';color:' + docText + ';color-scheme:' + docScheme + '}img{max-width:100%;height:auto}')
      : fluidHeight
        ? ('html,body{margin:0;padding:0;width:100%;height:auto;overflow:visible;box-sizing:border-box;background:' + docBg + ';color:' + docText + ';color-scheme:' + docScheme + '}img{max-width:100%;height:auto}')
        : responsiveFrame
          ? ('html,body{margin:0;padding:0;width:100%;height:100%;overflow:hidden;box-sizing:border-box;background:#0f172a;color:#f8fafc;color-scheme:dark}')
          : ('html,body{margin:0;padding:0;width:100%;height:100%;overflow:hidden;box-sizing:border-box;background:' + docBg + ';color:' + docText + ';color-scheme:' + docScheme + '}')) + reducedMotionCss;
    return (
      '<!DOCTYPE html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="' +
      csp +
      '"><base target="_blank"><style>' + docStyle + '</style></head><body>' +
      sanitizedHtml +
      bridge +
      '</body></html>'
    );
  }

  function buildBundleClickBridgeScript(clickTagUrl) {
    var safeTag = sanitizeSafeHref(clickTagUrl);
    var lit = JSON.stringify(safeTag || '');
    return (
      '<base target="_blank">' +
      '<script data-adsos-bundle-bridge="1">(function(){' +
      'if(window.__adsosBundleBridgeInstalled)return;' +
      'window.__adsosBundleBridgeInstalled=true;' +
      'var ct=' + lit + '||(typeof window.clickTag==="string"&&window.clickTag?window.clickTag:"");' +
      'var rid="";' +
      'try{if(window.name&&window.name.charAt(0)==="{"){var wn=JSON.parse(window.name);if(wn&&typeof wn==="object"){if(!ct&&typeof wn.clickTag==="string")ct=wn.clickTag;if(typeof wn.requestId==="string")rid=wn.requestId;}}}catch(_){}' +
      'try{var hp=new URLSearchParams((location.hash||"").replace(/^#/,""));if(!ct)ct=hp.get("adsos_click")||hp.get("clickTag")||"";if(!rid)rid=hp.get("rid")||hp.get("requestId")||"";}catch(_){}' +
      'try{var sp=new URLSearchParams(location.search||"");if(!ct)ct=sp.get("clickTag")||sp.get("adsos_click")||"";if(!rid)rid=sp.get("rid")||sp.get("requestId")||"";}catch(_){}' +
      'if(ct&&/^https?:\\/\\//i.test(ct)){window.clickTag=ct;window.CLICKTAG=ct;}' +
      'function isTrackedClickHref(u){return typeof u==="string"&&/\\/v1\\/(?:track\\/)?click(?:\\?|$)/i.test(u);}' +
      'function postClick(href){var raw=String(href||"");var chosen=isTrackedClickHref(raw)?raw:(window.clickTag||ct||raw);if(!chosen)return;try{parent.postMessage({schema:"' + SANDBOX_MSG_SCHEMA + '",type:"adsos:sandbox-click",requestId:rid,href:chosen,rawHref:raw,clickTag:window.clickTag||ct||"",ts:Date.now()},"*");}catch(e){}}' +
      'function postRenderReady(ok,reason){try{parent.postMessage({schema:"' + SANDBOX_MSG_SCHEMA + '",type:"adsos-sandbox-render",__adsosSandboxRender:true,requestId:rid,ok:Boolean(ok),reason:String(reason||""),mode:"bundle"},"*");}catch(_){}}' +
      'if(typeof window!=="undefined"&&typeof window.addEventListener==="function"){' +
      'window.addEventListener("keydown",function(ev){if(ev&&(ev.key==="Escape"||ev.key==="Esc"||ev.keyCode===27)){try{parent.postMessage({schema:"' + SANDBOX_MSG_SCHEMA + '",type:"adsos-sandbox-escape",requestId:rid},"*");}catch(_){}}});' +
      'window.addEventListener("load",function(){postRenderReady(true,"");},{once:true});' +
      'if(document.readyState==="complete"){setTimeout(function(){postRenderReady(true,"");},0);}}' +
      'window.adsosTriggerClick=postClick;' +
      'window.open=function(u){postClick(u||window.clickTag||ct);return null;};' +
      'document.addEventListener("click",function(ev){var a=ev.target&&ev.target.closest?ev.target.closest("a"):null;if(!a)return;var rawHref=a.getAttribute("href")||"";ev.preventDefault();ev.stopPropagation();postClick(rawHref||window.clickTag||ct);},true);' +
      '})();<\/script>'
    );
  }

  function isExternalDspDecision(decision, opts) {
    if (opts && opts.externalDsp) return true;
    if (!decision || typeof decision !== 'object') return false;
    if (decision.externalDsp === true || decision.isExternalDsp === true || decision.external_dsp === true) return true;
    var src = String(decision.source || decision.demandSource || decision.demand_source || '').toLowerCase();
    if (src && (src.indexOf('dsp') >= 0 || src.indexOf('openrtb') >= 0 || src.indexOf('prebid') >= 0 || src === 'rtb')) return true;
    if (decision.bidder || decision.dspId || decision.dsp_id) return true;
    return false;
  }

  function fireExternalClickBeacon(decision, endpoint, opts) {
    var o = opts || {};
    var clickUrl = (decision && (decision.clickRedirectUrl || decision.click_redirect_url || (decision.trackers && decision.trackers.click))) || '';
    if (!clickUrl && endpoint) {
      var rid = (decision && (decision.requestId || decision.request_id)) || '';
      clickUrl = buildEndpointUrl(endpoint, '/v1/track/click' + (rid ? '?rid=' + encodeURIComponent(rid) : ''));
    }
    if (!clickUrl) return false;
    try {
      var baseHref = (typeof location !== 'undefined' && location.href) ? location.href : (endpoint || 'https://adsos.invalid');
      var u = new URL(String(clickUrl), baseHref);
      if (/\/v1\/click$/.test(u.pathname || '')) {
        u.pathname = u.pathname.replace(/\/v1\/click$/, '/v1/track/click');
      }
      u.searchParams.set('redirect', '0');
      var beaconUrl = u.toString();
      var fetchFn = o.fetchImpl || (o.config && o.config.fetchImpl) || (typeof fetch === 'function' ? fetch : null);
      if (fetchFn) {
        void fetchFn(beaconUrl, { method: 'GET', keepalive: true });
        return true;
      }
      if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
        return navigator.sendBeacon(beaconUrl, '') === true;
      }
    } catch (_) {}
    return false;
  }

  var DEFAULT_TIMEOUT_MS = 8000;
  var DEFAULT_DOM_SAMPLE_RATE_BPS = 500;

  var probeScriptPromises = {};
  var probeSealSeq = 0;

  function hasLiveGRSeal() {
    return typeof globalThis !== 'undefined' &&
      Boolean(globalThis.GRSeal && typeof globalThis.GRSeal.sealIngestBody === 'function');
  }

  function detectProbeGlobal() {
    if (typeof globalThis === 'undefined') return null;
    return globalThis.GRSeal || globalThis.GR || globalThis.__gvDetect || globalThis.gvDetect || globalThis.AdsOSProbe || null;
  }

  function primeProbeBootGlobals(safeUrl, ctx) {
    if (!safeUrl || typeof globalThis === 'undefined') return null;
    try {
      var baseHref = (typeof location !== 'undefined' && location.href) ? location.href : 'https://localhost';
      var u = new URL(safeUrl, baseHref);
      var p = u.pathname || '';
      var basePath = p.replace(/\/gr(?:\.[a-z0-9._-]+)?\.js$/i, '').replace(/\/+$/, '');
      var base = (u.origin && u.origin !== 'null' ? u.origin : '') + basePath;
      var locOrigin = (typeof location !== 'undefined' && location.origin && location.origin !== 'null') ? location.origin : '';
      var isFirstPartyG5 = Boolean(locOrigin && u.origin === locOrigin && (basePath === '/g5' || basePath.indexOf('/g5/') === 0));
      var c = ctx || {};
      var siteId = String(c.siteId || c.site_id || u.searchParams.get('site_id') || u.searchParams.get('siteId') || '').trim();
      var grt = String(u.searchParams.get('grt') || u.searchParams.get('embed_token') || '').trim();
      var boot = (globalThis.__GR_BOOT__ && typeof globalThis.__GR_BOOT__ === 'object') ? globalThis.__GR_BOOT__ : {};
      if (!boot.apiBase && base) boot.apiBase = base;
      if (!boot.assetBase && base) boot.assetBase = base;
      if (!boot.gwBase && base) boot.gwBase = base;
      if (!boot.fe_load && !isFirstPartyG5) boot.fe_load = 'pv';
      if (!boot.pin_url) boot.pin_url = safeUrl;
      if (grt && !boot.embed_token) boot.embed_token = grt;
      if (siteId) {
        if (!boot.siteId) boot.siteId = siteId;
        if (!boot.site_id) boot.site_id = siteId;
        if (!globalThis.__GR_SITE_ID__) globalThis.__GR_SITE_ID__ = siteId;
      }
      globalThis.__GR_BOOT__ = boot;
      return { base: base, siteId: siteId, embedToken: grt };
    } catch (_) {
      return null;
    }
  }

  function loadProbeScript(scriptUrl, timeoutMs, ctx) {
    if (!scriptUrl || typeof document === 'undefined' || !document.head || typeof document.createElement !== 'function') {
      return Promise.resolve(null);
    }
    var safeUrl = sanitizeSafeHref(scriptUrl);
    if (!safeUrl) return Promise.resolve(null);
    var existing = detectProbeGlobal();
    if (existing) {
      return Promise.resolve(existing);
    }
    if (probeScriptPromises[safeUrl]) return probeScriptPromises[safeUrl];
    var ms = typeof timeoutMs === 'number' && timeoutMs > 0 ? timeoutMs : 2500;
    var primed = primeProbeBootGlobals(safeUrl, ctx);
    probeScriptPromises[safeUrl] = new Promise(function (resolve) {
      var settled = false;
      function done(val) {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(val || null);
      }
      var timer = setTimeout(function () { done(null); }, ms);
      try {
        var sc = document.createElement('script');
        sc.async = true;
        if (primed) {
          if (primed.siteId) {
            if (sc.dataset) sc.dataset.siteId = primed.siteId;
            if (typeof sc.setAttribute === 'function') sc.setAttribute('data-site-id', primed.siteId);
          }
          if (primed.base) {
            if (sc.dataset) {
              sc.dataset.endpoint = primed.base;
              sc.dataset.gwBase = primed.base;
            }
            if (typeof sc.setAttribute === 'function') {
              sc.setAttribute('data-endpoint', primed.base);
              sc.setAttribute('data-gw-base', primed.base);
            }
          }
        }
        sc.src = safeUrl;
        sc.onload = function () {
          done(detectProbeGlobal());
        };
        sc.onerror = function () { done(null); };
        document.head.appendChild(sc);
      } catch (_) {
        done(null);
      }
    });
    return probeScriptPromises[safeUrl];
  }

  function collectCompactProbeSnapshot() {
    var snap = {};
    var numOrNull = function (v) {
      return typeof v === 'number' && isFinite(v) ? v : null;
    };
    try {
      var iw = null;
      var ih = null;
      var ow = null;
      var oh = null;
      var dpr = 1;
      if (typeof window !== 'undefined') {
        if (typeof window.innerWidth === 'number' && isFinite(window.innerWidth)) {
          iw = window.innerWidth;
          snap.inner_width = iw;
        }
        if (typeof window.innerHeight === 'number' && isFinite(window.innerHeight)) {
          ih = window.innerHeight;
          snap.inner_height = ih;
        }
        if (typeof window.outerWidth === 'number' && isFinite(window.outerWidth)) {
          ow = window.outerWidth;
          snap.outer_width = ow;
        }
        if (typeof window.outerHeight === 'number' && isFinite(window.outerHeight)) {
          oh = window.outerHeight;
          snap.outer_height = oh;
        }
        if (ow !== null && oh !== null && iw !== null && ih !== null) {
          snap.outer_inner_delta_zero = ow > 0 && oh > 0 && Math.abs(ow - iw) < 0.5 && Math.abs(oh - ih) < 0.5;
        }
        if (typeof window.devicePixelRatio === 'number' && isFinite(window.devicePixelRatio)) {
          dpr = Math.round(window.devicePixelRatio * 100) / 100;
          snap.device_pixel_ratio = dpr;
        }
        var sx = typeof window.screenX === 'number' && isFinite(window.screenX) ? window.screenX : 0;
        var sy = typeof window.screenY === 'number' && isFinite(window.screenY) ? window.screenY : 0;
        snap.screen_x = sx;
        snap.screen_y = sy;
        if (window.screen) {
          var sw = numOrNull(window.screen.width);
          var sh = numOrNull(window.screen.height);
          var aw = numOrNull(window.screen.availWidth);
          var ah = numOrNull(window.screen.availHeight);
          var cd = numOrNull(window.screen.colorDepth);
          if (sw !== null) snap.screen_width = sw;
          if (sh !== null) snap.screen_height = sh;
          if (aw !== null) snap.screen_avail_width = aw;
          if (ah !== null) snap.screen_avail_height = ah;
          if (cd !== null) snap.color_depth = cd;
          var availEqScreen = sw !== null && sh !== null && aw !== null && ah !== null &&
            sw > 0 && sh > 0 && Math.abs(sw - aw) < 0.5 && Math.abs(sh - ah) < 0.5;
          snap.screen_depth_anomaly = Boolean(
            availEqScreen &&
            Math.abs(sx) < 0.5 &&
            Math.abs(sy) < 0.5 &&
            Math.abs(dpr - 1) < 0.01 &&
            (cd === null || cd <= 24)
          );
        }
      }
      var wdTampered = false;
      if (typeof navigator !== 'undefined') {
        snap.webdriver = Boolean(navigator.webdriver);
        try {
          var wdOwnDesc = Object.getOwnPropertyDescriptor(navigator, 'webdriver');
          var proto = Object.getPrototypeOf(navigator);
          var wdProtoDesc = proto ? Object.getOwnPropertyDescriptor(proto, 'webdriver') : null;
          wdTampered = Boolean(
            wdOwnDesc ||
            (wdProtoDesc && typeof wdProtoDesc.get === 'function' && /\[native code\]/.test(String(wdProtoDesc.get)) === false)
          );
        } catch (_) {}
        snap.webdriver_descriptor_tampered = wdTampered;
      }
      if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
        try {
          var canvas = document.createElement('canvas');
          var gl = canvas && (canvas.getContext('webgl2') || canvas.getContext('webgl') || canvas.getContext('experimental-webgl'));
          if (gl) {
            snap.webgl_unavailable = false;
            var dbg = gl.getExtension('WEBGL_debug_renderer_info');
            if (dbg) {
              var ren = gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL);
              var ven = gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL);
              if (typeof ren === 'string' && ren) {
                snap.webgl_unmasked_renderer = ren.slice(0, 128);
                snap.webgl_software_renderer = /SwiftShader|llvmpipe|Mesa OffScreen|softpipe|Basic Render Driver/i.test(ren);
              }
              if (typeof ven === 'string' && ven) {
                snap.webgl_unmasked_vendor = ven.slice(0, 96);
              }
            }
          } else {
            snap.webgl_unavailable = true;
          }
        } catch (_) {
          snap.webgl_unavailable = true;
        }
      }
      if (typeof window !== 'undefined' && window.speechSynthesis && typeof window.speechSynthesis.getVoices === 'function') {
        try {
          var voices = window.speechSynthesis.getVoices();
          if (Array.isArray(voices)) {
            snap.speech_voices_count = voices.length;
          }
        } catch (_) {}
      }
      // Lightweight stealth DevTools/CDP protocol side-channel check matching Rust bot.rs.
      try {
        var cdpProbe = false;
        if (typeof globalThis !== 'undefined' && globalThis.GRL1 && typeof globalThis.GRL1.detectStealthCdpIndicators === 'function') {
          var l1Cdp = globalThis.GRL1.detectStealthCdpIndicators();
          if (l1Cdp && typeof l1Cdp === 'object') {
            wdTampered = wdTampered || Boolean(l1Cdp.webdriver_descriptor_tampered);
            cdpProbe = Boolean(l1Cdp.cdp_stealth_detected || l1Cdp.cdp_error_stack_probe);
            snap.webdriver_descriptor_tampered = wdTampered;
          }
        } else {
          var probeErr = new Error();
          Object.defineProperty(probeErr, 'stack', {
            get: function () {
              cdpProbe = true;
              return '';
            },
          });
          if (typeof console !== 'undefined' && typeof console.debug === 'function') {
            console.debug(probeErr);
          }
        }
        if (typeof globalThis !== 'undefined' && (globalThis.cdc_adoQpoasnfa76pfcZLmcfl_Array || globalThis.cdc_adoQpoasnfa76pfcZLmcfl_Promise)) {
          cdpProbe = true;
        }
        snap.cdp_stealth_detected = Boolean(wdTampered || cdpProbe);
      } catch (_) {}
      if (typeof globalThis !== 'undefined' && globalThis.GRRpaMonitor) {
        try {
          var mon = globalThis.GRRpaMonitor;
          var rpa = typeof mon.snapshotKinematics === 'function'
            ? mon.snapshotKinematics()
            : (typeof mon.getSummary === 'function'
              ? mon.getSummary()
              : (typeof mon.snapshot === 'function' ? mon.snapshot() : null));
          if (rpa && typeof rpa === 'object') {
            snap.rpa_kinematics_v3 = {
              pointer_sample_count: typeof rpa.pointer_sample_count === 'number' && isFinite(rpa.pointer_sample_count) ? rpa.pointer_sample_count : 0,
              coalesced_zero_ratio: numOrNull(rpa.coalesced_zero_ratio),
              integer_coord_ratio: numOrNull(rpa.integer_coord_ratio),
              path_straightness: numOrNull(rpa.path_straightness),
              pointer_dt_cv: numOrNull(rpa.pointer_dt_cv),
              max_step_jump_px: numOrNull(rpa.max_step_jump_px),
              hover_to_click_ms: numOrNull(rpa.hover_to_click_ms),
              micro_tremor_rms: numOrNull(rpa.micro_tremor_rms),
              linear_segment_ratio: numOrNull(rpa.linear_segment_ratio),
              missing_pointermove_before_click: Boolean(rpa.missing_pointermove_before_click),
              click_hold_ms: numOrNull(rpa.click_hold_ms),
              untrusted_event_ratio: typeof rpa.untrusted_event_ratio === 'number' && isFinite(rpa.untrusted_event_ratio) ? rpa.untrusted_event_ratio : 0,
            };
          }
        } catch (_) {}
      }
    } catch (_) {}
    return snap;
  }

  function isProbeTelemetryAllowed(normalizedConsent, rawConsent, explicitConsent, cfgConsent) {
    if (typeof navigator !== 'undefined' && navigator.globalPrivacyControl === true) {
      return false;
    }
    var list = [normalizedConsent, rawConsent, explicitConsent, cfgConsent];
    for (var i = 0; i < list.length; i += 1) {
      var c = list[i];
      if (!c || typeof c !== 'object') continue;
      if (c.denied === true || c.withdrawn === true || c.gpc === true) return false;
      if (c.personalizationAllowed === false) return false;
      if (c.coppaChildDirected === true || c.coppa_child_directed === true || c.coppa === true) return false;
      if (typeof c.visitorAge === 'number' && c.visitorAge > 0 && c.visitorAge < 13) return false;
      var pm = String(c.privacyMode || c.privacy_mode || c.consentMode || c.consent_mode || c.state || '').toLowerCase();
      if (pm === 'contextual_only' || pm === 'denied' || pm === 'unknown' || pm === 'gpc' || pm === 'withdrawn') {
        return false;
      }
      if (typeof c.ccpa === 'string' && c.ccpa.length >= 3 && c.ccpa.charAt(2).toUpperCase() === 'Y') {
        return false;
      }
      if (c.consentModeV2 && typeof c.consentModeV2 === 'object') {
        if (c.consentModeV2.ad_personalization === 'denied' || c.consentModeV2.ad_user_data === 'denied' || c.consentModeV2.ad_storage === 'denied') {
          return false;
        }
      }
      var reg = String(c.region || '').toUpperCase();
      if (reg === 'PIPL' && (c.piplConsent === false || c.piplCrossBorderConsent === false)) {
        return false;
      }
    }
    var resolved = (normalizedConsent && typeof normalizedConsent === 'object')
      ? normalizedConsent
      : ((rawConsent && typeof rawConsent === 'object') ? rawConsent : null);
    if (resolved) {
      var rReg = String(resolved.region || '').toUpperCase();
      if (rReg === 'GDPR' && !resolved.tcf && (!Array.isArray(resolved.purposeConsents) || resolved.purposeConsents.length === 0)) {
        return false;
      }
    }
    return true;
  }

  async function collectProbeEvidence(config, ctx) {
    var c = ctx || {};
    var cfg = config || {};
    var fresh = Boolean(c.fresh || c.forceFresh);
    var probeSessionId = c.probeSessionId || c.probe_session_id || cfg.probeSessionId || cfg.probe_session_id || '';
    var sealedEvidence = c.sealedEvidence || c.sealed_evidence || cfg.sealedEvidence || cfg.sealed_evidence || '';
    if (!fresh && probeSessionId && sealedEvidence) {
      return { probe_session_id: String(probeSessionId), sealed_evidence: String(sealedEvidence) };
    }
    try {
      var supplied = null;
      if (typeof cfg.probeProvider === 'function') {
        supplied = await cfg.probeProvider(c);
      } else if (typeof globalThis !== 'undefined') {
        var hasDomProbeScript = false;
        try {
          if (typeof document !== 'undefined') {
            var domProbeNodes = typeof document.querySelectorAll === 'function'
              ? document.querySelectorAll('script[src*="gr.js"], script[src*="gr.loader"], script[data-gw-base], script[data-endpoint]')
              : (typeof document.querySelector === 'function'
                ? [document.querySelector('script[src*="gr.js"], script[src*="gr.loader"], script[data-gw-base], script[data-endpoint]')]
                : []);
            for (var dpi = 0; dpi < domProbeNodes.length; dpi += 1) {
              var domProbeEl = domProbeNodes[dpi];
              if (!domProbeEl || String(domProbeEl.tagName || '').toUpperCase() !== 'SCRIPT') continue;
              var domSrc = String((typeof domProbeEl.getAttribute === 'function' ? domProbeEl.getAttribute('src') : '') || domProbeEl.src || '');
              var domHasAdsosAttr = typeof domProbeEl.getAttribute === 'function' && Boolean(
                domProbeEl.getAttribute('data-adsos-zone') ||
                domProbeEl.getAttribute('data-adsos-site') ||
                domProbeEl.getAttribute('data-adsos-endpoint')
              );
              // Never mistake adsos.js's own <script data-endpoint="..."> tag for gr.js!
              if (/adsos(?:\.min)?\.js(?:[?#]|$)/i.test(domSrc) || domHasAdsosAttr) continue;
              var domGw = typeof domProbeEl.getAttribute === 'function' ? (domProbeEl.getAttribute('data-gw-base') || domProbeEl.getAttribute('data-endpoint') || '') : '';
              if (/gr\.(?:js|loader)/i.test(domSrc) || domGw) {
                hasDomProbeScript = true;
                break;
              }
            }
          }
        } catch (_) {}
        var bootExpected = Boolean(cfg.probeScriptUrl || globalThis.__GR_BOOT__ || globalThis.GRSeal || globalThis.GR || hasDomProbeScript);
        var isBillingEv = Boolean(c.batchKind || c.batch_kind) && String(c.batchKind || c.batch_kind) !== 'req';
        var defaultBudgetMs = isBillingEv ? (bootExpected ? 5000 : 1200) : (bootExpected ? 1800 : 600);
        var waitBudgetMs = Math.min(typeof cfg.probeTimeoutMs === 'number' && cfg.probeTimeoutMs > 0 ? cfg.probeTimeoutMs : defaultBudgetMs, isBillingEv ? 12000 : 2500);
        var deadline = Date.now() + waitBudgetMs;
        var grSeal = globalThis.GRSeal || null;
        var gr = globalThis.GR || null;
        var bridge = grSeal || gr || globalThis.__gvDetect || globalThis.gvDetect || globalThis.AdsOSProbe || null;
        if (!bridge && cfg.probeScriptUrl) {
          var probeInitCtx = {
            siteId: c.siteId || c.site_id || cfg.siteId || cfg.site_id || '',
            zoneId: c.zoneId || c.zone_id || cfg.zoneId || cfg.zone_id || '',
            brandId: c.brandId || c.brand_id || cfg.brandId || cfg.brand_id || '',
          };
          bridge = await loadProbeScript(cfg.probeScriptUrl, Math.max(1, deadline - Date.now()), probeInitCtx);
          grSeal = globalThis.GRSeal || null;
          gr = globalThis.GR || null;
        }
        // Wait within probeTimeoutMs while gr.loader / __GR_BOOT__ finishes defining GRSeal.
        while (!grSeal && bootExpected && Date.now() < deadline) {
          await new Promise(function (resolve) { setTimeout(resolve, Math.min(25, Math.max(1, deadline - Date.now()))); });
          grSeal = globalThis.GRSeal || null;
          gr = globalThis.GR || null;
        }
        // [P0-SDK-01] Optional runtime telemetry envelope bridge
        if (grSeal || gr) {
          var linkZone = c.zoneId || c.zone_id || cfg.zoneId || cfg.zone_id || '';
          var linkSite = c.siteId || c.site_id || cfg.siteId || cfg.site_id || '';
          var linkBrand = c.brandId || c.brand_id || cfg.brandId || cfg.brand_id || '';
          if (gr && typeof gr.setLinkFields === 'function') {
            try {
              gr.setLinkFields({ zone_id: linkZone, site_id: linkSite, brand_id: linkBrand });
            } catch (_) {}
          }
          if (grSeal && typeof grSeal.adoptFromGlobals === 'function') {
            try { grSeal.adoptFromGlobals(); } catch (_) {}
          }
          var resolveCurrentSid = function (hint) {
            return (grSeal && typeof grSeal.resolveSealSessionId === 'function' && grSeal.resolveSealSessionId(hint || '')) ||
              hint ||
              globalThis.__GR_SESSION_ID__ ||
              (globalThis.GRUploadQueue && globalThis.GRUploadQueue.cfg && globalThis.GRUploadQueue.cfg.session_id) ||
              '';
          };
          var sid = resolveCurrentSid('');
          if (grSeal && typeof grSeal.waitForGrant === 'function') {
            var grantWaitMs = Math.max(1, deadline - Date.now());
            var granted = false;
            try { granted = Boolean(await grSeal.waitForGrant(sid || '', grantWaitMs)); } catch (_) {}
            // gr.js waitForGrant('', ms) returns false immediately when require_sealed is not yet set
            // and session_id is not yet issued by /v1/open; poll within probeTimeoutMs while booting.
            while (!granted && bootExpected && Date.now() < deadline) {
              await new Promise(function (resolve) { setTimeout(resolve, Math.min(35, Math.max(1, deadline - Date.now()))); });
              if (typeof grSeal.adoptFromGlobals === 'function') {
                try { grSeal.adoptFromGlobals(); } catch (_) {}
              }
              sid = resolveCurrentSid(sid);
              var rawOk = typeof grSeal.grantRawValid === 'function' && grSeal.grantRawValid();
              var sidOk = Boolean(sid) && typeof grSeal.grantValid === 'function' && grSeal.grantValid(sid);
              if (rawOk || sidOk) {
                granted = true;
                break;
              }
              if (sid && Date.now() < deadline) {
                try {
                  granted = Boolean(await grSeal.waitForGrant(sid, Math.max(1, deadline - Date.now())));
                } catch (_) {}
                if (granted) break;
              }
            }
          }
          sid = resolveCurrentSid(sid);
          if (grSeal && typeof grSeal.sealIngestBody === 'function') {
            var rawKind = String(c.batchKind || c.batch_kind || '').replace(/[^a-zA-Z0-9_]/g, '').slice(0, 24);
            var batchId = String(c.batchId || c.batch_id || '');
            if (!batchId) {
              if (rawKind && rawKind !== 'req') {
                probeSealSeq += 1;
                batchId = 'B_adsos_' + rawKind + '_' + probeSealSeq;
              } else {
                batchId = 'B_adsos_req';
              }
            }
            for (var sealAttempt = 0; sealAttempt < 2; sealAttempt++) {
              try {
                if (sealAttempt > 0) {
                  await new Promise(function (resolve) { setTimeout(resolve, 350); });
                  if (typeof grSeal.adoptFromGlobals === 'function') {
                    try { grSeal.adoptFromGlobals(); } catch (_) {}
                  }
                  sid = resolveCurrentSid(sid);
                }
                var snap = collectCompactProbeSnapshot();
                var sealFields = Object.assign({
                  zone_id: linkZone,
                  site_id: linkSite,
                  brand_id: linkBrand,
                  ts_ms: Date.now(),
                }, snap);
                var env = await grSeal.sealIngestBody({
                  session_id: sid,
                  batch_id: batchId,
                  payload: {
                    fields: sealFields,
                  },
                });
                if (env) {
                  var envSession = (env && typeof env === 'object' && (env.session_id || env.sessionId)) || sid || '';
                  var sealedStr = typeof env === 'string' ? env : JSON.stringify(env);
                  if (sealedStr) {
                    return {
                      probe_session_id: String(envSession || probeSessionId || ''),
                      sealed_evidence: sealedStr,
                    };
                  }
                }
              } catch (_) {}
            }
          }
          if (sid) {
            probeSessionId = probeSessionId || String(sid);
          }
        }
        var legacyBridge = globalThis.__gvDetect || globalThis.gvDetect || globalThis.AdsOSProbe || null;
        if (legacyBridge && typeof legacyBridge.getEvidence === 'function') {
          supplied = await legacyBridge.getEvidence();
        } else if (legacyBridge && typeof legacyBridge.collect === 'function') {
          supplied = await legacyBridge.collect();
        } else if (legacyBridge && typeof legacyBridge === 'object') {
          supplied = legacyBridge;
        }
      }
      if (supplied && typeof supplied === 'object') {
        probeSessionId = probeSessionId || supplied.probe_session_id || supplied.probeSessionId || supplied.session_id || supplied.sessionId || '';
        sealedEvidence = sealedEvidence || supplied.sealed_evidence || supplied.sealedEvidence || supplied.evidence || '';
      }
    } catch (_) {
      // Probe bridge failure must never break ad request flow; server enforces antifraud policy.
    }
    return {
      probe_session_id: String(probeSessionId || ''),
      sealed_evidence: String(sealedEvidence || ''),
    };
  }

  function shouldSampleDom(requestId, rateBps) {
    var rate = typeof rateBps === 'number' && !isNaN(rateBps) ? Math.floor(rateBps) : DEFAULT_DOM_SAMPLE_RATE_BPS;
    if (rate <= 0) return false;
    if (rate >= 10000) return true;
    var s = String(requestId || '');
    if (!s) return Math.floor(Math.random() * 10000) < rate;
    // Deterministic FNV-1a 32-bit hash modulo 10000
    var h = 2166136261;
    for (var i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619) >>> 0;
    }
    return (h % 10000) < rate;
  }

  function measureIframeDepth() {
    if (typeof window === 'undefined') return 0;
    var depth = 0;
    var cur = window;
    try {
      while (cur && cur.parent && cur.parent !== cur && depth < 10) {
        depth++;
        cur = cur.parent;
      }
    } catch (_) {
      if (depth === 0) depth = 1;
    }
    return depth;
  }

  function collectDomSampleDiagnostics(slotEl, opts) {
    var o = opts || {};
    var rect = { width: 0, height: 0, left: 0, top: 0 };
    if (slotEl && typeof slotEl.getBoundingClientRect === 'function') {
      try {
        var r = slotEl.getBoundingClientRect();
        if (r) {
          rect.width = Math.max(0, Math.round(r.width || 0));
          rect.height = Math.max(0, Math.round(r.height || 0));
          rect.left = Math.round(r.left || r.x || 0);
          rect.top = Math.round(r.top || r.y || 0);
        }
      } catch (_) {}
    } else if (o.width || o.height) {
      rect.width = Math.max(0, Math.round(o.width || 0));
      rect.height = Math.max(0, Math.round(o.height || 0));
    }
    var docHidden = typeof document !== 'undefined' && (document.hidden === true || document.visibilityState === 'hidden');
    var visState = typeof document !== 'undefined' && document.visibilityState ? String(document.visibilityState) : (docHidden ? 'hidden' : 'visible');
    var cssHidden = false;
    try {
      if (slotEl && typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
        var cs = window.getComputedStyle(slotEl);
        if (cs && (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity || '1') === 0)) {
          cssHidden = true;
        }
      } else if (slotEl && slotEl.style && (slotEl.style.display === 'none' || slotEl.style.visibility === 'hidden')) {
        cssHidden = true;
      }
    } catch (_) {}
    var iframeDepth = typeof o.iframeDepth === 'number' ? Math.max(0, Math.floor(o.iframeDepth)) : measureIframeDepth();
    var stackedOccluded = iframeDepth >= 3;
    if (!stackedOccluded && slotEl && typeof document !== 'undefined' && typeof document.elementFromPoint === 'function' && rect.width > 0 && rect.height > 0) {
      try {
        var vw = typeof window !== 'undefined' && typeof window.innerWidth === 'number' && window.innerWidth > 0 ? window.innerWidth : 0;
        var vh = typeof window !== 'undefined' && typeof window.innerHeight === 'number' && window.innerHeight > 0 ? window.innerHeight : 0;
        var pts = [
          [rect.left + rect.width * 0.5, rect.top + rect.height * 0.5],
          [rect.left + rect.width * 0.25, rect.top + rect.height * 0.25],
          [rect.left + rect.width * 0.75, rect.top + rect.height * 0.25],
          [rect.left + rect.width * 0.25, rect.top + rect.height * 0.75],
          [rect.left + rect.width * 0.75, rect.top + rect.height * 0.75],
        ];
        var sampled = 0;
        var occludedPts = 0;
        for (var pi = 0; pi < pts.length; pi++) {
          var px = pts[pi][0];
          var py = pts[pi][1];
          if (vw > 0 && vh > 0 && (px < 0 || py < 0 || px >= vw || py >= vh)) {
            continue;
          }
          sampled++;
          var topEl = document.elementFromPoint(px, py);
          var isSelfOrDescendant = !topEl || topEl === slotEl || (typeof slotEl.contains === 'function' && slotEl.contains(topEl));
          var isAncestor = Boolean(topEl && typeof topEl.contains === 'function' && topEl.contains(slotEl));
          if (!isSelfOrDescendant && !isAncestor) {
            occludedPts++;
          }
        }
        if (sampled > 0 && occludedPts >= Math.ceil(sampled / 2)) {
          stackedOccluded = true;
        }
      } catch (_) {}
    }
    var slotsOnPage = 1;
    if (typeof document !== 'undefined' && typeof document.querySelectorAll === 'function') {
      try {
        var found = document.querySelectorAll('[data-adsos-zone],[data-zone]');
        if (found && found.length > 0) slotsOnPage = found.length;
      } catch (_) {}
    }
    var refreshIntervalSec = typeof o.refreshIntervalSec === 'number' && o.refreshIntervalSec >= 0 ? Math.floor(o.refreshIntervalSec) : 0;
    var domSample = {
      width: rect.width,
      height: rect.height,
      x: rect.left,
      y: rect.top,
      hidden: Boolean(docHidden || cssHidden || (rect.width === 0 && rect.height === 0 && slotEl && typeof slotEl.getBoundingClientRect === 'function')),
      stacked_occluded: Boolean(stackedOccluded),
      slots_on_page: slotsOnPage,
      refresh_interval_sec: refreshIntervalSec,
    };
    return {
      dom_sample: domSample,
      iframe_depth: iframeDepth,
      document_hidden: Boolean(docHidden),
      visibility_state: visState,
    };
  }

  function collectDomSample(slotEl, opts) {
    return collectDomSampleDiagnostics(slotEl, opts).dom_sample;
  }

  function readCookieValue(name) {
    try {
      if (typeof document === 'undefined' || typeof document.cookie !== 'string' || !document.cookie) return '';
      var prefix = String(name) + '=';
      var parts = document.cookie.split(';');
      for (var i = 0; i < parts.length; i++) {
        var part = parts[i].trim();
        if (part.indexOf(prefix) === 0) {
          return decodeURIComponent(part.slice(prefix.length));
        }
      }
    } catch (_) {}
    return '';
  }

  function isRetargetingAllowed(consent) {
    if (!consent || typeof consent !== 'object') return true;
    if (
      consent.privacyMode === 'contextual_only' ||
      consent.privacy_mode === 'contextual_only' ||
      consent.consentMode === 'contextual_only' ||
      consent.consent_mode === 'contextual_only'
    ) return false;
    if (consent.coppaChildDirected === true || consent.coppa_child_directed === true || consent.coppa === true) return false;
    if (typeof consent.visitorAge === 'number' && consent.visitorAge > 0 && consent.visitorAge < 13) return false;
    if (consent.denied === true || consent.withdrawn === true || consent.gpc === true) return false;
    if (typeof consent.ccpa === 'string' && consent.ccpa.length >= 3 && consent.ccpa.charAt(2).toUpperCase() === 'Y') return false;
    if (consent.consentModeV2 && typeof consent.consentModeV2 === 'object') {
      if (consent.consentModeV2.ad_personalization === 'denied' || consent.consentModeV2.ad_user_data === 'denied') {
        return false;
      }
    }
    if (String(consent.region || '').toUpperCase() === 'PIPL') {
      if (consent.piplConsent === false || consent.piplCrossBorderConsent === false) return false;
    }
    return true;
  }

  function readRetargetingVisitorId(config, ctx, normalizedConsent, rawConsent) {
    var c = ctx || {};
    var cfg = config || {};
    if (!isRetargetingAllowed(normalizedConsent) || !isRetargetingAllowed(rawConsent) || !isRetargetingAllowed(c.consent) || !isRetargetingAllowed(cfg.consent)) return '';
    var explicit = c.visitorId || c.visitor_id || cfg.visitorId || cfg.visitor_id || '';
    if (explicit) return String(explicit);
    try {
      if (typeof globalThis !== 'undefined') {
        if (typeof globalThis.__adsosRtVid === 'string' && globalThis.__adsosRtVid) {
          return globalThis.__adsosRtVid;
        }
        if (globalThis.AdsOSRT && typeof globalThis.AdsOSRT.getVisitorId === 'function') {
          var fromRt = globalThis.AdsOSRT.getVisitorId();
          if (fromRt) return String(fromRt);
        }
      }
    } catch (_) {}
    var fromCookie = readCookieValue('adsos_rt_vid');
    if (fromCookie) return fromCookie;
    try {
      if (typeof localStorage !== 'undefined') {
        var fromLs = localStorage.getItem('adsos_rt_vid');
        if (fromLs) return String(fromLs);
      }
    } catch (_) {}
    return '';
  }

  async function collectCmpConsent(explicitConsent, opts) {
    var o = opts || {};
    var merged = {};
    var receiptId = '';
    var timeoutMs = typeof o.cmpTimeoutMs === 'number' && o.cmpTimeoutMs > 0 ? o.cmpTimeoutMs : 250;

    if (o.cachedCmp && typeof o.cachedCmp === 'object') {
      if (o.cachedCmp.consent && typeof o.cachedCmp.consent === 'object') {
        Object.assign(merged, o.cachedCmp.consent);
      }
      if (o.cachedCmp.receipt_id || o.cachedCmp.receiptId) {
        receiptId = String(o.cachedCmp.receipt_id || o.cachedCmp.receiptId);
      }
    }

    if (typeof globalThis !== 'undefined') {
      var cmpApi = globalThis.AdsOSCMP || globalThis.AdsosCMP || null;
      if (cmpApi) {
        try {
          if (typeof cmpApi.getConsentPayload === 'function') {
            var cp = cmpApi.getConsentPayload();
            if (cp && typeof cp === 'object') {
              if (cp.consent && typeof cp.consent === 'object') Object.assign(merged, cp.consent);
              if (cp.receipt_id || cp.receiptId) receiptId = String(cp.receipt_id || cp.receiptId);
              if (cp.consent_mode && !merged.consentMode) merged.consentMode = cp.consent_mode;
            }
          } else if (typeof cmpApi.getConsent === 'function') {
            var cc = cmpApi.getConsent();
            if (cc && typeof cc === 'object') Object.assign(merged, cc);
          }
          if (!receiptId && typeof cmpApi.getReceiptId === 'function') {
            receiptId = String(cmpApi.getReceiptId() || '');
          }
        } catch (_) {}
      }

      if (!merged.tcf && typeof globalThis.__tcfapi === 'function') {
        try {
          var tcData = await new Promise(function (resolve) {
            var done = false;
            var t = setTimeout(function () { if (!done) { done = true; resolve(null); } }, timeoutMs);
            try {
              globalThis.__tcfapi('getTCData', 2, function (data, ok) {
                if (done) return;
                done = true;
                clearTimeout(t);
                resolve(ok !== false ? data : null);
              });
            } catch (_) {
              if (!done) { done = true; clearTimeout(t); resolve(null); }
            }
          });
          if (tcData && typeof tcData === 'object') {
            if (tcData.tcString) merged.tcf = String(tcData.tcString);
            if (tcData.gdprApplies === true && (!merged.region || merged.region === 'NONE')) {
              merged.region = 'GDPR';
            }
            if (tcData.purpose && tcData.purpose.consents && typeof tcData.purpose.consents === 'object' && !merged.purposeConsents) {
              var granted = [];
              Object.keys(tcData.purpose.consents).forEach(function (k) {
                if (tcData.purpose.consents[k] === true) granted.push(String(k));
              });
              if (granted.length) merged.purposeConsents = granted;
            }
          }
        } catch (_) {}
      }

      if (!merged.gpp && typeof globalThis.__gpp === 'function') {
        try {
          var gppData = await new Promise(function (resolve) {
            var done = false;
            var t = setTimeout(function () { if (!done) { done = true; resolve(null); } }, timeoutMs);
            try {
              globalThis.__gpp('getGPPData', function (data, ok) {
                if (done) return;
                done = true;
                clearTimeout(t);
                resolve(ok !== false ? data : null);
              });
            } catch (_) {
              if (!done) { done = true; clearTimeout(t); resolve(null); }
            }
          });
          if (gppData && typeof gppData === 'object') {
            var gppStr = gppData.gppString ? String(gppData.gppString).trim() : '';
            var validSids = Array.isArray(gppData.applicableSections)
              ? gppData.applicableSections.map(Number).filter(function (n) { return Number.isFinite(n) && n > 0; })
              : [];
            if (gppStr) {
              merged.gpp = gppStr;
              if (validSids.length) {
                merged.gppSid = validSids.join(',');
              }
              if (!merged.region || merged.region === 'NONE') {
                merged.region = 'GPP';
              }
            }
          }
        } catch (_) {}
      }
    }

    if (explicitConsent && typeof explicitConsent === 'object') {
      Object.assign(merged, explicitConsent);
      if (explicitConsent.cmp_receipt_id || explicitConsent.cmpReceiptId || explicitConsent.receipt_id) {
        receiptId = String(explicitConsent.cmp_receipt_id || explicitConsent.cmpReceiptId || explicitConsent.receipt_id);
      }
    }

    var normalized = normalizeConsent(merged);
    return { consent: normalized, rawConsent: merged, receiptId: receiptId };
  }

  function createBrowserTransport(endpoint, options) {
    if (!endpoint) throw new Error('endpoint is required');
    var fetchImpl = (options && options.fetchImpl) || (typeof fetch === 'function' ? fetch : null);
    var keepalive = Boolean(!options || options.keepalive !== false);
    var defaultTimeoutMs = options && typeof options.timeoutMs === 'number' && options.timeoutMs > 0
      ? options.timeoutMs
      : DEFAULT_TIMEOUT_MS;

    return async function send(path, payload, method, reqOptions) {
      if (!fetchImpl) return { ok: false, error: 'fetch_unavailable' };
      var url = /^https?:\/\//i.test(String(path || '')) ? path : buildEndpointUrl(endpoint, path);
      var httpMethod = method || (payload === undefined ? 'GET' : 'POST');
      var timeoutMs = reqOptions && typeof reqOptions.timeoutMs === 'number' && reqOptions.timeoutMs > 0
        ? reqOptions.timeoutMs
        : defaultTimeoutMs;
      var headers = Object.assign({}, (reqOptions && reqOptions.headers) || {});
      var init = {
        method: httpMethod,
        headers: headers,
        keepalive: keepalive,
      };
      if (payload !== undefined && httpMethod !== 'GET') {
        init.headers['content-type'] = 'application/json';
        init.body = JSON.stringify(payload);
      }

      var controller = typeof AbortController === 'function' ? new AbortController() : null;
      var timer = null;
      if (controller && timeoutMs > 0) {
        init.signal = controller.signal;
        timer = setTimeout(function () {
          try {
            controller.abort();
          } catch (_) {
            // ignore abort error
          }
        }, timeoutMs);
      }

      try {
        var resp = await fetchImpl(url, init);
        if (resp.status === 204) {
          return { ok: true, status: 204, noFill: true, data: null };
        }
        var text = await resp.text();
        var data = null;
        if (text) {
          try {
            data = JSON.parse(text);
          } catch (_) {
            data = text;
          }
        }
        return {
          ok: resp.ok,
          status: resp.status,
          data: data,
          error: resp.ok ? undefined : 'http_' + resp.status,
        };
      } catch (err) {
        var isAbort = err && (err.name === 'AbortError' || (controller && controller.signal && controller.signal.aborted));
        return {
          ok: false,
          status: 0,
          data: null,
          error: isAbort ? 'timeout' : 'network_error',
        };
      } finally {
        if (timer) clearTimeout(timer);
      }
    };
  }

  function parseProofFromUrl(trackerUrl) {
    try {
      var u = new URL(trackerUrl, 'https://adsos.invalid');
      return {
        rid: u.searchParams.get('rid') || '',
        exp: u.searchParams.get('exp') || '',
        sig: u.searchParams.get('sig') || '',
      };
    } catch (_) {
      return { rid: '', exp: '', sig: '' };
    }
  }

  var verifyScriptPromises = {};

  function loadVerifyWrapperScript(scriptUrl) {
    if (typeof globalThis !== 'undefined' && globalThis.AdsOSVerify && typeof globalThis.AdsOSVerify.observeElementVerification === 'function') {
      return Promise.resolve(globalThis.AdsOSVerify);
    }
    if (!scriptUrl || typeof document === 'undefined' || !document.head || typeof document.createElement !== 'function') {
      return Promise.resolve(null);
    }
    if (verifyScriptPromises[scriptUrl]) return verifyScriptPromises[scriptUrl];
    verifyScriptPromises[scriptUrl] = new Promise(function (resolve) {
      var sc = document.createElement('script');
      sc.async = true;
      sc.src = scriptUrl;
      sc.onload = function () {
        resolve((typeof globalThis !== 'undefined' && globalThis.AdsOSVerify) ? globalThis.AdsOSVerify : null);
      };
      sc.onerror = function () {
        resolve(null);
      };
      document.head.appendChild(sc);
    });
    return verifyScriptPromises[scriptUrl];
  }

  function observeVerificationFallback(targetEl, vcfg) {
    if (!targetEl || !vcfg || !vcfg.endpoint || !vcfg.requestId) return function () {};
    if (typeof fetch !== 'function') return function () {};
    var sent = false;
    function sendAll(viewable, viewTimeMs, measurable, viewState) {
      if (sent) return;
      sent = true;
      var isMeasurable = Boolean(measurable);
      var isViewable = isMeasurable && Boolean(viewable);
      var state = viewState || (isMeasurable ? (isViewable ? 'viewable' : 'not_viewable') : 'unobservable');
      vcfg.vendors.forEach(function (vendor) {
        try {
          void fetch(vcfg.endpoint, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            keepalive: true,
            body: JSON.stringify({
              brand_id: vcfg.brandId || '',
              request_id: vcfg.requestId || '',
              campaign_id: vcfg.campaignId || '',
              creative_id: vcfg.creativeId || '',
              vendor: vendor,
              viewable: isViewable,
              measurable: isMeasurable,
              viewability_state: state,
              status: state,
              view_time_ms: isMeasurable ? Math.max(0, Math.round(viewTimeMs || 0)) : 0,
              brand_safe: null,
              brand_safety: 'unverified',
              invalid_traffic: Boolean(typeof navigator !== 'undefined' && navigator.webdriver),
            }),
          });
        } catch (_) {}
      });
    }
    if (typeof IntersectionObserver === 'undefined') {
      sendAll(false, 0, false, 'unobservable');
      return function () {};
    }
    var obs = observeContinuousViewability(targetEl, {
      onViewable: function (_ratioBps, elapsedMs) {
        sendAll(true, elapsedMs, true, 'viewable');
      },
    }, { threshold: 0.5, minVisibleMs: 1000, clockMarginMs: 0 });
    return function () {
      if (obs && typeof obs.disconnect === 'function') obs.disconnect();
    };
  }

  function attachParentVerification(targetEl, decision, endpoint) {
    if (!targetEl || typeof document === 'undefined') return function () {};
    var vcfg = resolveVerificationConfig(decision, endpoint);
    if (!vcfg) return function () {};
    var cancelled = false;
    var cleanup = null;
    void loadVerifyWrapperScript(vcfg.scriptUrl).then(function (api) {
      if (cancelled) return;
      if (api && typeof api.observeElementVerification === 'function') {
        cleanup = api.observeElementVerification(targetEl, {
          endpoint: vcfg.endpoint,
          brandId: vcfg.brandId,
          requestId: vcfg.requestId,
          campaignId: vcfg.campaignId,
          creativeId: vcfg.creativeId,
          vendors: vcfg.vendors,
        });
      } else {
        cleanup = observeVerificationFallback(targetEl, vcfg);
      }
    });
    return function () {
      cancelled = true;
      if (typeof cleanup === 'function') cleanup();
    };
  }

  function isAllowedSandboxClickTarget(href, decision, endpoint, opts) {
    if (!href) return { ok: false, url: '' };
    try {
      var baseHref = (typeof location !== 'undefined' && location.href) ? location.href : (endpoint || 'https://adsos.invalid');
      var target = new URL(String(href), baseHref);
      if (target.protocol !== 'https:' && target.protocol !== 'http:') {
        return { ok: false, url: '' };
      }
      var p = target.pathname || '';
      var rawPathParam = target.searchParams ? (target.searchParams.get('path') || '') : '';
      var cleanPathParam = rawPathParam.split('?')[0];
      var pathAllowed = false;

      var clickTracker = decision && decision.trackers && decision.trackers.click ? String(decision.trackers.click) : '';
      if (clickTracker) {
        try {
          var ct = new URL(clickTracker, baseHref);
          if ((ct.protocol === 'https:' || ct.protocol === 'http:') && target.origin === ct.origin && p === ct.pathname) {
            if (ct.searchParams && ct.searchParams.has('path')) {
              var ctPath = (ct.searchParams.get('path') || '').split('?')[0];
              if (cleanPathParam === ctPath) pathAllowed = true;
            } else {
              pathAllowed = true;
            }
          }
        } catch (_) {}
      }

      if (!pathAllowed && endpoint) {
        try {
          var epUrl = new URL(String(endpoint), baseHref);
          if ((epUrl.protocol === 'https:' || epUrl.protocol === 'http:') && target.origin === epUrl.origin) {
            var epHasPathParam = epUrl.searchParams && epUrl.searchParams.has('path');
            if (epHasPathParam) {
              if (p === epUrl.pathname && (cleanPathParam === '/v1/click' || cleanPathParam === '/v1/track/click')) {
                var allMatch = true;
                epUrl.searchParams.forEach(function (val, key) {
                  if (key === 'path') return;
                  if (target.searchParams.get(key) !== val) allMatch = false;
                });
                if (allMatch) pathAllowed = true;
              }
            } else {
              var epBasePath = (epUrl.pathname || '').replace(/\/+$/, '');
              if (p === epBasePath + '/v1/click' || p === epBasePath + '/v1/track/click') {
                pathAllowed = true;
              } else if (p === (epUrl.pathname || '/') && target.searchParams.get('adsos_proxy') === '1' && (cleanPathParam === '/v1/click' || cleanPathParam === '/v1/track/click')) {
                pathAllowed = true;
              }
            }
          }
        } catch (_) {}
      }

      if (!pathAllowed) {
        var directOrigins = [];
        if (decision) {
          if (decision.displayOrigin || decision.display_origin) directOrigins.push(decision.displayOrigin || decision.display_origin);
          if (decision.sandboxOrigin || decision.sandbox_origin) directOrigins.push(decision.sandboxOrigin || decision.sandbox_origin);
        }
        if (opts && opts.sandboxOrigin) directOrigins.push(opts.sandboxOrigin);
        for (var di = 0; di < directOrigins.length; di++) {
          try {
            var doUrl = new URL(String(directOrigins[di]), baseHref);
            if ((doUrl.protocol === 'https:' || doUrl.protocol === 'http:') && doUrl.origin !== 'null' && target.origin === doUrl.origin) {
              var doBase = (doUrl.pathname || '').replace(/\/+$/, '');
              if (p === doBase + '/v1/click' || p === doBase + '/v1/track/click') {
                pathAllowed = true;
                break;
              }
            }
          } catch (_) {}
        }
      }

      if (!pathAllowed && opts && opts.externalClick === true && isExternalDspDecision(decision, opts)) {
        var allowHttpExt = Boolean(
          (decision && decision.compliance && decision.compliance.allow_http_landing_urls === true) ||
          (opts && opts.allowHttpLandingUrls === true)
        );
        if (!target.username && !target.password && (target.protocol === 'https:' || (target.protocol === 'http:' && allowHttpExt))) {
          var isSelfEndpoint = false;
          if (endpoint) {
            try {
              var epSelf = new URL(String(endpoint), baseHref);
              if (epSelf.origin === target.origin) isSelfEndpoint = true;
            } catch (_) {}
          }
          if (!isSelfEndpoint) {
            return { ok: true, url: target.toString(), external: true };
          }
        }
      }

      if (!pathAllowed) {
        return { ok: false, url: '' };
      }
      if (!isSecurePlatformUrl(target.toString())) {
        return { ok: false, url: '' };
      }
      return { ok: true, url: target.toString() };
    } catch (_) {
      return { ok: false, url: '' };
    }
  }

  function hasProbeSource(config) {
    var cfg = config || {};
    if (typeof cfg.probeProvider === 'function' || cfg.probeScriptUrl) return true;
    if (typeof globalThis === 'undefined') return false;
    return Boolean(
      globalThis.GRSeal ||
      globalThis.GR ||
      globalThis.__GR_BOOT__ ||
      globalThis.__gvDetect ||
      globalThis.gvDetect ||
      globalThis.AdsOSProbe
    );
  }

  var CLICK_OUTBOX_STORAGE_KEY = 'adsos_click_outbox_v1';
  var memClickOutbox = [];
  var clickOutboxRetryTimers = {};

  function readClickOutbox() {
    try {
      if (typeof sessionStorage !== 'undefined' && typeof sessionStorage.getItem === 'function') {
        var raw = sessionStorage.getItem(CLICK_OUTBOX_STORAGE_KEY);
        if (!raw) return [];
        var parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed;
        return [];
      }
    } catch (_) {}
    return memClickOutbox.slice();
  }

  function writeClickOutbox(list) {
    var trimmed = (Array.isArray(list) ? list : []).slice(-25);
    memClickOutbox = trimmed.slice();
    try {
      if (typeof sessionStorage !== 'undefined' && typeof sessionStorage.setItem === 'function') {
        sessionStorage.setItem(CLICK_OUTBOX_STORAGE_KEY, JSON.stringify(trimmed));
      }
    } catch (_) {}
  }

  function upsertClickOutboxEntry(entry) {
    if (!entry || !entry.eid) return;
    var list = readClickOutbox();
    var replaced = false;
    for (var i = 0; i < list.length; i++) {
      if (list[i] && list[i].eid === entry.eid) {
        list[i] = entry;
        replaced = true;
        break;
      }
    }
    if (!replaced) list.push(entry);
    writeClickOutbox(list);
  }

  function removeClickOutboxEntry(eid) {
    if (!eid) return;
    if (clickOutboxRetryTimers[eid]) {
      clearTimeout(clickOutboxRetryTimers[eid]);
      delete clickOutboxRetryTimers[eid];
    }
    var list = readClickOutbox().filter(function (item) { return item && item.eid !== eid; });
    writeClickOutbox(list);
  }

  var clickOutboxInFlight = {};

  function classifyBatchClickDelivery(status, rawOrParsed, eid) {
    var st = typeof status === 'number' ? status : 0;
    var is2xx = st >= 200 && st < 300;
    if (!is2xx) {
      var retryHttp = st === 0 || st === 408 || st === 429 || st >= 500;
      return { ok: false, delivered: false, terminal: !retryHttp, retryable: retryHttp, status: st, error: 'http_' + st };
    }
    if (typeof eid !== 'string' || !eid.trim()) {
      return { ok: false, delivered: false, terminal: false, retryable: true, status: st, error: 'missing_expected_event_id' };
    }
    var parsed = null;
    if (rawOrParsed && typeof rawOrParsed === 'object') {
      parsed = rawOrParsed;
    } else if (typeof rawOrParsed === 'string') {
      var trimmed = rawOrParsed.trim();
      if (!trimmed) {
        return { ok: false, delivered: false, terminal: false, retryable: true, status: st, error: 'empty_batch_response' };
      }
      try {
        parsed = JSON.parse(trimmed);
      } catch (_) {
        return { ok: false, delivered: false, terminal: false, retryable: true, status: st, error: 'malformed_batch_response' };
      }
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ok: false, delivered: false, terminal: false, retryable: true, status: st, error: 'malformed_batch_response' };
    }
    var results = Array.isArray(parsed.results) ? parsed.results : null;
    if (!results) {
      return { ok: false, delivered: false, terminal: false, retryable: true, status: st, error: 'missing_batch_results' };
    }
    // Wave 42 R-03: Index results strictly by exact string event_id; NEVER fall back when event_id
    // is missing/non-string/mismatched, and reject duplicate/contradictory entries order-independently.
    var matches = [];
    for (var i = 0; i < results.length; i++) {
      var it = results[i];
      if (!it || typeof it !== 'object') continue;
      if (typeof it.event_id === 'string' && it.event_id === eid) {
        matches.push(it);
      }
    }
    if (matches.length === 0) {
      return { ok: false, delivered: false, terminal: false, retryable: true, status: st, error: 'missing_click_receipt' };
    }
    if (matches.length > 1) {
      return { ok: false, delivered: false, terminal: false, retryable: true, status: st, error: 'ambiguous_click_receipt' };
    }
    var match = matches[0];
    // Wave 42 R-03: Fail closed on malformed/contradictory batch summary fields:
    // accepted MUST be a strict integer matching exact ok===true result count, total MUST match results.length,
    // and top-level parsed.ok MUST be strictly true before evicting from the click outbox!
    var okCount = 0;
    for (var j = 0; j < results.length; j++) {
      if (results[j] && typeof results[j] === 'object' && results[j].ok === true) okCount++;
    }
    var hasAcceptedField = Object.prototype.hasOwnProperty.call(parsed, 'accepted');
    var hasTotalField = Object.prototype.hasOwnProperty.call(parsed, 'total');
    var hasOkField = Object.prototype.hasOwnProperty.call(parsed, 'ok');
    var acceptedValid = hasAcceptedField && typeof parsed.accepted === 'number' && Number.isInteger(parsed.accepted) && parsed.accepted === okCount && parsed.accepted >= 1;
    var totalValid = hasTotalField && typeof parsed.total === 'number' && Number.isInteger(parsed.total) && parsed.total === results.length;
    var topOkValid = hasOkField && parsed.ok === true;
    if (match.ok === true && acceptedValid && totalValid && topOkValid) {
      return { ok: true, delivered: true, terminal: false, retryable: false, status: st, item: match };
    }
    if (match.ok === true) {
      return { ok: false, delivered: false, terminal: false, retryable: true, status: st, error: 'contradictory_batch_receipt', item: match };
    }
    if (match.ok === false) {
      var errStr = String(match.error || '').toLowerCase() || 'item_rejected';
      // Wave 42 R-03: Only treat as terminal when retryable is explicitly boolean false.
      // Never infer terminal when retryable is omitted or non-boolean.
      if (match.retryable === false) {
        return {
          ok: false,
          delivered: false,
          terminal: true,
          retryable: false,
          terminalReason: errStr,
          status: st,
          error: errStr,
          item: match,
        };
      }
      return {
        ok: false,
        delivered: false,
        terminal: false,
        retryable: true,
        status: st,
        error: errStr,
        item: match,
      };
    }
    return { ok: false, delivered: false, terminal: false, retryable: true, status: st, error: 'unconfirmed_click_receipt' };
  }

  function sendClickOutboxEntry(entry, fetchFn, maxRetries, baseDelayMs) {
    if (!entry || !entry.url || !entry.body || !fetchFn) return Promise.resolve({ ok: false, status: 0, retryable: false });
    if (entry.eid && clickOutboxInFlight[entry.eid]) {
      return clickOutboxInFlight[entry.eid];
    }
    var maxR = typeof maxRetries === 'number' ? Math.max(0, Math.min(4, Math.floor(maxRetries))) : 3;
    var delay0 = typeof baseDelayMs === 'number' && baseDelayMs >= 0 ? Math.min(3000, baseDelayMs) : 250;
    var attemptSend = function () {
      var curAttempts = Number(entry.attempts || 0) + 1;
      entry.attempts = curAttempts;
      entry.lastAttemptAt = Date.now();
      upsertClickOutboxEntry(entry);
      var reqPromise;
      try {
        reqPromise = Promise.resolve(fetchFn(entry.url, {
          method: 'POST',
          headers: entry.headers || { 'content-type': 'application/json' },
          body: entry.body,
          keepalive: true,
        }));
      } catch (syncErr) {
        reqPromise = Promise.reject(syncErr);
      }
      return reqPromise.then(function (resp) {
        var st = resp && typeof resp.status === 'number' ? resp.status : (resp && resp.ok ? 200 : 0);
        var readText = (resp && typeof resp.text === 'function')
          ? resp.text().then(function (t) { return t; }, function () { return ''; })
          : Promise.resolve('');
        return readText.then(function (txt) {
          var cls = classifyBatchClickDelivery(st, txt, entry.eid);
          if (cls.delivered || cls.terminal) {
            removeClickOutboxEntry(entry.eid);
            return { ok: cls.ok, status: st, retryable: false, error: cls.error || undefined };
          }
          if (cls.retryable && curAttempts <= maxR) {
            var waitMs = delay0 * Math.pow(2, curAttempts - 1);
            clickOutboxRetryTimers[entry.eid] = setTimeout(function () {
              delete clickOutboxRetryTimers[entry.eid];
              void attemptSend();
            }, waitMs);
          }
          return { ok: false, queued: true, status: st, retryable: cls.retryable, error: cls.error || undefined };
        });
      }, function () {
        if (curAttempts <= maxR) {
          var waitMs = delay0 * Math.pow(2, curAttempts - 1);
          clickOutboxRetryTimers[entry.eid] = setTimeout(function () {
            delete clickOutboxRetryTimers[entry.eid];
            void attemptSend();
          }, waitMs);
        }
        return { ok: false, queued: true, status: 0, retryable: true };
      });
    };
    var p = attemptSend().then(function (res) {
      if (entry.eid && clickOutboxInFlight[entry.eid] === p) delete clickOutboxInFlight[entry.eid];
      return res;
    }, function (err) {
      if (entry.eid && clickOutboxInFlight[entry.eid] === p) delete clickOutboxInFlight[entry.eid];
      throw err;
    });
    if (entry.eid) clickOutboxInFlight[entry.eid] = p;
    return p;
  }

  function flushClickOutbox(fetchFnOverride) {
    var fetchFn = fetchFnOverride || (typeof fetch === 'function' ? fetch : null);
    if (!fetchFn) return Promise.resolve([]);
    var now = Date.now();
    var list = readClickOutbox().filter(function (e) {
      return e && e.eid && e.url && e.body && (now - Number(e.ts || 0) < 15 * 60 * 1000);
    });
    writeClickOutbox(list);
    return Promise.all(list.map(function (entry) {
      return sendClickOutboxEntry(entry, fetchFn, 2, 250);
    }));
  }

  function dispatchTrackedClick(targetHref, session, config, opts) {
    var sess = session || {};
    var cfg = config || {};
    var o = opts || {};
    var endpoint = o.endpoint || cfg.endpoint || '';
    var baseHref = (typeof location !== 'undefined' && location.href) ? location.href : (endpoint || 'https://adsos.invalid');
    var parsed = null;
    try {
      parsed = new URL(String(targetHref || ''), baseHref);
    } catch (_) {
      return { ok: false, url: '' };
    }
    var eid = parsed.searchParams.get('eid') || randomId('clk');
    parsed.searchParams.set('eid', eid);
    if (!parsed.searchParams.has('redirect')) {
      parsed.searchParams.set('redirect', '1');
    }
    var pageVis = typeof document === 'undefined' ? true : document.visibilityState === 'visible';
    if (!parsed.searchParams.has('page_visible')) {
      parsed.searchParams.set('page_visible', pageVis ? '1' : '0');
    }
    var visBps = typeof o.visibleRatioBps === 'number'
      ? o.visibleRatioBps
      : (typeof sess.lastVisibleRatioBps === 'number' ? sess.lastVisibleRatioBps : null);
    if (visBps !== null && visBps >= 0 && !parsed.searchParams.has('visible_ratio_bps')) {
      parsed.searchParams.set('visible_ratio_bps', String(Math.round(visBps)));
    }
    var ttcMs = typeof o.timeToClickMs === 'number'
      ? o.timeToClickMs
      : (sess.firstViewableClientMs > 0 ? Math.max(0, Date.now() - sess.firstViewableClientMs) : null);
    if (ttcMs !== null && ttcMs >= 0 && !parsed.searchParams.has('time_to_click_ms')) {
      parsed.searchParams.set('time_to_click_ms', String(Math.round(ttcMs)));
    }
    var probeSessionId = o.probeSessionId || o.probe_session_id || sess.probeSessionId || cfg.probeSessionId || cfg.probe_session_id || '';
    var sealedEvidence = o.sealedEvidence || o.sealed_evidence || sess.sealedEvidence || cfg.sealedEvidence || cfg.sealed_evidence || '';
    if (probeSessionId && !parsed.searchParams.has('probe_session_id')) {
      parsed.searchParams.set('probe_session_id', String(probeSessionId));
    }
    var batchReceiptPromise = null;
    if (sealedEvidence && !parsed.searchParams.has('sealed_evidence')) {
      var encodedEv = encodeURIComponent(String(sealedEvidence));
      if (encodedEv.length > 1800) {
        var proof = sess.clickProof && sess.clickProof.sig ? sess.clickProof : parseProofFromUrl(parsed.toString());
        var batchUrl = resolveEventsBatchUrl(
          Object.assign({}, cfg, o),
          o.sdkConfig || sess.sdkConfig || cfg.sdkConfig,
          endpoint || parsed.origin
        );
        var evObj = {
          request_id: proof.rid || sess.requestId || '',
          event_id: eid,
          event_type: 'click',
          exp: proof.exp || '',
          sig: proof.sig || '',
          page_visible: pageVis,
          probe_session_id: probeSessionId || undefined,
          sealed_evidence: String(sealedEvidence),
        };
        if (visBps !== null && visBps >= 0) evObj.visible_ratio_bps = Math.round(visBps);
        if (ttcMs !== null && ttcMs >= 0) evObj.time_to_click_ms = Math.round(ttcMs);
        var batchPayload = JSON.stringify({ events: [evObj] });
        var fetchFn = o.fetchImpl || cfg.fetchImpl || (typeof fetch === 'function' ? fetch : null);
        var batchSent = false;
        if (fetchFn && evObj.request_id && evObj.sig) {
          var reqHeaders = { 'content-type': 'application/json' };
          var brandId = o.brandId || o.brand_id || cfg.brandId || cfg.brand_id || '';
          if (brandId) reqHeaders['X-AdsOS-Brand-ID'] = String(brandId);
          if (probeSessionId) reqHeaders['X-Adsos-Probe-Session'] = String(probeSessionId);
          reqHeaders['X-Adsos-Sealed-Evidence'] = String(sealedEvidence);
          // E-01: Persist in sessionStorage idempotent retry outbox (same eid) so 5xx/429/network failures retry cleanly.
          var outboxEntry = {
            eid: eid,
            url: batchUrl,
            headers: reqHeaders,
            body: batchPayload,
            attempts: 0,
            ts: Date.now(),
          };
          upsertClickOutboxEntry(outboxEntry);
          batchReceiptPromise = sendClickOutboxEntry(
            outboxEntry,
            fetchFn,
            o.clickOutboxMaxRetries !== undefined ? o.clickOutboxMaxRetries : cfg.clickOutboxMaxRetries,
            o.clickOutboxRetryDelayMs !== undefined ? o.clickOutboxRetryDelayMs : cfg.clickOutboxRetryDelayMs
          );
          batchSent = true;
        } else if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function' && evObj.request_id && evObj.sig) {
          try {
            batchSent = navigator.sendBeacon(batchUrl, new Blob([batchPayload], { type: 'application/json' })) === true;
          } catch (_) {}
        }
        // The batch event records this click; the navigation must only redirect,
        // otherwise both requests race to record the same eid.
        if (batchSent) parsed.searchParams.set('evidence_via', 'batch');
      } else {
        parsed.searchParams.set('sealed_evidence', String(sealedEvidence));
      }
    }
    var navUrl = parsed.toString();
    var hacDecision = o.decision || sess.decision || null;
    var hacSec = hacDecision ? Number(hacDecision.hideAfterClickSec || hacDecision.hide_after_click_sec || 0) : 0;
    if (hacSec > 0 && hacDecision && hacDecision.campaignId) {
      var hacZone = o.zoneId || o.zone_id || cfg.zoneId || cfg.zone_id || hacDecision.servedZoneId || hacDecision.requestedZoneId || '';
      recordHideAfterClick(hacZone, hacDecision.campaignId, hacSec);
      var hacContainer = o.container || sess.containerEl || null;
      if (hacContainer) {
        if (typeof hacContainer.setAttribute === 'function') {
          hacContainer.setAttribute('data-adsos-hidden-after-click', '1');
        }
        if (hacContainer.style) hacContainer.style.display = 'none';
        if (hacContainer.__adsosRefreshTimer__) {
          clearTimeout(hacContainer.__adsosRefreshTimer__);
          hacContainer.__adsosRefreshTimer__ = null;
        }
        unregisterMountedSlot(hacContainer);
      }
    }
    var popupBlocked = false;
    var navigatedSameTab = false;
    if (typeof o.onSandboxClick === 'function') {
      o.onSandboxClick(navUrl);
    } else if (typeof window !== 'undefined') {
      if (o.sameTabClick === true) {
        if (window.location) {
          if (typeof window.location.assign === 'function') {
            window.location.assign(navUrl);
          } else {
            window.location.href = navUrl;
          }
          navigatedSameTab = true;
        }
      } else if (typeof window.open === 'function') {
        var opened = null;
        try {
          opened = window.open(navUrl, '_blank');
          if (opened) {
            try { opened.opener = null; } catch (_) {}
          }
        } catch (_) {}
        // E-01 / Mobile SafeFrame Fix: When window.open returns null (popup blocked on
        // iOS Safari, Android Chrome, WeChat WKWebView, or strict desktop popup blockers),
        // an async synthetic <a target="_blank">.click() is ALSO blocked by mobile browsers.
        // Because the keepalive click telemetry batch was already dispatched above, fall back
        // to same-tab navigation via window.location.assign(navUrl), which is never blocked.
        if (!opened) {
          popupBlocked = true;
          if (o.preventSameTabFallback !== true && window.location && typeof window.location.assign === 'function') {
            try {
              window.location.assign(navUrl);
              navigatedSameTab = true;
            } catch (_) {}
          } else if (o.preventSameTabFallback !== true && o.popupFallbackNavigate === true && window.location) {
            try {
              window.location.href = navUrl;
              navigatedSameTab = true;
            } catch (_) {}
          }
          if (!navigatedSameTab && typeof document !== 'undefined' && typeof document.createElement === 'function') {
            try {
              var fbLink = document.createElement('a');
              fbLink.href = navUrl;
              fbLink.target = '_blank';
              fbLink.rel = 'noopener noreferrer';
              if (typeof fbLink.click === 'function') fbLink.click();
            } catch (_) {}
          }
        }
      } else if (o.preventSameTabFallback !== true && window.location && typeof window.location.assign === 'function') {
        try {
          window.location.assign(navUrl);
          navigatedSameTab = true;
        } catch (_) {}
      } else if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
        try {
          var clickLink = document.createElement('a');
          clickLink.href = navUrl;
          clickLink.target = '_blank';
          clickLink.rel = 'noopener noreferrer';
          if (typeof clickLink.click === 'function') clickLink.click();
        } catch (_) {}
      }
    }
    return { ok: true, url: navUrl, eid: eid, popupBlocked: popupBlocked, navigatedSameTab: navigatedSameTab, receiptPromise: batchReceiptPromise };
  }

  function dispatchTrackedClickWithFreshProbe(targetHref, session, config, opts) {
    var sess = session || {};
    var cfg = config || {};
    var o = opts || {};
    var existingEvidence = o.sealedEvidence || o.sealed_evidence || sess.sealedEvidence || cfg.sealedEvidence || cfg.sealed_evidence || '';
    var existingProbeSid = o.probeSessionId || o.probe_session_id || sess.probeSessionId || cfg.probeSessionId || cfg.probe_session_id || '';
    var liveSeal = hasLiveGRSeal();
    // Mint a fresh single-use transport envelope per outbound click when active.
    if (!liveSeal && (existingEvidence || !hasProbeSource(cfg))) {
      return dispatchTrackedClick(targetHref, session, config, opts);
    }
    var probeCtx = {
      siteId: o.siteId || o.site_id || cfg.siteId || cfg.site_id || '',
      zoneId: o.zoneId || o.zone_id || cfg.zoneId || cfg.zone_id || '',
      brandId: o.brandId || o.brand_id || cfg.brandId || cfg.brand_id || '',
      probe_session_id: existingProbeSid,
      sealed_evidence: liveSeal ? '' : existingEvidence,
      fresh: liveSeal,
      batchKind: 'click',
    };
    return collectProbeEvidence(cfg, probeCtx).then(
      function (freshProbe) {
        var freshSid = (freshProbe && freshProbe.probe_session_id) || existingProbeSid || '';
        var freshEv = (freshProbe && freshProbe.sealed_evidence) || existingEvidence || '';
        if (session && typeof session === 'object') {
          if (freshSid) session.probeSessionId = freshSid;
          if (freshEv) session.sealedEvidence = freshEv;
        }
        return dispatchTrackedClick(
          targetHref,
          session,
          config,
          Object.assign({}, o, {
            probeSessionId: freshSid,
            sealedEvidence: freshEv,
          })
        );
      },
      function () {
        return dispatchTrackedClick(targetHref, session, config, opts);
      }
    );
  }

  function renderComplianceChrome(container, decision, endpoint, options) {
    if (!container || !decision || typeof document === 'undefined' || typeof document.createElement !== 'function') {
      return null;
    }
    var opts = options || {};
    var zc = normalizeZoneControls(decision.zoneControls || decision.zone_controls || opts.zoneControls);
    var themeOpts = opts.themeOpts || {};
    var themeTokens = themeOpts.tokens || {};
    var themeDark = themeOpts.darkMode !== undefined ? Boolean(themeOpts.darkMode) : true;
    var isPushFmt = String(opts.format || decision.presentation || '').toLowerCase() === 'in_page_push';
    var rawOneClickRequired = Boolean(decision.compliance && decision.compliance.one_click_close_required === true);
    var forceDismiss = Boolean(opts.isOverlay || (opts.isDismissible && (!isPushFmt || zc.closeable !== false)));
    var c = decision.compliance;
    if (!c) {
      // P1-13: Always render a minimal AdChoices disclosure pill even when server compliance metadata is absent.
      c = { ad_label_required: true, ad_label_text: 'Ad', one_click_close_required: forceDismiss || zc.closeable === true };
    } else if (forceDismiss) {
      c = Object.assign({}, c, { one_click_close_required: true });
    }
    // Compliance Floor > ZoneControls: one_click_close_required or overlay dismissal cannot be disabled by closeable=false,
    // and policy-mandated one_click_close_required === true overrides closeDelaySec to 0 for immediate exit (§2.5).
    var mandatoryClose = Boolean(c.one_click_close_required || forceDismiss);
    var showClose = mandatoryClose || zc.closeable === true;
    var closeDelaySec = showClose && !rawOneClickRequired && typeof zc.closeDelaySec === 'number' && zc.closeDelaySec > 0
      ? Math.min(5, Math.floor(zc.closeDelaySec))
      : 0;
    var safeWhyUrl = c.why_this_ad_required ? sanitizeSafeHref(c.why_this_ad_url) : '';
    var dnsIsBool = c.do_not_sell_link === true;
    var safeDnsUrl = typeof c.do_not_sell_link === 'string' ? sanitizeSafeHref(c.do_not_sell_link) : '';
    var showDns = dnsIsBool || Boolean(safeDnsUrl);
    var showReport = c.feedback_enabled !== false && Boolean(
      c.ad_label_required || showClose || safeWhyUrl || c.ai_generated || showDns || c.report_enabled || opts.enableFeedback || opts.isOverlay
    );
    if (!c.ad_label_required && !showClose && !safeWhyUrl && !c.ai_generated && !showDns && !c.report_enabled && !opts.enableFeedback) {
      return null;
    }
    var dismissTarget = opts.dismissTarget || container;
    var capturedSlotGen = typeof opts.slotGen === 'number'
      ? opts.slotGen
      : (dismissTarget && typeof dismissTarget.__adsosGen__ === 'number' ? dismissTarget.__adsosGen__ : null);
    var closeDelayTimer = null;
    var escapeKeyListener = null;
    function clearChromeTimers() {
      if (closeDelayTimer) {
        clearInterval(closeDelayTimer);
        closeDelayTimer = null;
      }
      if (escapeKeyListener && typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
        document.removeEventListener('keydown', escapeKeyListener);
        escapeKeyListener = null;
      }
      if (dismissTarget && dismissTarget.__adsosEscapeClose__) {
        dismissTarget.__adsosEscapeClose__ = null;
      }
    }
    function cancelTargetRefresh(target) {
      if (!target) return;
      if (target.__adsosRefreshHandle__ && typeof target.__adsosRefreshHandle__.cancel === 'function') {
        target.__adsosRefreshHandle__.cancel();
        target.__adsosRefreshHandle__ = null;
      }
      if (target.__adsosRefreshTimer__) {
        clearTimeout(target.__adsosRefreshTimer__);
        target.__adsosRefreshTimer__ = null;
      }
    }
    function cleanupSandboxListener() {
      clearChromeTimers();
      var bridgeKey = '__adsosSandboxBridge__';
      var targets = [dismissTarget, container];
      for (var ti = 0; ti < targets.length; ti++) {
        var t = targets[ti];
        if (t && typeof t[bridgeKey] === 'function') {
          if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
            window.removeEventListener('message', t[bridgeKey]);
          }
          t[bridgeKey] = null;
        }
      }
    }
    var bar = document.createElement('div');
    bar.setAttribute('data-adsos-compliance', '1');
    bar.__adsosCleanup__ = clearChromeTimers;
    var isOverlayBar = Boolean(opts.isOverlay);
    if (!isOverlayBar) {
      ensurePositionedContainer(container);
    }
    var isFixedPill = Boolean(opts.isFixedChrome && !isOverlayBar);
    var barZ = (isOverlayBar || isFixedPill) ? '2147483647' : '20';
    var slotH = (decision && decision.height > 0) ? decision.height : 90;
    var fmtName = String(opts.format || (decision && decision.presentation) || '').toLowerCase();
    var isStickyFmt = fmtName === 'sticky_bar';
    var isOutStreamFmt = fmtName === 'out_stream';
    var isBottomDockedFmt = isStickyFmt || isOutStreamFmt || fmtName === 'floating' || fmtName === 'slider' || fmtName === 'layer';
    var ovWidth = isOverlayBar ? ((typeof opts.cardWidth === 'number' && opts.cardWidth > 0) ? opts.cardWidth : 320) : 0;
    var isNarrowOverlayBar = Boolean(isOverlayBar && ovWidth <= 380);
    var isCompactChip = Boolean(
      !isOverlayBar && !isPushFmt && (
        isStickyFmt ||
        slotH <= 90 ||
        (isMobileViewport() && isFixedPill && slotH <= 100)
      )
    );
    var hideSecondaryInBar = isCompactChip || isNarrowOverlayBar;
    bar.setAttribute('data-adsos-compact', isCompactChip ? '1' : '0');
    if (isCompactChip) bar.setAttribute('data-adsos-expanded', '0');
    var panelFont = themeTokens.font_family || 'system-ui,-apple-system,sans-serif';
    var panelAccent = themeTokens.accent_color || themeTokens.cta_bg || '#38bdf8';
    var panelAccentTxt = themeTokens.cta_text || computeContrastTextColor(panelAccent, '#0f172a');
    var panelRad = themeTokens.border_radius || '10px';
    var panelBg = (!isOverlayBar && !themeDark) ? 'rgba(255,255,255,0.96)' : 'rgba(15,23,42,0.94)';
    var panelBorder = (!isOverlayBar && !themeDark) ? '#cbd5e1' : 'rgba(255,255,255,0.14)';
    var panelChipBg = (!isOverlayBar && !themeDark) ? '#f1f5f9' : 'rgba(255,255,255,0.12)';
    var panelChipBorder = (!isOverlayBar && !themeDark) ? '#cbd5e1' : 'rgba(255,255,255,0.2)';
    var panelChipFg = (!isOverlayBar && !themeDark) ? '#0f172a' : '#f8fafc';
    if (isOverlayBar) {
      bar.style.cssText = 'position:relative;z-index:' + barZ + ';pointer-events:auto;display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:4px 6px;font:600 11px/1.3 ' + panelFont + ';color:#f8fafc;background:rgba(15,23,42,0.92);backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px);padding:6px 10px;border-bottom:1px solid rgba(255,255,255,0.12);width:' + ovWidth + 'px;max-width:calc(100vw - 24px);border-radius:16px 16px 0 0;box-sizing:border-box;';
    } else if (isStickyFmt) {
      // U2 / V6: Dock sticky_bar compact AdChoices + close tab cleanly above the 50px bar (0px coverage of headline & Play Free CTA!).
      bar.style.cssText = 'position:absolute;top:-22px;right:6px;z-index:' + barZ + ';pointer-events:auto;display:inline-flex;align-items:center;gap:4px;font:600 10px/1.2 ' + panelFont + ';color:#f8fafc;background:rgba(15,23,42,0.88);backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);border:1px solid rgba(255,255,255,0.14);border-bottom:0;border-radius:8px 8px 0 0;padding:1px 6px;min-height:22px;box-shadow:0 -2px 8px rgba(0,0,0,0.2);max-width:calc(100% - 12px);box-sizing:border-box;';
    } else if (isOutStreamFmt) {
      // Wave 40 #440: Dock Out-Stream compliance pill cleanly in the lower-right control gutter beside the mute toggle
      // (above the video footer, 100% clear of top-right video timecodes like 00:05 / 00:06 and bottom-left countdown).
      bar.style.cssText = 'position:absolute;bottom:50px;right:48px;top:auto;z-index:' + barZ + ';pointer-events:auto;display:inline-flex;align-items:center;gap:4px;font:600 10px/1.3 ' + panelFont + ';color:#f8fafc;background:rgba(15,23,42,0.76);backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px);border-radius:999px;padding:2px 8px;box-shadow:0 1px 4px rgba(0,0,0,0.28);max-width:calc(100% - 160px);box-sizing:border-box;';
    } else {
      // Sleek in-frame translucent frosted top-right AdChoices pill (0px height/width inflation on IAB slots; ultra-compact on <=60px strips!).
      var isStrip50 = isCompactChip && slotH <= 60;
      var pillPad = isStrip50 ? '1px 4px' : (isCompactChip ? '1px 5px' : '2px 8px');
      var pillPos = isStrip50 ? 'top:1px;right:1px;' : 'top:4px;right:4px;';
      var pillFont = isStrip50 ? ('font:600 9px/1.15 ' + panelFont) : ('font:600 10px/1.3 ' + panelFont);
      bar.style.cssText = 'position:absolute;' + pillPos + 'z-index:' + barZ + ';pointer-events:auto;display:inline-flex;align-items:center;gap:' + (isCompactChip ? '3px' : '4px') + ';' + pillFont + ';color:#f8fafc;background:rgba(15,23,42,' + (isCompactChip ? '0.68' : '0.72') + ');backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px);border-radius:999px;padding:' + pillPad + ';box-shadow:0 1px 4px rgba(0,0,0,0.2);max-width:calc(100% - 6px);box-sizing:border-box;';
    }
    if (typeof bar.addEventListener === 'function') {
      bar.addEventListener('click', function (ev) {
        if (ev && typeof ev.stopPropagation === 'function') ev.stopPropagation();
      });
    }
    var left = document.createElement('span');
    left.style.cssText = isOverlayBar
      ? 'display:inline-flex;flex-wrap:wrap;align-items:center;gap:4px 6px;min-width:0;flex:1 1 auto;'
      : 'display:inline-flex;align-items:center;gap:4px;white-space:nowrap;';
    var primaryAdSpan = null;
    if (c.ad_label_required !== false) {
      primaryAdSpan = document.createElement('span');
      primaryAdSpan.setAttribute('data-adsos-ad-label', '1');
      primaryAdSpan.style.cssText = 'display:inline-flex;align-items:center;white-space:nowrap;flex:0 0 auto;';
      primaryAdSpan.textContent = String(c.ad_label_text || 'Ad');
      left.appendChild(primaryAdSpan);
    }
    var extraLabels = [];
    if (c.ai_generated && c.ai_disclosure_text) {
      extraLabels.push(String(c.ai_disclosure_text));
    }
    if (c.algorithm_filing_id) {
      extraLabels.push(String(c.algorithm_filing_id));
    }
    var extraMetaSpan = null;
    if (extraLabels.length > 0) {
      extraMetaSpan = document.createElement('span');
      extraMetaSpan.setAttribute('data-adsos-extra-disclosure', '1');
      extraMetaSpan.style.cssText = 'display:' + (hideSecondaryInBar ? 'none' : 'inline-flex') + ';align-items:center;white-space:nowrap;';
      if (hideSecondaryInBar) extraMetaSpan.style.display = 'none';
      extraMetaSpan.textContent = (primaryAdSpan ? '· ' : '') + extraLabels.join(' · ');
      left.appendChild(extraMetaSpan);
    }
    if (!primaryAdSpan && !extraMetaSpan) {
      left.style.display = 'none';
    }
    bar.appendChild(left);
    bar.__adsosLeftSlot__ = left;
    var right = document.createElement('span');
    right.style.cssText = 'display:inline-flex;align-items:center;gap:' + (isCompactChip ? '3px' : '4px') + ';margin-left:auto;flex:0 0 auto;position:relative;z-index:' + barZ + ';';
    var compactDisclosureEls = extraMetaSpan ? [extraMetaSpan] : [];
    if (safeWhyUrl) {
      var why = document.createElement('a');
      why.href = safeWhyUrl;
      why.target = '_blank';
      why.rel = 'noopener noreferrer';
      why.textContent = '?';
      why.setAttribute('aria-label', 'Why this ad');
      why.style.cssText = 'color:#93c5fd;text-decoration:none;font-weight:700;font-size:11px;min-width:18px;min-height:18px;display:' + (hideSecondaryInBar ? 'none' : 'inline-flex') + ';align-items:center;justify-content:center;border-radius:999px;';
      if (hideSecondaryInBar) why.style.display = 'none';
      right.appendChild(why);
      compactDisclosureEls.push(why);
    }
    if (safeDnsUrl) {
      var dnsLink = document.createElement('a');
      dnsLink.href = safeDnsUrl;
      dnsLink.target = '_blank';
      dnsLink.rel = 'noopener noreferrer';
      dnsLink.textContent = 'Do Not Sell';
      dnsLink.setAttribute('aria-label', 'Do Not Sell or Share My Personal Information');
      dnsLink.style.cssText = 'color:#93c5fd;text-decoration:none;font-size:10px;font-weight:600;min-height:18px;display:' + (hideSecondaryInBar ? 'none' : 'inline-flex') + ';align-items:center;white-space:nowrap;';
      if (hideSecondaryInBar) dnsLink.style.display = 'none';
      right.appendChild(dnsLink);
      compactDisclosureEls.push(dnsLink);
    } else if (dnsIsBool) {
      var dns = document.createElement('button');
      dns.type = 'button';
      dns.textContent = 'Do Not Sell';
      dns.setAttribute('aria-label', 'Do Not Sell or Share My Personal Information');
      dns.style.cssText = 'background:none;border:0;color:#93c5fd;text-decoration:none;cursor:pointer;font-size:10px;font-weight:600;padding:0 2px;min-height:18px;display:' + (hideSecondaryInBar ? 'none' : 'inline-flex') + ';align-items:center;white-space:nowrap;';
      if (hideSecondaryInBar) dns.style.display = 'none';
      dns.onclick = function () {
        var g = typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : null);
        var cmp = g && (g.AdsOSCMP || g.AdsosCMP);
        if (cmp && typeof cmp.open === 'function') {
          cmp.open();
        }
      };
      right.appendChild(dns);
      compactDisclosureEls.push(dns);
    }
    var panel = null;
    function setCompactExpanded(expanded) {
      if (!isCompactChip) return;
      var show = Boolean(expanded);
      bar.setAttribute('data-adsos-expanded', show ? '1' : '0');
      for (var ci = 0; ci < compactDisclosureEls.length; ci++) {
        var cel = compactDisclosureEls[ci];
        if (!cel || !cel.style) continue;
        cel.style.display = show ? 'inline-flex' : 'none';
      }
      if (!isStickyFmt && bar.style) {
        bar.style.padding = show ? '2px 8px' : '1px 4px';
      }
    }
    if (isCompactChip && typeof bar.addEventListener === 'function') {
      bar.addEventListener('mouseenter', function () { setCompactExpanded(true); });
      bar.addEventListener('focusin', function () { setCompactExpanded(true); });
      bar.addEventListener('mouseleave', function () {
        var panelOpen = panel && panel.style && panel.style.display !== 'none';
        if (!panelOpen) setCompactExpanded(false);
      });
    }
    if (showReport) {
      var reportBtn = document.createElement('button');
      reportBtn.type = 'button';
      var customReportShort = opts.i18n && opts.i18n.report_ad_short;
      if (!customReportShort && typeof document !== 'undefined' && typeof document.createElementNS === 'function') {
        var svgNs = 'http://www.w3.org/2000/svg';
        var infoSvg = document.createElementNS(svgNs, 'svg');
        infoSvg.setAttribute('width', '13');
        infoSvg.setAttribute('height', '13');
        infoSvg.setAttribute('viewBox', '0 0 16 16');
        infoSvg.setAttribute('aria-hidden', 'true');
        infoSvg.setAttribute('data-adsos-info-svg', '1');
        var cRing = document.createElementNS(svgNs, 'circle');
        cRing.setAttribute('cx', '8');
        cRing.setAttribute('cy', '8');
        cRing.setAttribute('r', '6.4');
        cRing.setAttribute('fill', 'none');
        cRing.setAttribute('stroke', 'currentColor');
        cRing.setAttribute('stroke-width', '1.5');
        var iStem = document.createElementNS(svgNs, 'line');
        iStem.setAttribute('x1', '8');
        iStem.setAttribute('y1', '7.2');
        iStem.setAttribute('x2', '8');
        iStem.setAttribute('y2', '11.4');
        iStem.setAttribute('stroke', 'currentColor');
        iStem.setAttribute('stroke-width', '1.6');
        iStem.setAttribute('stroke-linecap', 'round');
        var iDot = document.createElementNS(svgNs, 'circle');
        iDot.setAttribute('cx', '8');
        iDot.setAttribute('cy', '4.7');
        iDot.setAttribute('r', '0.95');
        iDot.setAttribute('fill', 'currentColor');
        infoSvg.appendChild(cRing);
        infoSvg.appendChild(iStem);
        infoSvg.appendChild(iDot);
        reportBtn.appendChild(infoSvg);
      } else {
        reportBtn.textContent = customReportShort || 'ⓘ';
      }
      reportBtn.setAttribute('data-adsos-feedback', '1');
      reportBtn.setAttribute('aria-label', (opts.i18n && opts.i18n.report_ad) || 'Report or mute ad');
      reportBtn.setAttribute('title', (opts.i18n && opts.i18n.report_ad) || 'AdChoices · Report or mute ad');
      var rptHitPx = isCompactChip ? '20px' : '18px';
      reportBtn.style.cssText = 'background:none;border:0;color:#e2e8f0;text-decoration:none;cursor:pointer;font-size:11px;font-weight:700;line-height:1;padding:0 2px;min-width:' + rptHitPx + ';min-height:' + rptHitPx + ';display:inline-flex;align-items:center;justify-content:center;border-radius:999px;';
      panel = document.createElement('div');
      panel.setAttribute('data-adsos-feedback-panel', '1');
      panel.setAttribute('data-adsos-theme', themeOpts.theme || (themeDark ? 'dark' : 'light'));
      var panelVertPos = isBottomDockedFmt ? 'bottom:calc(100% + 4px);top:auto;' : 'top:calc(100% + 4px);';
      panel.style.cssText = 'display:none;position:absolute;' + panelVertPos + 'right:0;min-width:200px;max-width:min(280px,calc(100vw - 24px));align-items:center;flex-wrap:wrap;gap:5px;padding:8px;border-radius:' + panelRad + ';background:' + panelBg + ';backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px);border:1px solid ' + panelBorder + ';box-shadow:0 8px 24px rgba(0,0,0,0.28);z-index:2147483647;box-sizing:border-box;font-family:' + panelFont + ';';
      panel.style.display = 'none';
      function sanitizeFeedbackPageUrl(rawUrl) {
        var s = String(rawUrl || '').trim();
        if (!s) return '';
        try {
          var u = new URL(s);
          if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
          return u.origin + u.pathname;
        } catch (_) {
          var cut = s.search(/[?#]/);
          return cut >= 0 ? s.slice(0, cut) : s;
        }
      }
      function submitFeedback(action, reasonCode) {
        var ep = String(endpoint || opts.endpoint || decision.displayOrigin || '').trim();
        var brandId = opts.brandId || opts.brand_id || decision.brandId || decision.brand_id || '';
        var fetchImpl = opts.fetchImpl || (typeof fetch === 'function' ? fetch : null);
        var payload = {
          request_id: decision.requestId || decision.request_id || '',
          campaign_id: decision.campaignId || decision.campaign_id || '',
          creative_id: decision.creativeId || decision.creative_id || '',
          advertiser_id: decision.advertiserId || decision.advertiser_id || '',
          publisher_id: opts.publisherId || decision.publisherId || decision.publisher_id || '',
          zone_id: opts.zoneId || decision.zoneId || decision.zone_id || '',
          site_id: opts.siteId || decision.siteId || decision.site_id || '',
          reason_code: reasonCode || 'other',
          action: action || 'report',
          page_url: sanitizeFeedbackPageUrl(typeof location !== 'undefined' ? location.href : ''),
        };
        if (brandId) payload.brand_id = brandId;
        var reqHeaders = { 'Content-Type': 'application/json' };
        if (brandId) reqHeaders['X-AdsOS-Brand-ID'] = brandId;
        var feedbackUrl = ep ? buildEndpointUrl(ep, SDK_PATHS.adFeedback) : '';
        return postFeedbackWithRetry(fetchImpl, feedbackUrl, reqHeaders, payload, {
          maxRetries: opts.feedbackMaxRetries,
          retryDelayMs: opts.feedbackRetryDelayMs,
        }).then(function (ackRes) {
          if (typeof opts.onFeedback === 'function') {
            opts.onFeedback(payload, ackRes);
          }
          if (ackRes.ok && ackRes.acked) {
            // V02: Guard feedback DOM mutation against stale generation so an earlier ad's delayed mute
            // response NEVER clears a newer ad already mounted in the same slot.
            var isStaleFeedbackGen = capturedSlotGen !== null && dismissTarget && typeof dismissTarget.__adsosGen__ === 'number' && dismissTarget.__adsosGen__ !== capturedSlotGen;
            if (isStaleFeedbackGen) {
              return ackRes;
            }
            cleanupSandboxListener();
            cancelTargetRefresh(dismissTarget);
            cancelTargetRefresh(container);
            var dismissZid = payload.zone_id || decision.servedZoneId || decision.requestedZoneId || '';
            if (dismissZid) {
              recordZoneDismissCooldown(dismissZid, opts.dismissCooldownSec || (opts.config && opts.config.dismissCooldownSec));
            }
            if (dismissTarget) {
              if (typeof dismissTarget.setAttribute === 'function') {
                dismissTarget.setAttribute('data-adsos-muted', '1');
                dismissTarget.setAttribute('data-adsos-closed', '1');
              }
              unregisterMountedSlot(dismissTarget);
              unregisterFixedEdgeOverlay(dismissTarget);
              // P0-06: On fullscreen overlays, run full modal cleanup (restore body scroll, release Tab/focus traps,
              // clear rewarded countdown timer, release fullscreen modal mutex) before replacing/dismissing DOM!
              if (isOverlayBar && typeof opts.onClose === 'function') {
                opts.onClose();
              }
              dismissTarget.innerHTML = '';
              var badge = document.createElement('div');
              badge.setAttribute('data-adsos-feedback-confirmed', '1');
              var fbDark = Boolean(
                opts.darkMode ||
                (opts.themeCtx && opts.themeCtx.darkMode) ||
                (dismissTarget && dismissTarget.getAttribute && dismissTarget.getAttribute('data-adsos-theme') === 'dark')
              );
              var fbBg = fbDark ? '#1e293b' : '#f8fafc';
              var fbColor = fbDark ? '#e2e8f0' : '#475569';
              var fbBorder = fbDark ? '#334155' : '#e2e8f0';
              badge.style.cssText = 'display:flex;align-items:center;justify-content:center;text-align:center;width:100%;height:100%;min-height:' + Math.min(250, Math.max(48, slotH)) + 'px;box-sizing:border-box;font:500 12px/1.4 system-ui,-apple-system,sans-serif;color:' + fbColor + ';background:' + fbBg + ';border:1px solid ' + fbBorder + ';padding:8px 12px;border-radius:8px;';
              badge.textContent = (opts.i18n && opts.i18n.feedback_submitted) || 'Ad closed · Feedback received ✓';
              dismissTarget.appendChild(badge);
              if (isOverlayBar && dismissTarget.style) {
                dismissTarget.style.display = 'none';
              }
            }
            if (typeof opts.onMuteOrDismiss === 'function') {
              opts.onMuteOrDismiss(payload.action, payload.reason_code);
            }
          } else if (panel) {
            var existingErr = typeof panel.querySelector === 'function' ? panel.querySelector('[data-adsos-feedback-failed="1"]') : null;
            var errEl = existingErr || document.createElement('span');
            errEl.setAttribute('data-adsos-feedback-failed', '1');
            var errCol = (!isOverlayBar && !themeDark) ? '#b91c1c' : '#fca5a5';
            errEl.style.cssText = 'font:600 11px/1.4 system-ui,sans-serif;color:' + errCol + ';width:100%;';
            errEl.textContent = (opts.i18n && opts.i18n.feedback_failed) || 'Feedback failed. Please try again.';
            if (!existingErr) panel.appendChild(errEl);
          }
          return ackRes;
        });
      }
      var muteBtn = document.createElement('button');
      muteBtn.type = 'button';
      muteBtn.textContent = (opts.i18n && opts.i18n.mute_ad) || 'Mute ad';
      muteBtn.setAttribute('data-adsos-feedback-action', 'mute');
      muteBtn.setAttribute('data-reason', 'repetitive');
      muteBtn.style.cssText = 'background:' + panelAccent + ';border:0;border-radius:999px;color:' + panelAccentTxt + ';cursor:pointer;font-size:11px;font-weight:700;padding:4px 10px;min-height:24px;';
      muteBtn.onclick = function (ev) {
        if (ev && typeof ev.preventDefault === 'function') ev.preventDefault();
        if (ev && typeof ev.stopPropagation === 'function') ev.stopPropagation();
        return submitFeedback('mute', 'repetitive');
      };
      panel.appendChild(muteBtn);
      var reasons = ['misleading', 'irrelevant', 'repetitive', 'offensive', 'other'];
      for (var ri = 0; ri < reasons.length; ri++) {
        (function (reason) {
          var rBtn = document.createElement('button');
          rBtn.type = 'button';
          rBtn.textContent = reason;
          rBtn.setAttribute('data-adsos-feedback-action', 'report');
          rBtn.setAttribute('data-adsos-feedback-reason', reason);
          rBtn.style.cssText = 'background:' + panelChipBg + ';border:1px solid ' + panelChipBorder + ';border-radius:999px;color:' + panelChipFg + ';cursor:pointer;font-size:11px;font-weight:500;padding:4px 9px;min-height:24px;';
          rBtn.onclick = function (ev) {
            if (ev && typeof ev.preventDefault === 'function') ev.preventDefault();
            if (ev && typeof ev.stopPropagation === 'function') ev.stopPropagation();
            return submitFeedback('report', reason);
          };
          panel.appendChild(rBtn);
        })(reasons[ri]);
      }
      if (isNarrowOverlayBar && (safeDnsUrl || dnsIsBool)) {
        var panelDns = safeDnsUrl ? document.createElement('a') : document.createElement('button');
        panelDns.textContent = 'Do Not Sell';
        panelDns.setAttribute('data-adsos-panel-dns', '1');
        panelDns.setAttribute('aria-label', 'Do Not Sell or Share My Personal Information');
        if (safeDnsUrl) {
          panelDns.href = safeDnsUrl;
          panelDns.target = '_blank';
          panelDns.rel = 'noopener noreferrer';
        } else {
          panelDns.type = 'button';
          panelDns.onclick = function (ev) {
            if (ev && typeof ev.stopPropagation === 'function') ev.stopPropagation();
            var g = typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : null);
            var cmp = g && (g.AdsOSCMP || g.AdsosCMP);
            if (cmp && typeof cmp.open === 'function') cmp.open();
          };
        }
        panelDns.style.cssText = 'background:' + panelChipBg + ';border:1px solid ' + panelChipBorder + ';border-radius:999px;color:#93c5fd;text-decoration:none;cursor:pointer;font-size:11px;font-weight:600;padding:4px 9px;min-height:24px;display:inline-flex;align-items:center;';
        panel.appendChild(panelDns);
      }
      reportBtn.onclick = function (ev) {
        if (ev && typeof ev.preventDefault === 'function') ev.preventDefault();
        if (ev && typeof ev.stopPropagation === 'function') ev.stopPropagation();
        if (panel.style) {
          var nextOpen = panel.style.display !== 'flex';
          panel.style.display = nextOpen ? 'flex' : 'none';
          setCompactExpanded(nextOpen);
        }
      };
      right.appendChild(reportBtn);
    }
    if (showClose) {
      var hasCustomStyle44 = Boolean(decision.style && String(decision.style.style_id || decision.style.styleId || '') !== 'zone-controls');
      var closeMinPx = (opts.enforce44Close || isOverlayBar || hasCustomStyle44) ? 44 : (isStickyFmt ? 20 : 24);
      var closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.textContent = closeDelaySec > 0 ? (closeDelaySec + 's') : '✕';
      closeBtn.setAttribute('data-adsos-close', '1');
      closeBtn.setAttribute('aria-label', 'Close ad');
      if (closeDelaySec > 0) {
        closeBtn.disabled = true;
        closeBtn.setAttribute('aria-disabled', 'true');
        closeBtn.setAttribute('data-adsos-close-delay', String(closeDelaySec));
      } else {
        closeBtn.setAttribute('data-adsos-close-delay', '0');
      }
      closeBtn.style.cssText = 'position:relative;z-index:2147483647;pointer-events:auto;background:rgba(255,255,255,0.16);border:1px solid rgba(255,255,255,0.24);border-radius:999px;color:#ffffff;cursor:' + (closeDelaySec > 0 ? 'not-allowed' : 'pointer') + ';opacity:' + (closeDelaySec > 0 ? '0.65' : '1') + ';font-size:12px;font-weight:700;line-height:1;padding:0;min-width:' + closeMinPx + 'px;min-height:' + closeMinPx + 'px;display:inline-flex;align-items:center;justify-content:center;';
      if (closeDelaySec > 0 && typeof setInterval === 'function') {
        var closeRem = closeDelaySec;
        closeDelayTimer = setInterval(function () {
          closeRem -= 1;
          if (closeRem <= 0) {
            clearChromeTimers();
            closeBtn.disabled = false;
            if (typeof closeBtn.removeAttribute === 'function') closeBtn.removeAttribute('aria-disabled');
            closeBtn.setAttribute('data-adsos-close-delay', '0');
            closeBtn.textContent = '✕';
            if (closeBtn.style) {
              closeBtn.style.cursor = 'pointer';
              closeBtn.style.opacity = '1';
            }
          } else {
            closeBtn.setAttribute('data-adsos-close-delay', String(closeRem));
            closeBtn.textContent = closeRem + 's';
          }
        }, 1000);
      }
      closeBtn.onclick = function (ev) {
        if (ev && typeof ev.preventDefault === 'function') ev.preventDefault();
        if (ev && typeof ev.stopPropagation === 'function') ev.stopPropagation();
        if (closeBtn.disabled) return;
        cleanupSandboxListener();
        cancelTargetRefresh(dismissTarget);
        cancelTargetRefresh(container);
        var closeZid = opts.zoneId || (opts.config && opts.config.zoneId) || decision.servedZoneId || decision.requestedZoneId || decision.zoneId || '';
        if (closeZid && (isOverlayBar || isFixedPill || opts.isDismissible)) {
          recordZoneDismissCooldown(closeZid, opts.dismissCooldownSec || (opts.config && opts.config.dismissCooldownSec));
        }
        if (dismissTarget) {
          if (typeof dismissTarget.setAttribute === 'function') dismissTarget.setAttribute('data-adsos-closed', '1');
          dismissTarget.innerHTML = '';
          if (dismissTarget.style) {
            dismissTarget.style.display = 'none';
            dismissTarget.style.minHeight = '0px';
          }
          unregisterMountedSlot(dismissTarget);
          unregisterFixedEdgeOverlay(dismissTarget);
        }
        if (typeof opts.onClose === 'function') opts.onClose();
      };
      // UX-2 / §2.5: Support Escape key dismissal (both host document and sandbox iframe Escape bridge).
      if ((isOverlayBar || opts.enableEscapeDismiss === true) && typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
        escapeKeyListener = function (ev) {
          if (!ev || (ev.key !== 'Escape' && ev.keyCode !== 27)) return;
          if (closeBtn.disabled) return;
          if (typeof ev.preventDefault === 'function') ev.preventDefault();
          closeBtn.onclick(ev);
        };
        document.addEventListener('keydown', escapeKeyListener);
      }
      if ((isOverlayBar || opts.enableEscapeDismiss === true) && dismissTarget) {
        dismissTarget.__adsosEscapeClose__ = function (ev) {
          if (closeBtn.disabled) return;
          closeBtn.onclick(ev);
        };
      }
      right.appendChild(closeBtn);
    }
    bar.appendChild(right);
    if (panel) bar.appendChild(panel);
    if (!opts.deferAttach) {
      container.appendChild(bar);
    }
    return bar;
  }

  function renderPassbackHtml(container, passbackHtml, width, height) {
    if (!passbackHtml || !String(passbackHtml).trim()) {
      collapseEmptySlot(container, '');
      return null;
    }
    var w = width && width > 0 ? width : 300;
    var h = height && height > 0 ? height : 250;
    var pbWrap = document.createElement('div');
    pbWrap.setAttribute('data-adsos-passback', '1');
    pbWrap.style.cssText = 'position:relative;width:' + w + 'px;height:' + h + 'px;aspect-ratio:' + w + '/' + h + ';overflow:hidden;';
    var iframe = document.createElement('iframe');
    iframe.width = String(w);
    iframe.height = String(h);
    iframe.setAttribute('sandbox', 'allow-popups');
    iframe.setAttribute('referrerpolicy', 'no-referrer');
    iframe.setAttribute('data-adsos-passback-frame', '1');
    iframe.style.cssText = 'border:0;display:block;width:' + w + 'px;height:' + h + 'px;';
    var safeHtml = stripInlineScripts(passbackHtml || '');
    iframe.srcdoc = '<!DOCTYPE html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; img-src https: data:; base-uri \'none\'; form-action \'none\'"><style>html,body{margin:0;padding:0;overflow:hidden}</style></head><body>' + safeHtml + '</body></html>';
    pbWrap.appendChild(iframe);
    container.appendChild(pbWrap);
    return pbWrap;
  }

  function renderGamPassback(container, gamPayload, width, height) {
    var gp = gamPayload && typeof gamPayload === 'object' ? gamPayload : {};
    var adUnit = String(gp.adUnitPath || gp.ad_unit_path || gp.ad_unit || gp.adUnit || '').trim();
    if (!adUnit || !/^\/[A-Za-z0-9_.,/\-]{1,256}$/.test(adUnit)) {
      return renderPassbackHtml(container, '', width, height);
    }
    var w = width && width > 0 ? width : 300;
    var h = height && height > 0 ? height : 250;
    var rawSizes = Array.isArray(gp.sizes) && gp.sizes.length ? gp.sizes : [[w, h]];
    var safeSizes = [];
    for (var i = 0; i < rawSizes.length; i++) {
      var pair = rawSizes[i];
      if (Array.isArray(pair) && pair.length === 2 && Number(pair[0]) > 0 && Number(pair[1]) > 0) {
        safeSizes.push([Math.floor(Number(pair[0])), Math.floor(Number(pair[1]))]);
      }
    }
    if (!safeSizes.length) safeSizes.push([w, h]);
    var safeTargeting = {};
    if (gp.targeting && typeof gp.targeting === 'object') {
      Object.keys(gp.targeting).slice(0, 20).forEach(function (k) {
        if (!/^[A-Za-z0-9_.-]{1,64}$/.test(k)) return;
        var v = gp.targeting[k];
        if (Array.isArray(v)) {
          safeTargeting[k] = v.slice(0, 10).map(function (item) { return String(item).slice(0, 128); });
        } else if (v !== undefined && v !== null) {
          safeTargeting[k] = String(v).slice(0, 128);
        }
      });
    }
    var pbWrap = document.createElement('div');
    pbWrap.setAttribute('data-adsos-passback', '1');
    pbWrap.setAttribute('data-adsos-passback-type', 'gam_passback');
    pbWrap.style.cssText = 'position:relative;width:' + w + 'px;height:' + h + 'px;aspect-ratio:' + w + '/' + h + ';overflow:hidden;';
    var iframe = document.createElement('iframe');
    iframe.width = String(w);
    iframe.height = String(h);
    iframe.setAttribute('sandbox', 'allow-scripts allow-popups allow-popups-to-escape-sandbox');
    iframe.setAttribute('referrerpolicy', 'no-referrer');
    iframe.setAttribute('data-adsos-passback-frame', '1');
    iframe.setAttribute('data-adsos-gam-unit', adUnit);
    iframe.style.cssText = 'border:0;display:block;width:' + w + 'px;height:' + h + 'px;';
    var slotId = 'adsos-gam-pb-slot';
    var cfgJson = JSON.stringify({ adUnit: adUnit, sizes: safeSizes, targeting: safeTargeting, slotId: slotId }).replace(/</g, '\\u003c');
    var csp = "default-src 'none'; script-src 'unsafe-inline' https://securepubads.g.doubleclick.net; style-src 'unsafe-inline'; frame-src https:; img-src https: data:; connect-src https://securepubads.g.doubleclick.net; base-uri 'none'; form-action 'none'";
    iframe.srcdoc =
      '<!DOCTYPE html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="' + csp + '">' +
      '<style>html,body{margin:0;padding:0;overflow:hidden}</style>' +
      '<script async src="https://securepubads.g.doubleclick.net/tag/js/gpt.js"><\/script>' +
      '</head><body><div id="' + slotId + '"></div>' +
      '<script>(function(){var c=' + cfgJson + ';window.googletag=window.googletag||{cmd:[]};window.googletag.cmd.push(function(){' +
      'var slot=window.googletag.definePassback(c.adUnit,c.sizes);' +
      'Object.keys(c.targeting||{}).forEach(function(k){slot.setTargeting(k,c.targeting[k]);});' +
      'slot.display();});})();<\/script></body></html>';
    pbWrap.appendChild(iframe);
    container.appendChild(pbWrap);
    return pbWrap;
  }

  function renderAd(container, decision, endpoint, options) {
    var d = decision || {};
    var width = d.width && d.width > 0 ? d.width : 300;
    var height = d.height && d.height > 0 ? d.height : 250;
    var opts = options || {};
    var wasClosedByAdsos = typeof container.getAttribute === 'function' && container.getAttribute('data-adsos-closed') === '1';
    if (typeof container.__adsosCleanupCompliance__ === 'function') {
      try { container.__adsosCleanupCompliance__(); } catch (_) {}
      container.__adsosCleanupCompliance__ = null;
    }
    if (typeof container.__adsosSandboxBridge__ === 'function') {
      if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
        window.removeEventListener('message', container.__adsosSandboxBridge__);
      }
      container.__adsosSandboxBridge__ = null;
    }
    container.__adsosRevealCompliance__ = null;
    container.innerHTML = '';
    // STY-04: restore container visibility on re-render after prior AdsOS close,
    // without forcefully unhiding publisher-hidden (display:none) slots.
    if (typeof container.removeAttribute === 'function') {
      container.removeAttribute('data-adsos-closed');
      container.removeAttribute('data-adsos-muted');
      container.removeAttribute('data-adsos-skipped');
      container.removeAttribute('data-adsos-style-fallback');
    }
    if (container.style) {
      if (wasClosedByAdsos) container.style.display = '';
      if (container.style.padding === '0px') container.style.padding = '';
      if (container.style.border === '0px') container.style.border = '';
    }
    restoreCollapsedAdAncestors(container);
    var styleInfo = validateStylePackage(d.style);
    if (d.style && !styleInfo.active && typeof container.setAttribute === 'function') {
      container.setAttribute('data-adsos-style-fallback', styleInfo.reason || 'unsupported');
    }
    var zc = normalizeZoneControls(d.zoneControls || d.zone_controls || opts.zoneControls);
    var themeCtx = detectHostThemeContext(container, styleInfo.active ? styleInfo.tokens : null, zc);
    var measuredWidth = 0;
    try {
      if (container && typeof container.clientWidth === 'number' && container.clientWidth > 0) {
        measuredWidth = container.clientWidth;
      } else if (container && typeof container.offsetWidth === 'number' && container.offsetWidth > 0) {
        measuredWidth = container.offsetWidth;
      } else if (container && typeof container.getBoundingClientRect === 'function') {
        var cRect = container.getBoundingClientRect();
        if (cRect && cRect.width > 0) measuredWidth = Math.round(cRect.width);
      }
    } catch (_) {}
    var themeOpts = {
      theme: themeCtx.theme,
      themeMode: themeCtx.themeMode,
      darkMode: themeCtx.darkMode,
      tokens: themeCtx.tokens,
      zoneControls: zc,
      containerWidth: measuredWidth,
    };
    var effectivePres = normalizeClientPresentation(d.presentation || '');
    if (!effectivePres && Array.isArray(d.products) && d.products.length > 0) {
      effectivePres = 'dpa';
    } else if (!effectivePres && String(d.kind || '').toLowerCase() === 'native_assets') {
      effectivePres = 'native_widget';
    }
    var fmtTpl = buildFormatTemplate(effectivePres, d, '', themeOpts);
    // §2.3: Exclude static tall images (e.g., 300x250/336x280/250x250) on <=100px mobile overlays
    // when no structured reflow metadata is available (never center-crop away 60% of the ad).
    if (fmtTpl && fmtTpl.mobileOverlayTallExcluded) {
      collapseEmptySlot(container, 'mobile_overlay_tall_image_excluded');
      if (typeof opts.onMobileOverlayExcluded === 'function') {
        opts.onMobileOverlayExcluded('mobile_overlay_tall_image_excluded');
      }
      return null;
    }
    // UX-4 / V2: Cap sticky_bar height & mobile floating/slider height to compact viewport-safe limits.
    if (fmtTpl && fmtTpl.cappedHeight > 0 && height > fmtTpl.cappedHeight) {
      height = fmtTpl.cappedHeight;
    }
    // Wave 40 §2.4: Expand 2-zone long-CTA in_page_push iframe height so the bottom CTA row is never clipped;
    // on desktop in_page_push widen to 368x108 so 2-line titles render without truncation.
    if (fmtTpl && fmtTpl.pushTwoZone && height < 136) {
      height = 136;
    } else if (fmtTpl && fmtTpl.format === 'in_page_push' && !isMobileViewport()) {
      if (width < 368) width = 368;
      if (height < 108) height = 108;
    }
    var rawKindPre = String(d.kind || '').toLowerCase();
    var isFluidPre = Boolean(fmtTpl && fmtTpl.fluidHeight) || rawKindPre === 'native_assets' || rawKindPre === 'dpa' || String(d.format || '').toLowerCase() === 'dpa' || String(d.format || '').toLowerCase() === 'native';
    var isRespPre = Boolean(fmtTpl && fmtTpl.responsiveFrame);
    var isFloatingCorner = Boolean(fmtTpl && (fmtTpl.format === 'in_page_push' || fmtTpl.format === 'floating' || fmtTpl.format === 'layer' || fmtTpl.format === 'slider'));
    var isStickyBar = Boolean(fmtTpl && fmtTpl.format === 'sticky_bar');
    var isFixedChromePre = Boolean(fmtTpl && (fmtTpl.isFullViewportOverlay || isStickyBar || isFloatingCorner));
    var isPushLight = Boolean(fmtTpl && fmtTpl.format === 'in_page_push' && !themeCtx.darkMode);
    var frameInitBg = (fmtTpl && fmtTpl.format === 'in_page_push')
      ? (isPushLight ? 'rgba(255,255,255,0.96)' : 'rgba(15,23,42,0.94)')
      : (themeCtx.tokens.bg_color || (themeCtx.darkMode ? '#0f172a' : 'transparent'));
    var frameInitText = (fmtTpl && fmtTpl.format === 'in_page_push')
      ? (isPushLight ? '#0f172a' : '#f8fafc')
      : (themeCtx.tokens.text_color || (themeCtx.darkMode ? '#f8fafc' : '#0f172a'));
    var frameColorScheme = themeCtx.darkMode ? 'dark' : 'light';
    var attrFluidMode = typeof container.getAttribute === 'function'
      ? String(container.getAttribute('data-adsos-size-mode') || container.getAttribute('data-size-mode') || '').toLowerCase().trim()
      : '';
    var cfgFluidMode = String((opts.config && (opts.config.sizeMode || opts.config.size_mode)) || opts.sizeMode || '').toLowerCase().trim();
    var isFluidContainer = attrFluidMode === 'fluid' || attrFluidMode === 'responsive' || cfgFluidMode === 'fluid' || cfgFluidMode === 'responsive';
    var wantResponsiveScale = Boolean(zc.responsiveScale === true || d.responsive === true || isFluidContainer);
    var containerDisplay = '';
    var containerHasPadding = false;
    try {
      if (container && container.style && container.style.display) {
        containerDisplay = String(container.style.display).trim().toLowerCase();
      }
      if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
        var ccs = window.getComputedStyle(container);
        if (ccs) {
          if (ccs.display) containerDisplay = String(ccs.display).trim().toLowerCase();
          var cpl = parseFloat(ccs.paddingLeft || '0') || 0;
          var cpr = parseFloat(ccs.paddingRight || '0') || 0;
          var cpt = parseFloat(ccs.paddingTop || '0') || 0;
          var cpb = parseFloat(ccs.paddingBottom || '0') || 0;
          if (cpl > 0 || cpr > 0 || cpt > 0 || cpb > 0) containerHasPadding = true;
        }
      }
    } catch (_) {}
    var isContainerFlexOrGrid = containerDisplay === 'flex' || containerDisplay === 'inline-flex' || containerDisplay === 'grid' || containerDisplay === 'inline-grid';
    var isPureImagePre = Boolean(
      rawKindPre !== 'video' &&
      !d.videoUrl &&
      !(Boolean(d.html) && !isSynthesizedNativeCardHtml(d)) &&
      !(d.bundleUrl || d.bundle_url || d.bundleIndexUrl) &&
      d.imageUrl &&
      !(fmtTpl && fmtTpl.mobileOverlayReflowed) &&
      !(styleInfo.active && styleInfo.layout) &&
      !(Array.isArray(d.products) && d.products.length > 0)
    );
    var needsTightInlineFrame = Boolean(
      !fmtTpl &&
      !isFixedChromePre &&
      !isFluidPre &&
      !isRespPre &&
      typeof document !== 'undefined' &&
      typeof document.createElement === 'function' &&
      (isContainerFlexOrGrid || containerHasPadding || isFluidContainer || wantResponsiveScale || (measuredWidth > 0 && measuredWidth > width + 2))
    );
    // Exact width x height (0px inflation) with position:relative;overflow:hidden on standard IAB slots;
    // fluid height on native/DPA/carousel; 0px flow height on fixed-edge sticky/push/floating placeholders & overlays.
    if (container.style) {
      container.style.aspectRatio = '';
      container.style.maxHeight = '';
      container.style.height = '';
      if (fmtTpl && fmtTpl.isFullViewportOverlay) {
        container.style.minHeight = '';
      } else if (isFloatingCorner || isStickyBar) {
        // UX-4 / V3: Fixed-edge sticky_bar/push/floating/slider host placeholder takes 0px flow height and never blocks clicks.
        container.style.minHeight = '0px';
        container.style.height = 'auto';
        container.style.pointerEvents = 'none';
      } else if (isFluidPre) {
        ensurePositionedContainer(container);
        container.style.minHeight = height > 0 ? (height + 'px') : '';
      } else if (isRespPre) {
        ensurePositionedContainer(container);
        container.style.minHeight = '';
      } else if (!isFixedChromePre) {
        ensurePositionedContainer(container);
        container.style.boxSizing = 'border-box';
        if (needsTightInlineFrame && isContainerFlexOrGrid) {
          // Keep publisher's flex/grid container geometry intact; tightFrame holds exact creative dimensions + badge.
          container.style.minHeight = '';
        } else {
          container.style.overflow = 'hidden';
          if (wantResponsiveScale) {
            container.style.width = width + 'px';
            container.style.maxWidth = '100%';
            container.style.height = height + 'px';
            container.style.minHeight = '';
            if (isFluidContainer) {
              container.style.marginLeft = 'auto';
              container.style.marginRight = 'auto';
            }
          } else if (isPureImagePre && measuredWidth > 0 && measuredWidth < width) {
            container.style.width = width + 'px';
            container.style.maxWidth = '100%';
            container.style.aspectRatio = width + ' / ' + height;
            container.style.height = 'auto';
            container.style.minHeight = '';
          } else {
            container.style.width = width + 'px';
            container.style.height = height + 'px';
            container.style.maxWidth = '100%';
            container.style.minHeight = height + 'px';
          }
        }
      } else {
        container.style.minHeight = '0px';
      }
    }
    var passbackType = String(d.passbackType || d.passback_type || '').toLowerCase();
    var gamPassback = d.gamPassback || d.gam_passback || null;
    if (!gamPassback && zc.gamAdUnit && !d.html && !d.bundleUrl && !d.imageUrl && !d.videoUrl && !(Array.isArray(d.products) && d.products.length)) {
      gamPassback = { adUnitPath: zc.gamAdUnit, sizes: [[width, height]] };
    }
    if ((passbackType === 'gam_passback' || gamPassback) && !d.html && !d.bundleUrl) {
      container.__adsosViewTarget__ = container;
      return renderGamPassback(container, gamPassback || d, width, height);
    }
    var passbackHtml = d.passbackHtml || d.passback_html || '';
    if ((d.passback === true || passbackHtml) && !d.html && !d.bundleUrl) {
      container.__adsosViewTarget__ = container;
      return renderPassbackHtml(container, passbackHtml, width, height);
    }
    var hasAnyCreativePayload = Boolean(
      (styleInfo.active && styleInfo.l3Url) ||
      d.html || d.bundleUrl || d.bundle_url || d.bundleIndexUrl ||
      d.imageUrl || d.posterUrl || d.poster_url || d.videoUrl || d.title || d.body ||
      (Array.isArray(d.products) && d.products.length > 0) ||
      (Array.isArray(d.items) && d.items.length > 0) ||
      opts.sandboxOrigin || d.sandboxOrigin || opts.useRemoteSandboxFrame
    );
    if (!hasAnyCreativePayload) {
      collapseEmptySlot(container, '');
      return null;
    }
    var isBoundCustomStylePkg = Boolean(styleInfo.active && styleInfo.styleId && styleInfo.styleId !== 'zone-controls');
    var compDecision = isBoundCustomStylePkg
      ? Object.assign({}, d, {
          compliance: Object.assign({
            ad_label_required: true,
            one_click_close_required: true,
          }, d.compliance || {}, {
            ad_label_required: true,
            one_click_close_required: true,
          }),
        })
      : d;
    var compOptsExtra = isBoundCustomStylePkg ? { enforce44Close: true, themeOpts: themeOpts, zoneControls: zc } : { themeOpts: themeOpts, zoneControls: zc };

    var mount = container;
    var isOverlay = Boolean(fmtTpl && isFullscreenModalPresentation(fmtTpl.format));
    var isFixedChrome = Boolean(fmtTpl && (isOverlay || fmtTpl.format === 'sticky_bar' || isFloatingCorner));
    var isImmediatePushCard = Boolean(fmtTpl && fmtTpl.format === 'in_page_push' && (d.title || d.body));
    var deferCompAttach = Boolean(opts.deferComplianceUntilRendered === true && !isOverlay && !isImmediatePushCard);
    var overlayCardWidth = isOverlay ? Math.max(width, 320) : width;
    var needsEndCardFrame = Boolean(isOverlay && fmtTpl && fmtTpl.format !== 'takeover' && fmtTpl.format !== 'rewarded' && (width < 320 || height < 320));
    var countdownTimer = null;
    var rewardVisListener = null;
    var parentScrollCleanup = null;
    var outStreamObserver = null;
    var responsiveCleanup = null;
    var modalA11yCleanup = null;
    var inlineComplianceBar = null;
    var activeCompBar = null;
    var compAttachParent = null;
    var tightFrame = null;
    function clearFormatTimers() {
      if (countdownTimer) {
        clearInterval(countdownTimer);
        countdownTimer = null;
      }
      if (rewardVisListener && typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
        document.removeEventListener('visibilitychange', rewardVisListener);
        rewardVisListener = null;
      }
      if (typeof modalA11yCleanup === 'function') {
        try { modalA11yCleanup(); } catch (_) {}
        modalA11yCleanup = null;
      }
      if (typeof parentScrollCleanup === 'function') {
        parentScrollCleanup();
        parentScrollCleanup = null;
      }
      if (outStreamObserver && typeof outStreamObserver.disconnect === 'function') {
        outStreamObserver.disconnect();
        outStreamObserver = null;
      }
      if (typeof responsiveCleanup === 'function') {
        responsiveCleanup();
        responsiveCleanup = null;
      }
      if (inlineComplianceBar && typeof inlineComplianceBar.__adsosCleanup__ === 'function') {
        inlineComplianceBar.__adsosCleanup__();
      }
      if (activeCompBar && activeCompBar !== inlineComplianceBar && typeof activeCompBar.__adsosCleanup__ === 'function') {
        activeCompBar.__adsosCleanup__();
      }
    }
    var overlayClosed = false;
    var wrappedOnClose = function () {
      overlayClosed = true;
      nextSlotGeneration(container);
      clearFormatTimers();
      unregisterFixedEdgeOverlay(container);
      if (isOverlay) releaseFullscreenModalMutex(container);
      if (typeof opts.onClose === 'function') opts.onClose();
    };
    if (fmtTpl && typeof document !== 'undefined') {
      var wrapper = document.createElement('div');
      wrapper.setAttribute('data-adsos-format', fmtTpl.format);
      wrapper.setAttribute('role', fmtTpl.role);
      if (isOverlay) {
        wrapper.setAttribute('aria-modal', 'true');
        wrapper.setAttribute('tabindex', '-1');
      }
      wrapper.style.cssText = fmtTpl.style;
      if (fmtTpl.fluidHeight && isContainerFlexOrGrid && wrapper.style) {
        wrapper.style.flex = '1 1 100%';
        wrapper.style.minWidth = '0';
      }
      var compBarEl = null;
      container.appendChild(wrapper);
      mount = wrapper;
      compAttachParent = wrapper;
      // STY-04: observe the visible overlay/fixed element itself rather than the host placeholder.
      container.__adsosViewTarget__ = isFixedChrome ? wrapper : container;
      // §2.5: Fullscreen modal A11y — focus entry, Tab trap, body scroll lock, focus/scroll restore on close.
      if (isOverlay) {
        activeFullscreenModalSlot = container;
        var prevFocusEl = (typeof document !== 'undefined' && document.activeElement) ? document.activeElement : null;
        var prevBodyOverflow = (typeof document !== 'undefined' && document.body && document.body.style) ? document.body.style.overflow : null;
        if (typeof document !== 'undefined' && document.body && document.body.style) {
          document.body.style.overflow = 'hidden';
        }
        var getModalFocusables = function () {
          if (typeof wrapper.querySelectorAll !== 'function') return [];
          var nodes = wrapper.querySelectorAll('button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])');
          var list = [];
          for (var fi = 0; fi < nodes.length; fi++) {
            var fn = nodes[fi];
            if (!fn) continue;
            if (typeof fn.getClientRects === 'function' && fn.getClientRects().length === 0) continue;
            list.push(fn);
          }
          return list;
        };
        var tabTrapListener = function (ev) {
          if (!ev || ev.key !== 'Tab') return;
          var focusables = getModalFocusables();
          if (!focusables || focusables.length === 0) {
            if (typeof ev.preventDefault === 'function') ev.preventDefault();
            if (typeof wrapper.focus === 'function') wrapper.focus();
            return;
          }
          var firstEl = focusables[0];
          var lastEl = focusables[focusables.length - 1];
          var activeEl = document.activeElement;
          var insideWrapper = Boolean(activeEl && typeof wrapper.contains === 'function' && wrapper.contains(activeEl));
          if (!insideWrapper) {
            if (typeof ev.preventDefault === 'function') ev.preventDefault();
            var targetEl = ev.shiftKey ? lastEl : firstEl;
            if (typeof targetEl.focus === 'function') targetEl.focus();
            return;
          }
          if (ev.shiftKey) {
            if (activeEl === firstEl || activeEl === wrapper) {
              if (typeof ev.preventDefault === 'function') ev.preventDefault();
              if (typeof lastEl.focus === 'function') lastEl.focus();
            }
          } else {
            if (activeEl === lastEl) {
              if (typeof ev.preventDefault === 'function') ev.preventDefault();
              if (typeof firstEl.focus === 'function') firstEl.focus();
            }
          }
        };
        var focusInTrapListener = function (ev) {
          var target = ev && ev.target ? ev.target : (typeof document !== 'undefined' ? document.activeElement : null);
          if (!target || (typeof wrapper.contains === 'function' && wrapper.contains(target))) return;
          var focusables = getModalFocusables();
          var fallbackFocus = (focusables && focusables.length > 0) ? focusables[0] : wrapper;
          if (fallbackFocus && typeof fallbackFocus.focus === 'function') {
            try { fallbackFocus.focus(); } catch (_) {}
          }
        };
        if (typeof document.addEventListener === 'function') {
          document.addEventListener('keydown', tabTrapListener);
          document.addEventListener('focusin', focusInTrapListener, true);
        }
        modalA11yCleanup = function () {
          if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
            document.removeEventListener('keydown', tabTrapListener);
            document.removeEventListener('focusin', focusInTrapListener, true);
          }
          if (prevBodyOverflow !== null && typeof document !== 'undefined' && document.body && document.body.style) {
            document.body.style.overflow = prevBodyOverflow;
          }
          if (
            prevFocusEl &&
            prevFocusEl.isConnected !== false &&
            typeof prevFocusEl.focus === 'function' &&
            String(prevFocusEl.tagName || '').toUpperCase() !== 'IFRAME' &&
            !(prevFocusEl.closest && prevFocusEl.closest('[data-adsos-format], [data-adsos-compliance]'))
          ) {
            try { prevFocusEl.focus(); } catch (_) {}
          }
          releaseFullscreenModalMutex(container);
        };
      }
      if (isFixedEdgeOverlayFormat(fmtTpl.format)) {
        registerFixedEdgeOverlay(container, wrapper, fmtTpl.format, height, {
          width: width,
          onCollisionYield: opts.onCollisionYield,
          avoidInlineCollision: opts.avoidInlineCollision !== false && !(opts.config && opts.config.avoidInlineCollision === false),
        });
      }
      if (!isFixedChrome) {
        compBarEl = renderComplianceChrome(wrapper, compDecision, endpoint, Object.assign({}, opts, compOptsExtra, { format: fmtTpl.format, isDismissible: Boolean(fmtTpl.dismissible), dismissTarget: container, onClose: wrappedOnClose, deferAttach: deferCompAttach }));
        inlineComplianceBar = compBarEl;
      } else {
        compBarEl = renderComplianceChrome(wrapper, compDecision, endpoint, Object.assign({}, opts, compOptsExtra, {
          format: fmtTpl.format,
          isOverlay: isOverlay,
          isFixedChrome: true,
          enableEscapeDismiss: isFloatingCorner,
          cardWidth: isOverlay ? overlayCardWidth : 0,
          isDismissible: Boolean(fmtTpl.dismissible),
          dismissTarget: container,
          onClose: wrappedOnClose,
          deferAttach: deferCompAttach,
        }));
      }
      activeCompBar = compBarEl;
      if (isOverlay && typeof wrapper.focus === 'function') {
        try {
          var firstFocusable = (typeof wrapper.querySelector === 'function')
            ? (wrapper.querySelector('[data-adsos-close="1"]:not([disabled])') || wrapper.querySelector('button:not([disabled]), a[href]'))
            : null;
          if (firstFocusable && typeof firstFocusable.focus === 'function') firstFocusable.focus();
          else wrapper.focus();
        } catch (_) {}
      }
      if ((fmtTpl.format === 'interstitial_countdown' || fmtTpl.format === 'rewarded_card' || fmtTpl.format === 'rewarded') && typeof document.createElement === 'function') {
        var isRewardedFmt = fmtTpl.format === 'rewarded_card' || fmtTpl.format === 'rewarded';
        var rpPolicySec = (d.rewardPolicy && (d.rewardPolicy.minWatchSec || d.rewardPolicy.min_watch_sec || d.rewardPolicy.countdownSec || d.rewardPolicy.countdown_sec)) ||
          (d.reward_policy && (d.reward_policy.minWatchSec || d.reward_policy.min_watch_sec || d.reward_policy.countdownSec || d.reward_policy.countdown_sec));
        var rawSec = typeof opts.countdownSec === 'number'
          ? Math.max(0, Math.floor(opts.countdownSec))
          : (isRewardedFmt && typeof rpPolicySec === 'number' && rpPolicySec > 0 ? Math.floor(rpPolicySec) : (fmtTpl.countdownSec || 5));
        // Interstitials stay strictly capped at <=5s (CBA/IAB LEAN); rewarded ads respect policy/video watch duration up to 60s.
        var totalSec = isRewardedFmt ? Math.min(60, rawSec) : Math.min(5, rawSec);
        var secLeft = totalSec;
        if (secLeft > 0) {
          var ringCirc = 50.265;
          var cdBadge = document.createElement('span');
          cdBadge.setAttribute('data-adsos-countdown', '1');
          cdBadge.setAttribute('data-adsos-countdown-remaining', String(secLeft));
          cdBadge.style.cssText = 'display:inline-flex;align-items:center;gap:5px;padding:2px 8px 2px 4px;border-radius:999px;background:rgba(255,255,255,0.12);border:1px solid rgba(255,255,255,0.18);color:#f8fafc;font-size:11px;font-weight:700;font-family:system-ui,-apple-system,sans-serif;';
          var cdDoc = document;
          function updateCountdownRingDom(el, rem) {
            var frac = totalSec > 0 ? Math.max(0, Math.min(1, rem / totalSec)) : 0;
            var dashOffset = (ringCirc * (1 - frac)).toFixed(2);
            el.textContent = '';
            var doc = (el && el.ownerDocument) || cdDoc || (typeof document !== 'undefined' ? document : null);
            if (!doc || typeof doc.createElement !== 'function') {
              el.textContent = String(rem) + 's';
              return;
            }
            var svgNS = 'http://www.w3.org/2000/svg';
            var mkSvg = function (tag) {
              return typeof doc.createElementNS === 'function' ? doc.createElementNS(svgNS, tag) : doc.createElement(tag);
            };
            var svg = mkSvg('svg');
            svg.setAttribute('width', '18');
            svg.setAttribute('height', '18');
            svg.setAttribute('viewBox', '0 0 20 20');
            if (svg.style) svg.style.cssText = 'transform:rotate(-90deg);display:block';
            var bgCircle = mkSvg('circle');
            bgCircle.setAttribute('cx', '10');
            bgCircle.setAttribute('cy', '10');
            bgCircle.setAttribute('r', '8');
            bgCircle.setAttribute('fill', 'none');
            bgCircle.setAttribute('stroke', 'rgba(255,255,255,0.2)');
            bgCircle.setAttribute('stroke-width', '2.2');
            var fgCircle = mkSvg('circle');
            fgCircle.setAttribute('cx', '10');
            fgCircle.setAttribute('cy', '10');
            fgCircle.setAttribute('r', '8');
            fgCircle.setAttribute('fill', 'none');
            fgCircle.setAttribute('stroke', '#38bdf8');
            fgCircle.setAttribute('stroke-width', '2.2');
            fgCircle.setAttribute('stroke-linecap', 'round');
            fgCircle.setAttribute('stroke-dasharray', String(ringCirc));
            fgCircle.setAttribute('stroke-dashoffset', dashOffset);
            svg.appendChild(bgCircle);
            svg.appendChild(fgCircle);
            var txtSpan = doc.createElement('span');
            txtSpan.textContent = String(rem) + 's';
            el.appendChild(svg);
            el.appendChild(txtSpan);
          }
          updateCountdownRingDom(cdBadge, secLeft);
          var rewardPill = null;
          var rpObj = d.rewardPolicy || d.reward_policy || null;
          var rewardLabel = formatRewardLabel(rpObj);
          var setRewardState = function (st, labelTxt) {
            if (typeof container.setAttribute === 'function') {
              container.setAttribute('data-adsos-reward-state', st);
            }
            if (rewardPill) {
              rewardPill.setAttribute('data-adsos-reward-state', st);
              if (labelTxt) rewardPill.textContent = labelTxt;
              if (st === 'verifying') {
                rewardPill.style.background = 'rgba(250,204,21,0.22)';
                rewardPill.style.borderColor = 'rgba(250,204,21,0.5)';
                rewardPill.style.color = '#fef9c3';
              } else if (st === 'granted') {
                rewardPill.setAttribute('data-adsos-reward-unlocked', '1');
                rewardPill.style.background = '#047857';
                rewardPill.style.borderColor = '#34d399';
                rewardPill.style.color = '#ffffff';
              } else if (st === 'rejected') {
                rewardPill.setAttribute('data-adsos-reward-unlocked', '0');
                rewardPill.style.background = 'rgba(239,68,68,0.25)';
                rewardPill.style.borderColor = 'rgba(248,113,113,0.55)';
                rewardPill.style.color = '#fecaca';
              }
            }
            if (typeof opts.onRewardStateChange === 'function') {
              try { opts.onRewardStateChange(st, rpObj || { rewardLabel: rewardLabel }); } catch (_) {}
            }
          };
          if (isRewardedFmt) {
            rewardPill = document.createElement('span');
            rewardPill.setAttribute('data-adsos-reward-status', '1');
            if (rpObj && (rpObj.rewardItem || rpObj.reward_item)) {
              rewardPill.setAttribute('data-adsos-reward-item', String(rpObj.rewardItem || rpObj.reward_item));
            }
            if (rpObj && (rpObj.rewardAmount !== undefined || rpObj.reward_amount !== undefined)) {
              rewardPill.setAttribute('data-adsos-reward-amount', String(rpObj.rewardAmount !== undefined ? rpObj.rewardAmount : rpObj.reward_amount));
            }
            rewardPill.style.cssText = 'display:inline-flex;align-items:center;padding:2px 9px;border-radius:999px;background:rgba(56,189,248,0.18);border:1px solid rgba(56,189,248,0.42);color:#e0f2fe;font-size:10px;font-weight:700;white-space:nowrap;';
            setRewardState('watching', 'Watch ' + secLeft + 's for ' + rewardLabel);
          }
          if (compBarEl && compBarEl.__adsosLeftSlot__) {
            compBarEl.__adsosLeftSlot__.appendChild(cdBadge);
            if (rewardPill) compBarEl.__adsosLeftSlot__.appendChild(rewardPill);
          } else {
            cdBadge.style.cssText = 'position:relative;z-index:2147483646;display:inline-flex;align-items:center;gap:5px;padding:3px 10px;border-radius:999px;background:rgba(15,23,42,.88);color:#fff;font-size:11px;font-weight:700;font-family:system-ui,sans-serif;margin-bottom:4px;';
            wrapper.appendChild(cdBadge);
            if (rewardPill) wrapper.appendChild(rewardPill);
          }
          // P1-E / P1-12: Pause rewarded countdown & sandbox iframe video when page is backgrounded; never credit poster_only video failures.
          var rewardPaused = typeof document !== 'undefined' && document.visibilityState === 'hidden';
          rewardVisListener = function () {
            rewardPaused = document.visibilityState !== 'visible';
            try {
              var rv = wrapper.querySelector && wrapper.querySelector('video');
              if (rv) {
                if (rewardPaused) rv.pause();
                else if (typeof rv.play === 'function') { var p = rv.play(); if (p && p.catch) p.catch(function () {}); }
              }
              var rIfr = wrapper.querySelector && wrapper.querySelector('iframe');
              if (rIfr && rIfr.contentWindow && typeof rIfr.contentWindow.postMessage === 'function') {
                rIfr.contentWindow.postMessage({ type: 'adsos-video-visibility', visible: !rewardPaused }, '*');
              }
            } catch (_) {}
          };
          if (isRewardedFmt && typeof document.addEventListener === 'function') {
            document.addEventListener('visibilitychange', rewardVisListener);
          }
          var rewardGen = typeof container.__adsosGen__ === 'number' ? container.__adsosGen__ : null;
          var rewardVerifyState = 'idle';
          var verifyAndGrantReward = function () {
            if (rewardVerifyState === 'verifying' || rewardVerifyState === 'granted') return;
            if (overlayClosed || container.isConnected === false) return;
            if (rewardGen !== null && container.__adsosGen__ !== rewardGen) return;
            var renderModeAttr = typeof container.getAttribute === 'function' ? container.getAttribute('data-adsos-render-mode') : '';
            if (fmtTpl.format === 'rewarded' && renderModeAttr === 'poster_only') {
              rewardVerifyState = 'rejected';
              setRewardState('rejected', 'Reward unavailable');
              return;
            }
            if (!isRewardedFmt) {
              rewardVerifyState = 'granted';
              if (typeof opts.onCountdownComplete === 'function') opts.onCountdownComplete(rpObj || { rewardLabel: rewardLabel });
              return;
            }
            rewardVerifyState = 'verifying';
            setRewardState('verifying', 'Verifying ' + rewardLabel + '...');
            var verifyFn = typeof opts.verifyRewardCompletion === 'function' ? opts.verifyRewardCompletion : null;
            if (verifyFn) {
              Promise.resolve().then(function () {
                return verifyFn({
                  requestId: d.requestId || '',
                  eventType: fmtTpl.format === 'rewarded' ? 'vast_complete' : 'reward_complete',
                  watchPct: 100,
                });
              }).then(function (vres) {
                if (overlayClosed || container.isConnected === false || (rewardGen !== null && container.__adsosGen__ !== rewardGen)) {
                  rewardVerifyState = 'cancelled';
                  return;
                }
                var rwStatus = String((vres && vres.reward_status) || '').trim().toLowerCase();
                var isRewardReplay = rwStatus === 'replay';
                var granted = Boolean(vres && !isRewardReplay && (vres.reward_claimed === true || rwStatus === 'claimed' || vres.granted === true));
                if (granted) {
                  rewardVerifyState = 'granted';
                  setRewardState('granted', rewardLabel + ' Unlocked ✓');
                  if (typeof opts.onCountdownComplete === 'function') opts.onCountdownComplete(Object.assign({}, rpObj || { rewardLabel: rewardLabel }, vres));
                } else {
                  rewardVerifyState = 'rejected';
                  setRewardState('rejected', isRewardReplay ? 'Reward already claimed' : 'Reward verification rejected');
                }
              }, function () {
                if (overlayClosed || container.isConnected === false || (rewardGen !== null && container.__adsosGen__ !== rewardGen)) {
                  rewardVerifyState = 'cancelled';
                  return;
                }
                rewardVerifyState = 'rejected';
                setRewardState('rejected', 'Reward verification failed');
              });
            } else {
              // Offline / synthetic unit test without live server reward endpoint
              rewardVerifyState = 'granted';
              setRewardState('granted', rewardLabel + ' Unlocked ✓');
              if (typeof opts.onCountdownComplete === 'function') opts.onCountdownComplete(rpObj || { rewardLabel: rewardLabel });
            }
          };
          countdownTimer = setInterval(function () {
            if (isRewardedFmt && rewardPaused) return;
            if (isRewardedFmt && typeof container.getAttribute === 'function' && container.getAttribute('data-adsos-media-ready') === '0') return;
            if (isRewardedFmt && typeof wrapper.querySelector === 'function') {
              var rvTick = wrapper.querySelector('video');
              if (rvTick && (rvTick.error || (rvTick.paused && !rvTick.ended && rvTick.readyState >= 1))) return;
            }
            secLeft -= 1;
            if (secLeft <= 0) {
              clearInterval(countdownTimer);
              countdownTimer = null;
              cdBadge.setAttribute('data-adsos-countdown-remaining', '0');
              updateCountdownRingDom(cdBadge, 0);
              verifyAndGrantReward();
            } else {
              cdBadge.setAttribute('data-adsos-countdown-remaining', String(secLeft));
              updateCountdownRingDom(cdBadge, secLeft);
              if (rewardPill) {
                rewardPill.textContent = 'Watch ' + secLeft + 's for ' + rewardLabel;
              }
            }
          }, 1000);
        }
      }
      if (needsEndCardFrame) {
        var endCardWrap = document.createElement('div');
        endCardWrap.setAttribute('data-adsos-overlay-card', '1');
        endCardWrap.style.cssText = 'width:' + overlayCardWidth + 'px;max-width:calc(100vw - 24px);min-height:360px;padding:18px 10px;box-sizing:border-box;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;background:linear-gradient(160deg,#0f172a,#1e293b);border-radius:0 0 16px 16px;box-shadow:0 24px 64px rgba(0,0,0,0.52);';
        var ecIcon = sanitizeSafeHref(d.iconUrl || d.icon_url || '');
        if (ecIcon || d.sponsor) {
          var ecMeta = document.createElement('div');
          ecMeta.style.cssText = 'display:inline-flex;align-items:center;gap:8px;color:#e2e8f0;font:600 12px/1.3 system-ui,-apple-system,sans-serif;';
          if (ecIcon) {
            var ecImg = document.createElement('img');
            ecImg.setAttribute('src', ecIcon);
            ecImg.setAttribute('alt', '');
            ecImg.setAttribute('width', '24');
            ecImg.setAttribute('height', '24');
            ecImg.style.cssText = 'width:24px;height:24px;border-radius:999px;object-fit:cover;display:block';
            ecMeta.appendChild(ecImg);
          }
          if (d.sponsor) {
            var ecSponsor = document.createElement('span');
            ecSponsor.textContent = String(d.sponsor);
            ecMeta.appendChild(ecSponsor);
          }
          endCardWrap.appendChild(ecMeta);
        }
        wrapper.appendChild(endCardWrap);
        mount = endCardWrap;
      }
      if (fmtTpl.format === 'popunder' && typeof wrapper.addEventListener === 'function') {
        var popunderOpened = false;
        var popClickHref = d.trackers && d.trackers.click ? String(d.trackers.click) : '';
        if (popClickHref) {
          wrapper.addEventListener('click', function (ev) {
            if (popunderOpened || (ev && ev.defaultPrevented)) return;
            popunderOpened = true;
            if (ev && typeof ev.preventDefault === 'function') ev.preventDefault();
            dispatchTrackedClickWithFreshProbe(popClickHref, opts.session, opts.config, Object.assign({}, opts, { endpoint: endpoint, sameTabClick: false, container: container, decision: d }));
          });
        }
      }
    } else if (needsTightInlineFrame) {
      tightFrame = document.createElement('div');
      tightFrame.setAttribute('data-adsos-frame', '1');
      var tightSizeCss = (isPureImagePre && measuredWidth > 0 && measuredWidth < width && !wantResponsiveScale)
        ? ('width:' + width + 'px;max-width:100%;aspect-ratio:' + width + '/' + height + ';height:auto;')
        : ('width:' + width + 'px;max-width:100%;height:' + height + 'px;');
      var tightMarginCss = (isFluidContainer && !isContainerFlexOrGrid) ? 'margin-left:auto;margin-right:auto;' : '';
      tightFrame.style.cssText = 'position:relative;display:block;' + tightSizeCss + tightMarginCss + 'overflow:hidden;box-sizing:border-box;flex:0 0 auto;';
      container.appendChild(tightFrame);
      mount = tightFrame;
      compAttachParent = tightFrame;
      container.__adsosViewTarget__ = tightFrame;
      inlineComplianceBar = renderComplianceChrome(tightFrame, compDecision, endpoint, Object.assign({}, opts, compOptsExtra, { dismissTarget: container, onClose: wrappedOnClose, deferAttach: deferCompAttach }));
      activeCompBar = inlineComplianceBar;
    } else {
      container.__adsosViewTarget__ = container;
      compAttachParent = container;
      inlineComplianceBar = renderComplianceChrome(container, compDecision, endpoint, Object.assign({}, opts, compOptsExtra, { dismissTarget: container, onClose: wrappedOnClose, deferAttach: deferCompAttach }));
      activeCompBar = inlineComplianceBar;
    }
    // V3: Mount deferred compliance pill ONLY after creative content actually renders (data-filled="1" && data-rendered="1").
    container.__adsosCleanupCompliance__ = clearFormatTimers;
    if (deferCompAttach && activeCompBar && compAttachParent) {
      var compRevealed = false;
      container.__adsosRevealCompliance__ = function () {
        if (compRevealed || !activeCompBar || !compAttachParent) return;
        if (isElementHiddenOrClosed(container)) return;
        compRevealed = true;
        if (!isOverlay) ensurePositionedContainer(compAttachParent);
        if (typeof compAttachParent.appendChild === 'function') {
          compAttachParent.appendChild(activeCompBar);
        }
      };
    }
    // Keep container overflow:hidden for strict 0px IAB slot clipping, temporarily opening to visible while feedback popover is expanded.
    if (inlineComplianceBar && !isFixedChrome && typeof inlineComplianceBar.querySelector === 'function') {
      var fbBtnInline = inlineComplianceBar.querySelector('[data-adsos-feedback="1"]');
      var fbPanelInline = inlineComplianceBar.querySelector('[data-adsos-feedback-panel="1"]');
      if (fbBtnInline && fbPanelInline && typeof fbBtnInline.addEventListener === 'function') {
        fbBtnInline.addEventListener('click', function () {
          var isOpen = fbPanelInline.style && fbPanelInline.style.display !== 'none';
          if (compAttachParent && compAttachParent.style) {
            compAttachParent.style.overflow = isOpen ? 'visible' : 'hidden';
          }
          if (container.style && container !== compAttachParent && (!isContainerFlexOrGrid || container.style.overflow === 'hidden' || container.style.overflow === 'visible')) {
            container.style.overflow = isOpen ? 'visible' : 'hidden';
          }
        });
      }
    }

    if (styleInfo.active) {
      if (typeof container.setAttribute === 'function') {
        container.setAttribute('data-adsos-style-id', styleInfo.styleId || '');
        container.setAttribute('data-adsos-style-level', styleInfo.level || 'L1');
      }
      applyStyleL1Tokens(mount, styleInfo.tokens);
    }

    // 9=B L3 Style Package: strict opaque-origin sandbox="allow-scripts" iframe with SDK-owned tracking & click bridge.
    if (styleInfo.active && styleInfo.l3Url) {
      var l3Frame = document.createElement('iframe');
      l3Frame.width = String(width);
      l3Frame.height = String(height);
      l3Frame.style.cssText = 'border:0;display:block;width:' + width + 'px;height:' + height + 'px;position:relative;z-index:1;pointer-events:auto;background:' + frameInitBg + ';color-scheme:' + frameColorScheme + ';';
      l3Frame.setAttribute('sandbox', 'allow-scripts');
      l3Frame.setAttribute('csp', "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src https: data:; media-src https: data: blob:; connect-src 'none'; base-uri 'none'; form-action 'none'");
      l3Frame.setAttribute('referrerpolicy', 'no-referrer');
      l3Frame.setAttribute('allowtransparency', 'true');
      l3Frame.setAttribute('data-testid', 'adsos-sandbox-frame');
      l3Frame.setAttribute('data-isolation', 'style-l3');
      l3Frame.setAttribute('data-adsos-style-id', styleInfo.styleId || '');
      if (d && d.requestId) {
        l3Frame.setAttribute('data-request-id', String(d.requestId));
      }
      l3Frame.src = styleInfo.l3Url;
      mount.appendChild(l3Frame);
      if (typeof l3Frame.addEventListener === 'function') {
        l3Frame.addEventListener('load', function () {
          try {
            if (l3Frame.contentWindow && typeof l3Frame.contentWindow.postMessage === 'function') {
              l3Frame.contentWindow.postMessage(buildPublicL3StyleInitMessage(d, styleInfo, width, height, themeCtx), '*');
            }
          } catch (_) {}
        });
      }
      if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
        var l3BridgeKey = '__adsosSandboxBridge__';
        if (typeof container[l3BridgeKey] === 'function') {
          window.removeEventListener('message', container[l3BridgeKey]);
        }
        var l3ClickTarget = sanitizeSafeHref(d.clickRedirectUrl || d.click_redirect_url || (d.trackers && d.trackers.click) || '');
        var l3Handler = function (ev) {
          if (!ev || !ev.data || typeof ev.data !== 'object') return;
          if (l3Frame.contentWindow && ev.source && ev.source !== l3Frame.contentWindow) return;
          if (ev.origin && ev.origin !== 'null') return;
          var msg = ev.data;
          var isStyleClick =
            msg.type === 'adsos-style-click' ||
            msg.type === 'adsos:style-click' ||
            (msg.schema === SANDBOX_MSG_SCHEMA && (msg.type === 'adsos-sandbox-click' || msg.type === 'adsos:sandbox-click'));
          if (!isStyleClick) return;
          if (d.requestId && msg.requestId && String(msg.requestId) !== String(d.requestId)) return;
          if (!l3ClickTarget) return;
          var checkTarget = isAllowedSandboxClickTarget(l3ClickTarget, d, endpoint, opts);
          if (!checkTarget.ok || !checkTarget.url) return;
          dispatchTrackedClickWithFreshProbe(checkTarget.url, opts.session, opts.config, Object.assign({}, opts, { endpoint: endpoint }));
        };
        window.addEventListener('message', l3Handler);
        container[l3BridgeKey] = l3Handler;
      }
      if (!opts.deferVerification) {
        attachParentVerification(mount, d, endpoint);
      }
      return l3Frame;
    }

    var rawKind = String(d.kind || '').toLowerCase();
    var isUnsafeInlineKind = rawKind === 'html' || rawKind === 'third_party' || rawKind === 'html5' || rawKind === 'html5_bundle' || isExternalDspDecision(d, opts) || Boolean(d.bundleUrl || d.bundle_url || d.bundleIndexUrl);
    var hasRawHtmlPayload = Boolean(d.html) && !isSynthesizedNativeCardHtml(d);
    var isDpaDecision = Array.isArray(d.products) && d.products.length > 0 && (effectivePres === 'dpa' || effectivePres === 'carousel' || rawKind === 'dpa' || String(d.format || '').toLowerCase() === 'dpa');
    var isNativeDecision = (fmtTpl && (fmtTpl.format === 'native_widget' || fmtTpl.format === 'native_feed' || fmtTpl.format === 'native_content')) || rawKind === 'native_assets';
    var isRichFmtTpl = Boolean(fmtTpl && (fmtTpl.mobileOverlayReflowed || fmtTpl.format === 'native_widget' || fmtTpl.format === 'native_feed' || fmtTpl.format === 'native_content' || fmtTpl.format === 'dpa' || fmtTpl.format === 'carousel' || fmtTpl.format === 'in_page_push') && fmtTpl.innerHtml);
    var hasStructuredFields = d.structuredTemplate === true || Boolean(styleInfo.active && styleInfo.layout) || isDpaDecision || Boolean(fmtTpl && fmtTpl.mobileOverlayReflowed) || (!d.html && Boolean(isRichFmtTpl || d.imageUrl || d.videoUrl || d.title || d.body || (Array.isArray(d.products) && d.products.length > 0)));
    var effectiveHtml = '';
    var safeClickHref = sanitizeSafeHref(d.clickRedirectUrl || d.click_redirect_url || (d.trackers && d.trackers.click) || '');
    if (fmtTpl && fmtTpl.mobileOverlayReflowed) {
      effectiveHtml = fmtTpl.innerHtml;
    } else if (styleInfo.active && styleInfo.layout) {
      effectiveHtml = buildStyleL2Html(d, Object.assign({}, styleInfo, { tokens: themeOpts.tokens }), width, height, safeClickHref);
    } else if (isDpaDecision) {
      effectiveHtml = buildDpaCarouselHtml(d, safeClickHref, themeOpts);
      if (!effectiveHtml) {
        if (d.title || d.body || d.imageUrl) {
          effectiveHtml = buildNativeEditorialHtml(d, safeClickHref, themeOpts);
        } else {
          effectiveHtml = '<div data-adsos-dpa-empty="1" style="display:none"></div>';
        }
      }
    } else if (isRichFmtTpl && !hasRawHtmlPayload) {
      effectiveHtml = fmtTpl.innerHtml;
    } else if (d.structuredTemplate === true && d.html) {
      effectiveHtml = d.html;
    } else if (!d.html && hasStructuredFields) {
      if (d.videoUrl && (rawKind === 'video' || !d.imageUrl)) {
        var videoSrc = sanitizeSafeHref(d.videoUrl);
        var posterSrc = sanitizeSafeHref(d.posterUrl || d.poster_url || d.imageUrl || '');
        if (videoSrc) {
          // EXT-P1-16: keep <video> strictly outside <a href=clickURL> so playback controls never trigger CPC clicks.
          var vTag = '<video muted playsinline autoplay preload="auto" width="' + width + '" height="' + height + '"' + (posterSrc ? ' poster="' + escapeAttr(posterSrc) + '"' : '') + ' src="' + escapeAttr(videoSrc) + '" style="flex:1 1 auto;min-height:0;width:100%;height:100%;object-fit:cover;background:#0f172a;display:block"></video>';
          var ctaLabel = escapeAttr(d.cta || (themeOpts && themeOpts.tokens && themeOpts.tokens.cta_label) || 'Learn more');
          var vidTitle = d.title ? '<span class="adsos-video-title" style="flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:600;color:#f8fafc">' + escapeAttr(d.title) + '</span>' : '';
          var ctaLink = safeClickHref
            ? '<a data-adsos-video-cta="1" href="' + escapeAttr(safeClickHref) + '" target="_blank" rel="noopener noreferrer" style="flex:0 0 auto;display:flex;align-items:center;justify-content:space-between;gap:10px;padding:8px 12px;background:#0f172a;color:#fff;text-decoration:none;font:600 12px/1.3 system-ui,-apple-system,sans-serif">' + vidTitle + '<span style="flex:0 0 auto;max-width:42%;overflow:hidden;text-overflow:ellipsis;padding:5px 12px;border-radius:999px;background:#2563eb;color:#fff;font-size:11px;font-weight:700;white-space:nowrap;box-sizing:border-box">' + ctaLabel + '</span></a>'
            : '';
          effectiveHtml = '<div data-adsos-video-wrap="1" style="display:flex;flex-direction:column;width:100%;height:100%;background:#0f172a;overflow:hidden">' + vTag + ctaLink + '</div>';
        }
      } else if (d.imageUrl) {
        var imgSrc = sanitizeSafeHref(d.imageUrl);
        if (imgSrc) {
          var imgSrcset = buildImageSrcsetAttr(imgSrc, d);
          var imgCss = d.responsive === true
            ? 'border:0;display:block;max-width:100%;height:auto'
            : 'border:0;display:block;width:100%;height:100%;object-fit:contain;max-width:100%';
          var imgTag = '<img src="' + escapeAttr(imgSrc) + '"' + imgSrcset + ' width="' + width + '" height="' + height + '" alt="' + escapeAttr(d.title || '') + '" style="' + imgCss + '"/>';
          effectiveHtml = safeClickHref ? '<a href="' + escapeAttr(safeClickHref) + '" target="_blank" rel="noopener noreferrer" style="display:block;width:100%;height:100%;text-decoration:none">' + imgTag + '</a>' : imgTag;
        }
      } else if (d.title || d.body) {
        effectiveHtml = buildNativeEditorialHtml(d, safeClickHref, themeOpts);
      }
    }
    var useSandbox = opts.sandbox === true || d.sandbox !== false || hasRawHtmlPayload || isUnsafeInlineKind || !hasStructuredFields || !effectiveHtml || typeof DOMParser === 'undefined';
    if (!useSandbox) {
      var box = document.createElement('div');
      box.setAttribute('data-testid', 'adsos-inline-creative');
      box.setAttribute('data-isolation', 'inline');
      var isFluidBox = Boolean(fmtTpl && fmtTpl.fluidHeight);
      var isRespBox = Boolean(fmtTpl && fmtTpl.responsiveFrame);
      var boxOverlayCss = isOverlay ? 'max-width:calc(100vw - 24px);border-radius:0 0 10px 10px;box-shadow:0 18px 48px rgba(0,0,0,.45);' : '';
      var boxPointerCss = isFloatingCorner ? 'pointer-events:auto;' : '';
      var isPureImageBox = Boolean(
        !isFluidBox && !isRespBox &&
        !(rawKind === 'video' || Boolean(d.videoUrl) || (fmtTpl && fmtTpl.format === 'out_stream')) &&
        !hasRawHtmlPayload &&
        !(d.bundleUrl || d.bundle_url || d.bundleIndexUrl) &&
        d.imageUrl &&
        !isOverlay && !needsEndCardFrame &&
        !(fmtTpl && fmtTpl.mobileOverlayReflowed) &&
        !(styleInfo.active && styleInfo.layout) &&
        !isDpaDecision && !isNativeDecision
      );
      box.style.cssText = isFluidBox
        ? ('width:100%;max-width:100%;min-height:' + height + 'px;box-sizing:border-box;overflow:visible;' + boxPointerCss)
        : isRespBox
          ? ('width:100%;height:100%;overflow:hidden;' + boxPointerCss)
          : isPureImageBox
            ? ('width:' + width + 'px;max-width:100%;aspect-ratio:' + width + '/' + height + ';height:auto;overflow:hidden;' + boxPointerCss + boxOverlayCss)
            : ('width:' + width + 'px;height:' + height + 'px;max-width:100%;aspect-ratio:' + width + '/' + height + ';overflow:hidden;' + boxPointerCss + boxOverlayCss);
      var parsedDoc = new DOMParser().parseFromString(String(effectiveHtml || ''), 'text/html');
      var blockedTags = { SCRIPT: 1, IFRAME: 1, OBJECT: 1, EMBED: 1, BASE: 1, META: 1, LINK: 1, SVG: 1, MATH: 1, TEMPLATE: 1 };
      var sanitizeNode = function (node) {
        if (!node) return null;
        if (node.nodeType === 3) {
          return document.createTextNode(node.nodeValue || '');
        }
        if (node.nodeType !== 1) return null;
        var tag = String(node.tagName || '').toUpperCase();
        if (blockedTags[tag]) return null;
        var cleanEl = document.createElement(tag.toLowerCase());
        var attrs = node.attributes || [];
        for (var ai = 0; ai < attrs.length; ai++) {
          var attrName = String(attrs[ai].name || '');
          var attrLower = attrName.toLowerCase();
          var attrVal = String(attrs[ai].value || '');
          if (attrLower.indexOf('on') === 0) continue;
          if (attrLower === 'href' || attrLower === 'src' || attrLower === 'poster' || attrLower === 'action' || attrLower === 'formaction') {
            var safeUrl = sanitizeSafeHref(attrVal);
            if (!safeUrl) continue;
            cleanEl.setAttribute(attrName, safeUrl);
          } else {
            cleanEl.setAttribute(attrName, attrVal);
          }
        }
        var children = node.childNodes || [];
        for (var ci = 0; ci < children.length; ci++) {
          var cleanChild = sanitizeNode(children[ci]);
          if (cleanChild) cleanEl.appendChild(cleanChild);
        }
        return cleanEl;
      };
      var parsedBody = parsedDoc && parsedDoc.body ? parsedDoc.body.childNodes : [];
      for (var bi = 0; bi < parsedBody.length; bi++) {
        var safeChild = sanitizeNode(parsedBody[bi]);
        if (safeChild) box.appendChild(safeChild);
      }
      mount.appendChild(box);
      if (typeof box.addEventListener === 'function') {
        box.addEventListener('click', function (ev) {
          var promoBtn = ev && ev.target && typeof ev.target.closest === 'function' ? ev.target.closest('[data-adsos-promo-code]') : null;
          if (promoBtn) {
            ev.preventDefault();
            ev.stopPropagation();
            var pCode = promoBtn.getAttribute('data-adsos-promo-code') || '';
            if (pCode) {
              try {
                if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
                  navigator.clipboard.writeText(pCode).catch(function () {});
                }
              } catch (_) {}
              promoBtn.setAttribute('data-adsos-promo-copied', '1');
              promoBtn.textContent = 'Copied: ' + pCode + ' ✓';
              var inlineProof = d && d.trackers && d.trackers.impression ? parseProofFromUrl(d.trackers.impression) : { rid: d && d.requestId ? d.requestId : '', exp: '', sig: '' };
              emitInteractionBeacon(endpoint, '', inlineProof, 'promo_code_copy');
            }
            return;
          }
          var a = ev && ev.target && typeof ev.target.closest === 'function' ? ev.target.closest('a') : null;
          if (!a) return;
          var href = a.getAttribute ? (a.getAttribute('href') || '') : '';
          var targetCheck = isAllowedSandboxClickTarget(href, d, endpoint, opts);
          if (!targetCheck.ok) return;
          ev.preventDefault();
          dispatchTrackedClickWithFreshProbe(targetCheck.url, opts.session, opts.config, Object.assign({}, opts, { endpoint: endpoint, container: container, decision: d }));
        });
      }
      var allowInlineSkin = Boolean(
        (opts && opts.allowPageSkin === true) ||
        (opts && opts.config && opts.config.allowPageSkin === true) ||
        (zc && zc.allowPageSkin === true)
      );
      wireRichMediaControls(box, d, endpoint, container, allowInlineSkin);
      var inlineVids = typeof box.querySelectorAll === 'function' ? box.querySelectorAll('video') : [];
      if (inlineVids && inlineVids.length > 0) {
        var inlineOutFooterAccent = themeOpts.tokens.cta_bg || themeOpts.tokens.accent_color || '#2563eb';
        var inlineOutFooterTheme = themeOpts.darkMode
          ? {
              bg: themeOpts.tokens.bg_color || 'rgba(15,23,42,0.96)',
              text: themeOpts.tokens.text_color || '#f8fafc',
              accent: inlineOutFooterAccent,
              ctaText: themeOpts.tokens.cta_text || computeContrastTextColor(inlineOutFooterAccent, '#ffffff'),
              font: themeOpts.tokens.font_family || 'system-ui,-apple-system,sans-serif',
              border: themeOpts.tokens.border_color || 'rgba(255,255,255,0.1)',
            }
          : {
              bg: themeOpts.tokens.bg_color || '#ffffff',
              text: themeOpts.tokens.text_color || '#0f172a',
              accent: inlineOutFooterAccent,
              ctaText: themeOpts.tokens.cta_text || computeContrastTextColor(inlineOutFooterAccent, '#ffffff'),
              font: themeOpts.tokens.font_family || 'system-ui,-apple-system,sans-serif',
              border: themeOpts.tokens.border_color || '#e2e8f0',
            };
        outStreamObserver = enhanceInlineVideos(box, d, inlineOutFooterTheme, zc);
      }
      if (!opts.deferVerification) {
        attachParentVerification(mount, d, endpoint);
      }
      return box;
    }
    var isFluidFrame = Boolean(fmtTpl && fmtTpl.fluidHeight) || rawKind === 'native_assets' || rawKind === 'dpa' || String(d.format || '').toLowerCase() === 'dpa' || String(d.format || '').toLowerCase() === 'native';
    var isRespFrame = Boolean(fmtTpl && fmtTpl.responsiveFrame);
    var isVideoCreative = rawKind === 'video' || Boolean(d.videoUrl) || (fmtTpl && fmtTpl.format === 'out_stream');
    var rawBundleUrl = d.bundleUrl || d.bundle_url || d.bundleIndexUrl || '';
    var isPureImageFrame = Boolean(
      !isFluidFrame &&
      !isRespFrame &&
      !isVideoCreative &&
      !hasRawHtmlPayload &&
      !rawBundleUrl &&
      d.imageUrl &&
      !isOverlay &&
      !needsEndCardFrame &&
      !(fmtTpl && fmtTpl.mobileOverlayReflowed) &&
      !(styleInfo.active && styleInfo.layout) &&
      !isDpaDecision &&
      !isNativeDecision
    );
    var iframe = document.createElement('iframe');
    iframe.width = isFluidFrame || isRespFrame ? '100%' : String(width);
    iframe.height = isRespFrame ? '100%' : String(height);
    var overlayFrameCss = (isOverlay && !needsEndCardFrame) ? 'max-width:calc(100vw - 24px);border-radius:0 0 16px 16px;box-shadow:0 24px 64px rgba(0,0,0,.52);' : (needsEndCardFrame ? 'border-radius:10px;box-shadow:0 12px 32px rgba(0,0,0,.38);' : '');
    var frameFoucCss = 'pointer-events:auto;background:' + frameInitBg + ';color-scheme:' + frameColorScheme + ';';
    iframe.style.cssText = isFluidFrame
      ? ('border:0;display:block;width:100%;max-width:100%;min-height:' + height + 'px;height:' + height + 'px;position:relative;z-index:1;' + frameFoucCss)
      : isRespFrame
        ? ('border:0;display:block;width:100%;height:100%;position:relative;z-index:1;pointer-events:auto;background:#0f172a;color-scheme:dark;')
        : isPureImageFrame
          ? ('border:0;display:block;width:' + width + 'px;max-width:100%;aspect-ratio:' + width + '/' + height + ';height:auto;position:relative;z-index:1;' + frameFoucCss + overlayFrameCss)
          : ('border:0;display:block;width:' + width + 'px;height:' + height + 'px;max-width:100%;position:relative;z-index:1;' + frameFoucCss + overlayFrameCss);
    iframe.setAttribute('sandbox', 'allow-scripts allow-popups allow-popups-to-escape-sandbox');
    iframe.setAttribute('referrerpolicy', 'no-referrer');
    iframe.setAttribute('allowtransparency', 'true');
    iframe.setAttribute('loading', 'eager');
    iframe.setAttribute('data-testid', 'adsos-sandbox-frame');
    if (d && d.requestId) {
      iframe.setAttribute('data-request-id', String(d.requestId));
    }
    if (
      opts.allowLegacyNoBridge === true ||
      (opts.config && opts.config.allowLegacyNoBridge === true) ||
      (d && (d.allowLegacyNoBridge === true || d.allow_legacy_no_bridge === true))
    ) {
      iframe.setAttribute('data-adsos-allow-legacy-no-bridge', '1');
    }

    var externalDsp = isExternalDspDecision(d, opts);
    var expectedMsgOrigin = '*';
    var isolatedOrigin = opts.sandboxOrigin || d.sandboxOrigin || '';
    var remoteFrameUrl = isolatedOrigin
      ? buildSandboxFrameUrl(isolatedOrigin, d, typeof location !== 'undefined' ? location.origin : '')
      : (opts.useRemoteSandboxFrame && endpoint ? buildSandboxFrameUrl(endpoint, d, typeof location !== 'undefined' ? location.origin : '') : '');

    if (rawBundleUrl) {
      if (!endpoint) throw new Error('adsos: bundle creative requires endpoint');
      var bundleHref = /\.html?(?:\?|$)/i.test(String(rawBundleUrl))
        ? String(rawBundleUrl)
        : (String(rawBundleUrl).replace(/\/+$/, '') + '/index.html');
      var bundleParsed = new URL(bundleHref, endpoint);
      if (bundleParsed.protocol !== 'http:' && bundleParsed.protocol !== 'https:') {
        throw new Error('adsos: unsafe bundleUrl scheme');
      }
      // [P0-SDK-03 / F01] Pass clickTag via iframe.name JSON + ?clickTag query + #adsos_click hash
      // and listen for postMessage from html5_bundle iframe.contentWindow.
      var bundleClickTarget = sanitizeSafeHref(
        d.clickRedirectUrl || d.click_redirect_url || (d.trackers && d.trackers.click) || buildEndpointUrl(endpoint, '/v1/click')
      );
      if (bundleClickTarget) {
        if (!bundleParsed.searchParams.has('clickTag')) {
          bundleParsed.searchParams.set('clickTag', bundleClickTarget);
        }
        var bundleHashParams = new URLSearchParams((bundleParsed.hash || '').replace(/^#/, ''));
        if (!bundleHashParams.has('adsos_click')) {
          bundleHashParams.set('adsos_click', bundleClickTarget);
        }
        if (d.requestId && !bundleHashParams.has('rid')) {
          bundleHashParams.set('rid', String(d.requestId));
        }
        bundleParsed.hash = bundleHashParams.toString();
        iframe.name = JSON.stringify({
          clickTag: bundleClickTarget,
          requestId: String(d.requestId || ''),
        });
      }
      iframe.setAttribute('data-isolation', 'html5-bundle');
      iframe.setAttribute('data-adsos-bundle', '1');
      iframe.src = bundleParsed.toString();
      mount.appendChild(iframe);
      if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
        var bundleBridgeKey = '__adsosSandboxBridge__';
        if (typeof container[bundleBridgeKey] === 'function') {
          window.removeEventListener('message', container[bundleBridgeKey]);
        }
        var bundleOrigin = bundleParsed.origin;
        var bundleHandler = function (ev) {
          if (!ev || !ev.data || typeof ev.data !== 'object') return;
          if (iframe.contentWindow && ev.source && ev.source !== iframe.contentWindow) return;
          if (ev.origin && ev.origin !== bundleOrigin && ev.origin !== 'null') return;
          var msg = ev.data;
          var isBundleClick =
            msg.type === 'adsos:sandbox-click' ||
            msg.type === 'adsos-sandbox-click' ||
            msg.type === 'adsos:click' ||
            (msg.schema === SANDBOX_MSG_SCHEMA && (msg.type === 'adsos-sandbox-click' || msg.type === 'adsos:sandbox-click'));
          if (!isBundleClick) return;
          if (d.requestId && msg.requestId && String(msg.requestId) !== String(d.requestId)) return;
          var rawHref = msg.href || msg.clickTag || bundleClickTarget;
          var checkTarget = isAllowedSandboxClickTarget(String(rawHref || ''), d, endpoint, opts);
          if (!checkTarget.ok || !checkTarget.url) return;
          dispatchTrackedClickWithFreshProbe(
            checkTarget.url,
            opts.session,
            opts.config,
            Object.assign({}, opts, { endpoint: endpoint, sameTabClick: false, container: container, decision: d })
          );
        };
        window.addEventListener('message', bundleHandler);
        container[bundleBridgeKey] = bundleHandler;
      }
      if (!opts.deferVerification) {
        attachParentVerification(mount, d, endpoint);
      }
      return iframe;
    }
    if (remoteFrameUrl) {
      iframe.setAttribute('data-isolation', 'isolated-origin');
      iframe.src = remoteFrameUrl;
      expectedMsgOrigin = new URL(remoteFrameUrl).origin;
    } else {
      var sandboxHtml = ((isDpaDecision || (isRichFmtTpl && !hasRawHtmlPayload)) && effectiveHtml) ? effectiveHtml : (d.html ? String(d.html) : effectiveHtml);
      iframe.setAttribute('data-isolation', 'srcdoc');
      var allowHttpLandingUrls = Boolean(
        (d && d.compliance && d.compliance.allow_http_landing_urls === true) ||
        (opts && opts.allowHttpLandingUrls === true)
      );
      var outFooterAccent = themeOpts.tokens.cta_bg || themeOpts.tokens.accent_color || '#2563eb';
      var outFooterTheme = themeOpts.darkMode
        ? {
            bg: themeOpts.tokens.bg_color || 'rgba(15,23,42,0.96)',
            text: themeOpts.tokens.text_color || '#f8fafc',
            accent: outFooterAccent,
            ctaText: themeOpts.tokens.cta_text || computeContrastTextColor(outFooterAccent, '#ffffff'),
            font: themeOpts.tokens.font_family || 'system-ui,-apple-system,sans-serif',
            border: themeOpts.tokens.border_color || 'rgba(255,255,255,0.1)',
          }
        : {
            bg: themeOpts.tokens.bg_color || '#ffffff',
            text: themeOpts.tokens.text_color || '#0f172a',
            accent: outFooterAccent,
            ctaText: themeOpts.tokens.cta_text || computeContrastTextColor(outFooterAccent, '#ffffff'),
            font: themeOpts.tokens.font_family || 'system-ui,-apple-system,sans-serif',
            border: themeOpts.tokens.border_color || '#e2e8f0',
          };
      var isCompactNativeFrame = Boolean(
        isNativeDecision && !isDpaDecision &&
        (measuredWidth > 0 ? measuredWidth : width) > 0 &&
        (measuredWidth > 0 ? measuredWidth : width) <= 320 &&
        height > 0 && height <= 260
      );
      if (isCompactNativeFrame && iframe.style) {
        iframe.style.overflow = 'hidden';
      }
      iframe.srcdoc = wrapSandboxDocument(sandboxHtml, width, height, d.requestId || '', {
        externalDsp: externalDsp,
        allowHttpLandingUrls: allowHttpLandingUrls,
        endpoint: endpoint,
        fluidHeight: isFluidFrame && !isCompactNativeFrame,
        compactNativeNoScroll: isCompactNativeFrame,
        responsiveFrame: isRespFrame,
        reducedMotion: prefersReducedMotion(),
        autoplayVideo: isVideoCreative,
        videoStartMuted: zc.videoStartMuted !== false,
        footerTheme: outFooterTheme,
        posterUrl: d.posterUrl || d.poster_url || d.imageUrl || '',
        darkMode: themeCtx.darkMode,
        bgColor: frameInitBg,
        textColor: frameInitText,
      });
      expectedMsgOrigin = 'null';
    }
    mount.appendChild(iframe);

    // Mount sleek copyable promoCode pill whenever the rendered creative does not already embed an inline promo button
    // (covers banner, overlay, and server-rendered kol_post/kol_livestream_pin creatives with 0px IAB slot inflation).
    var overlayPromoCode = sanitizePromoCode(d.promoCode || d.promo_code);
    var hasInlinePromoBtn = Boolean(effectiveHtml && effectiveHtml.indexOf('data-adsos-promo-code') !== -1);
    if (overlayPromoCode && !hasInlinePromoBtn && typeof document !== 'undefined' && typeof document.createElement === 'function') {
      var promoPill = document.createElement('button');
      promoPill.type = 'button';
      promoPill.setAttribute('data-adsos-promo-code', overlayPromoCode);
      promoPill.setAttribute('title', 'Click to copy promo code');
      promoPill.textContent = 'Code: ' + overlayPromoCode + ' 📋';
      var promoAccent = themeOpts.tokens.accent_color || themeOpts.tokens.cta_bg || '#38bdf8';
      promoPill.style.cssText = 'position:absolute;bottom:8px;right:8px;z-index:19;display:inline-flex;align-items:center;gap:4px;padding:3px 9px;border-radius:999px;border:1px dashed ' + promoAccent + ';background:rgba(15,23,42,0.88);backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px);color:#f8fafc;font:700 10px/1.3 ui-monospace,SFMono-Regular,Menlo,monospace;cursor:pointer;box-shadow:0 2px 8px rgba(0,0,0,0.28);max-width:calc(100% - 16px);';
      promoPill.onclick = function (ev) {
        if (ev && typeof ev.preventDefault === 'function') ev.preventDefault();
        if (ev && typeof ev.stopPropagation === 'function') ev.stopPropagation();
        try {
          if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
            navigator.clipboard.writeText(overlayPromoCode).catch(function () {});
          }
        } catch (_) {}
        promoPill.setAttribute('data-adsos-promo-copied', '1');
        promoPill.textContent = 'Copied: ' + overlayPromoCode + ' ✓';
        var pProof = d && d.trackers && d.trackers.impression ? parseProofFromUrl(d.trackers.impression) : { rid: d && d.requestId ? d.requestId : '', exp: '', sig: '' };
        emitInteractionBeacon(endpoint, '', pProof, 'promo_code_copy');
      };
      mount.appendChild(promoPill);
    }

    // Publisher responsiveScale: proportionally downscale fixed-size banners on narrow/mobile viewports (0px horizontal overflow).
    if (wantResponsiveScale && !isFluidFrame && !isRespFrame && !isFixedChrome && width > 0 && height > 0) {
      var scaleHost = tightFrame || container;
      var applyRespScale = function () {
        try {
          var availW = 0;
          if (tightFrame && isContainerFlexOrGrid && typeof container.getBoundingClientRect === 'function') {
            var cr = container.getBoundingClientRect();
            var cPadH = 0;
            if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
              var pcs = window.getComputedStyle(container);
              if (pcs) cPadH = (parseFloat(pcs.paddingLeft || '0') || 0) + (parseFloat(pcs.paddingRight || '0') || 0);
            }
            if (cr && cr.width > cPadH) availW = cr.width - cPadH;
          }
          if ((!availW || availW <= 0) && container.parentElement && typeof container.parentElement.getBoundingClientRect === 'function') {
            availW = container.parentElement.getBoundingClientRect().width || 0;
          }
          if ((!availW || availW <= 0) && typeof window !== 'undefined' && typeof window.innerWidth === 'number') {
            availW = window.innerWidth;
          }
          if (availW > 0 && availW < width) {
            var scale = availW / width;
            var scaledH = Math.max(1, Math.round(height * scale));
            if (scaleHost.style) {
              scaleHost.style.width = Math.floor(availW) + 'px';
              scaleHost.style.height = scaledH + 'px';
              scaleHost.style.minHeight = scaledH + 'px';
            }
            if (tightFrame && !isContainerFlexOrGrid && container.style) {
              container.style.width = Math.floor(availW) + 'px';
              container.style.height = scaledH + 'px';
              container.style.minHeight = scaledH + 'px';
            }
            if (iframe.style) {
              iframe.style.width = width + 'px';
              iframe.style.maxWidth = 'none';
              iframe.style.height = height + 'px';
              iframe.style.transformOrigin = 'top left';
              iframe.style.transform = 'scale(' + scale.toFixed(4) + ')';
            }
            if (typeof container.setAttribute === 'function') {
              container.setAttribute('data-adsos-responsive-scale', scale.toFixed(4));
            }
          } else {
            if (scaleHost.style) {
              scaleHost.style.width = width + 'px';
              scaleHost.style.height = height + 'px';
              scaleHost.style.minHeight = height + 'px';
            }
            if (tightFrame && !isContainerFlexOrGrid && container.style) {
              container.style.width = width + 'px';
              container.style.height = height + 'px';
              container.style.minHeight = height + 'px';
            }
            if (iframe.style) {
              iframe.style.maxWidth = '100%';
              iframe.style.transform = '';
            }
            if (typeof container.removeAttribute === 'function') {
              container.removeAttribute('data-adsos-responsive-scale');
            }
          }
        } catch (_) {}
      };
      applyRespScale();
      if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
        window.addEventListener('resize', applyRespScale, { passive: true });
        responsiveCleanup = function () {
          if (typeof window.removeEventListener === 'function') {
            window.removeEventListener('resize', applyRespScale);
          }
        };
      }
    }

    // Teads-style out-stream visibility play/pause (>=50% visible plays, <50% pauses).
    if (isVideoCreative && typeof IntersectionObserver !== 'undefined') {
      try {
        outStreamObserver = new IntersectionObserver(function (entries) {
          for (var oi = 0; oi < entries.length; oi++) {
            var vis = entries[oi].intersectionRatio >= 0.5;
            try {
              if (iframe.contentWindow && typeof iframe.contentWindow.postMessage === 'function') {
                iframe.contentWindow.postMessage({ type: 'adsos-video-visibility', visible: vis }, '*');
              }
            } catch (_) {}
          }
        }, { threshold: [0, 0.5] });
        outStreamObserver.observe(iframe);
      } catch (_) {
        outStreamObserver = null;
      }
    }

    var rmProof = d && d.trackers && d.trackers.impression
      ? parseProofFromUrl(d.trackers.impression)
      : { rid: d && d.requestId ? d.requestId : '', exp: '', sig: '' };

    if (fmtTpl && (fmtTpl.format === 'parallax' || fmtTpl.format === 'interscroller') && typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      var scrollSent = false;
      var onWinScroll = function () {
        if (scrollSent) return;
        scrollSent = true;
        emitInteractionBeacon(endpoint, '', rmProof, fmtTpl.format + '_scroll');
      };
      window.addEventListener('scroll', onWinScroll, { passive: true });
      parentScrollCleanup = function () {
        if (typeof window.removeEventListener === 'function') {
          window.removeEventListener('scroll', onWinScroll);
        }
      };
    }

    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function' && (endpoint || (d.trackers && d.trackers.click) || externalDsp || isFluidFrame)) {
      var bridgeKey = '__adsosSandboxBridge__';
      if (typeof container[bridgeKey] === 'function') {
        window.removeEventListener('message', container[bridgeKey]);
      }
      var handler = function (ev) {
        var check = verifySandboxMessage(ev, iframe.contentWindow, expectedMsgOrigin, d.requestId || '');
        if (!check.ok) return;
        if (check.data.type === 'adsos-sandbox-escape') {
          if (typeof container.__adsosEscapeClose__ === 'function') container.__adsosEscapeClose__(ev);
          return;
        }
        if (check.data.type === 'adsos-sandbox-resize') {
          if (typeof check.data.height === 'number' && check.data.height > 0) {
            var rh = Math.min(2000, Math.max(height, Math.ceil(check.data.height)));
            var prevH = parseInt(iframe.height || '0', 10) || height;
            var deltaH = rh - prevH;
            // UX-3 CLS guard: avoid pushing active reading content downward when slot sits above the reading line.
            if (deltaH > 0 && typeof window !== 'undefined' && typeof container.getBoundingClientRect === 'function') {
              try {
                var cRect = container.getBoundingClientRect();
                var winH = window.innerHeight || 0;
                var scrollY = window.scrollY || window.pageYOffset || 0;
                if (winH > 0 && cRect.bottom < winH * 0.45 && (scrollY > 0 || deltaH > 48)) {
                  if (scrollY > 0 && typeof window.scrollBy === 'function') {
                    iframe.height = String(rh);
                    if (iframe.style) iframe.style.height = rh + 'px';
                    window.scrollBy(0, deltaH);
                  } else {
                    var clampedH = Math.min(rh, prevH + 24);
                    iframe.height = String(clampedH);
                    if (iframe.style) iframe.style.height = clampedH + 'px';
                    if (typeof container.setAttribute === 'function') container.setAttribute('data-adsos-cls-clamped', '1');
                  }
                  return;
                }
              } catch (_) {}
            }
            iframe.height = String(rh);
            if (iframe.style) iframe.style.height = rh + 'px';
          }
          return;
        }
        if (check.data.type === 'adsos-sandbox-interaction') {
          if (typeof check.data.height === 'number' && check.data.height > 0) {
            var nh = Math.min(2000, Math.max(20, Math.floor(check.data.height)));
            iframe.height = String(nh);
            if (iframe.style) iframe.style.height = nh + 'px';
            if (container.style) container.style.minHeight = nh + 'px';
          }
          // UX-1: Never mutate host document.body unless publisher explicitly opts in via allowPageSkin=true.
          if (check.data.interaction === 'skin_wallpaper_apply') {
            var allowSandboxSkin = Boolean(
              (opts && opts.allowPageSkin === true) ||
              (opts && opts.config && opts.config.allowPageSkin === true) ||
              (zc && zc.allowPageSkin === true)
            );
            var skinTarget = allowSandboxSkin && typeof document !== 'undefined' && document.body ? document.body : container;
            if (skinTarget && skinTarget.style) {
              var safeWpColor = sanitizeSafeCssColor(check.data.wallpaperColor);
              if (safeWpColor) skinTarget.style.backgroundColor = safeWpColor;
              var safeWp = sanitizeSafeHref(check.data.wallpaperImage);
              if (safeWp) {
                skinTarget.style.backgroundImage = 'url("' + safeWp + '")';
                skinTarget.style.backgroundRepeat = 'no-repeat';
                skinTarget.style.backgroundPosition = 'top center';
              }
            }
          }
          emitInteractionBeacon(endpoint, '', rmProof, String(check.data.interaction || 'interaction'));
          return;
        }
        if (check.data.type !== 'adsos-sandbox-click' && check.data.type !== 'adsos:sandbox-click') return;
        if (externalDsp && check.data.external === true) {
          var extTargetCheck = isAllowedSandboxClickTarget(
            String(check.data.href || ''),
            d,
            endpoint,
            Object.assign({}, opts, { externalClick: true })
          );
          if (extTargetCheck.ok) {
            fireExternalClickBeacon(d, endpoint, opts);
          }
          return;
        }
        var targetCheck = isAllowedSandboxClickTarget(String(check.data.href || ''), d, endpoint, opts);
        if (!targetCheck.ok) {
          return;
        }
        dispatchTrackedClickWithFreshProbe(targetCheck.url, opts.session, opts.config, Object.assign({}, opts, { endpoint: endpoint, container: container, decision: d }));
      };
      window.addEventListener('message', handler);
      container[bridgeKey] = handler;
    }
    if (!opts.deferVerification) {
      attachParentVerification(mount, d, endpoint);
    }
    return iframe;
  }

  function emitInteractionBeacon(endpoint, beaconUrl, proof, interactionName) {
    if (!beaconUrl && !endpoint) return;
    if (typeof fetch !== 'function') return;
    var url = beaconUrl || buildEndpointUrl(endpoint, SDK_PATHS.events);
    try {
      void fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        keepalive: true,
        body: JSON.stringify({
          request_id: proof && proof.rid ? proof.rid : '',
          event_type: 'interaction',
          interaction: interactionName,
          exp: proof && proof.exp ? proof.exp : '',
          sig: proof && proof.sig ? proof.sig : '',
        }),
      });
    } catch (_) {
      // ignore beacon errors
    }
  }

  function enhanceInlineVideos(rootNode, decision, footerTheme, zc) {
    if (!rootNode || typeof rootNode.querySelectorAll !== 'function' || typeof document === 'undefined' || typeof document.createElement !== 'function') {
      return null;
    }
    var vids = rootNode.querySelectorAll('video');
    if (!vids || vids.length === 0) return null;
    var startMuted = !(zc && zc.videoStartMuted === false);
    var ft = footerTheme || { bg: 'rgba(15,23,42,0.96)', text: '#f8fafc', accent: '#2563eb', ctaText: '#ffffff', font: 'system-ui,-apple-system,sans-serif', border: 'rgba(255,255,255,0.1)' };
    var fallbackPoster = sanitizeSafeHref((decision && (decision.posterUrl || decision.poster_url || decision.imageUrl)) || '');
    var skinned = [];
    function fmtTime(sec) {
      var s = Math.max(0, Math.ceil(Number(sec) || 0));
      var m = Math.floor(s / 60);
      var r = s % 60;
      return m + ':' + (r < 10 ? '0' : '') + r;
    }
    for (var i = 0; i < vids.length; i++) {
      (function (v) {
        if (!v || (typeof v.getAttribute === 'function' && v.getAttribute('data-adsos-video-skinned') === '1')) return;
        if (typeof v.setAttribute === 'function') v.setAttribute('data-adsos-video-skinned', '1');
        if (fallbackPoster && typeof v.getAttribute === 'function' && !v.getAttribute('poster') && typeof v.setAttribute === 'function') {
          v.setAttribute('poster', fallbackPoster);
        }
        v.controls = false;
        if (typeof v.removeAttribute === 'function') {
          v.removeAttribute('controls');
          v.removeAttribute('loop');
        }
        v.muted = startMuted;
        v.defaultMuted = startMuted;
        v.playsInline = true;
        v.loop = false;
        v.preload = 'auto';
        if (typeof v.setAttribute === 'function') {
          if (startMuted) v.setAttribute('muted', '');
          else if (typeof v.removeAttribute === 'function') v.removeAttribute('muted');
          v.setAttribute('playsinline', '');
          v.setAttribute('autoplay', '');
        }
        var vp = v.parentElement;
        if (vp && vp.style) {
          vp.style.display = 'flex';
          vp.style.flexDirection = 'column';
          vp.style.width = '100%';
          vp.style.height = '100%';
          vp.style.background = '#0f172a';
          vp.style.overflow = 'hidden';
        }
        var nextEl = v.nextElementSibling || null;
        var stage = document.createElement('div');
        stage.setAttribute('data-adsos-video-stage', '1');
        stage.style.cssText = 'position:relative;flex:1 1 auto;min-height:0;width:100%;overflow:hidden;background:#0f172a;';
        if (vp && typeof vp.insertBefore === 'function') {
          vp.insertBefore(stage, v);
        }
        var effectiveInlinePoster = sanitizeSafeHref((typeof v.getAttribute === 'function' && v.getAttribute('poster')) || fallbackPoster || '');
        var inlinePosterImg = null;
        if (effectiveInlinePoster && typeof stage.appendChild === 'function') {
          inlinePosterImg = document.createElement('img');
          inlinePosterImg.setAttribute('data-adsos-video-poster', '1');
          inlinePosterImg.src = effectiveInlinePoster;
          inlinePosterImg.alt = '';
          inlinePosterImg.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;object-fit:contain;background:#0f172a;pointer-events:none;z-index:1;display:block;';
          if (typeof inlinePosterImg.addEventListener === 'function') {
            inlinePosterImg.addEventListener('error', function () {
              if (inlinePosterImg && typeof inlinePosterImg.setAttribute === 'function') {
                inlinePosterImg.setAttribute('data-adsos-poster-failed', '1');
              }
              if (inlinePosterImg && inlinePosterImg.style) inlinePosterImg.style.display = 'none';
            }, { once: true });
          }
          v.__adsosPosterImg = inlinePosterImg;
          stage.appendChild(inlinePosterImg);
        }
        if (typeof stage.appendChild === 'function') stage.appendChild(v);
        if (v.style) v.style.cssText = 'position:relative;z-index:2;width:100%;height:100%;object-fit:contain;background:transparent;display:block;' + (inlinePosterImg ? 'opacity:0;transition:opacity 0.16s ease;' : '');
        if (inlinePosterImg && typeof v.addEventListener === 'function') {
          var hideInlinePoster = function () {
            if (((v.readyState >= 2 && v.videoWidth > 0) || (v.currentTime > 0 && v.videoWidth > 0))) {
              if (v.style) v.style.opacity = '1';
              if (inlinePosterImg && inlinePosterImg.style) inlinePosterImg.style.display = 'none';
            }
          };
          v.addEventListener('loadeddata', hideInlinePoster);
          v.addEventListener('canplay', hideInlinePoster);
          v.addEventListener('playing', hideInlinePoster);
          v.addEventListener('timeupdate', hideInlinePoster);
        }

        var pill = document.createElement('div');
        pill.setAttribute('data-adsos-video-countdown', '1');
        pill.style.cssText = 'position:absolute;bottom:12px;left:48px;z-index:6;padding:3px 9px;border-radius:999px;background:rgba(15,23,42,0.74);backdrop-filter:blur(6px);border:1px solid rgba(255,255,255,0.16);color:#f8fafc;font:600 11px/1.3 ' + ft.font + ';pointer-events:none;';
        pill.textContent = 'Ad';
        stage.appendChild(pill);

        var pBtn = document.createElement('button');
        pBtn.type = 'button';
        pBtn.setAttribute('data-adsos-video-play-toggle', '1');
        pBtn.setAttribute('aria-label', 'Play or pause video');
        pBtn.style.cssText = 'position:absolute;bottom:12px;left:10px;z-index:7;width:30px;height:30px;border-radius:999px;border:1px solid rgba(255,255,255,0.22);background:rgba(15,23,42,0.78);backdrop-filter:blur(6px);color:#fff;font-size:12px;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;padding:0;box-shadow:0 2px 8px rgba(0,0,0,0.3);';
        pBtn.textContent = '❚❚';
        if (typeof pBtn.addEventListener === 'function') {
          pBtn.addEventListener('click', function (e) {
            if (e && e.preventDefault) e.preventDefault();
            if (e && e.stopPropagation) e.stopPropagation();
            if (v.paused) {
              try { var pr = v.play(); if (pr && pr.catch) pr.catch(function () {}); } catch (_) {}
              pBtn.textContent = '❚❚';
            } else {
              try { v.pause(); } catch (_) {}
              pBtn.textContent = '▶';
            }
          });
        }
        stage.appendChild(pBtn);

        var mBtn = document.createElement('button');
        mBtn.type = 'button';
        mBtn.setAttribute('data-adsos-video-mute', '1');
        mBtn.setAttribute('aria-label', 'Toggle mute');
        mBtn.style.cssText = 'position:absolute;bottom:12px;right:10px;z-index:7;width:30px;height:30px;border-radius:999px;border:1px solid rgba(255,255,255,0.22);background:rgba(15,23,42,0.78);backdrop-filter:blur(6px);color:#fff;font-size:13px;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;padding:0;box-shadow:0 2px 8px rgba(0,0,0,0.3);';
        mBtn.textContent = startMuted ? '🔇' : '🔊';
        if (typeof mBtn.addEventListener === 'function') {
          mBtn.addEventListener('click', function (e) {
            if (e && e.preventDefault) e.preventDefault();
            if (e && e.stopPropagation) e.stopPropagation();
            v.muted = !v.muted;
            mBtn.textContent = v.muted ? '🔇' : '🔊';
          });
        }
        stage.appendChild(mBtn);

        var pTrack = document.createElement('div');
        pTrack.style.cssText = 'position:absolute;left:0;right:0;bottom:0;height:3px;background:rgba(255,255,255,0.22);z-index:6;';
        var pFill = document.createElement('div');
        pFill.setAttribute('data-adsos-video-progress', '1');
        pFill.style.cssText = 'height:100%;width:0%;background:linear-gradient(90deg,' + ft.accent + ',#2563eb);transition:width 0.2s linear;';
        pTrack.appendChild(pFill);
        stage.appendChild(pTrack);

        var ctaHref = sanitizeSafeHref((decision && (decision.clickRedirectUrl || decision.click_redirect_url || (decision.trackers && decision.trackers.click))) || '');
        var ctaText = (decision && decision.cta) || 'Learn more';
        var titleText = (decision && decision.title) || '';
        if (nextEl) {
          if (typeof nextEl.setAttribute === 'function') nextEl.setAttribute('data-adsos-video-footer', '1');
          if (nextEl.style) {
            nextEl.style.cssText = 'flex:0 0 auto;display:flex;align-items:center;justify-content:space-between;gap:10px;padding:8px 12px;margin:0;width:100%;background:' + ft.bg + ';border-top:1px solid ' + ft.border + ';color:' + ft.text + ';text-decoration:none;font:600 12px/1.3 ' + ft.font + ';box-sizing:border-box;';
          }
          var na = String(nextEl.tagName || '').toUpperCase() === 'A' ? nextEl : (typeof nextEl.querySelector === 'function' ? nextEl.querySelector('a') : null);
          if (na) {
            ctaHref = sanitizeSafeHref((na.getAttribute && na.getAttribute('href')) || ctaHref);
            if (na !== nextEl && na.style) {
              na.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:10px;width:100%;color:' + ft.text + ';text-decoration:none;font:600 12px/1.3 ' + ft.font + ';';
            }
            var tSpan = typeof na.querySelector === 'function' ? na.querySelector('.adsos-video-title') : null;
            if (tSpan) {
              titleText = tSpan.textContent || titleText;
              if (tSpan.style) tSpan.style.cssText = 'flex:1 1 auto;min-width:0;color:' + ft.text + ';font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';
            }
            var spans = typeof na.querySelectorAll === 'function' ? na.querySelectorAll('span') : [];
            if (spans && spans.length > 0) {
              var lastSp = spans[spans.length - 1];
              ctaText = lastSp.textContent || ctaText;
              if (lastSp.style) lastSp.style.cssText = 'flex:0 0 auto;max-width:42%;overflow:hidden;text-overflow:ellipsis;padding:5px 12px;border-radius:999px;background:' + ft.accent + ';color:' + ft.ctaText + ';font-size:11px;font-weight:700;text-decoration:none;white-space:nowrap;';
            }
          }
        }

        var endCard = document.createElement('div');
        endCard.setAttribute('data-adsos-video-endcard', '1');
        endCard.setAttribute('data-adsos-endcard', '1');
        endCard.style.cssText = 'display:none;position:absolute;inset:0;z-index:8;flex-direction:column;align-items:center;justify-content:center;gap:12px;padding:16px;text-align:center;background:rgba(15,23,42,0.86);backdrop-filter:blur(10px);color:#f8fafc;font-family:' + ft.font + ';';
        var ecTitle = document.createElement('div');
        ecTitle.style.cssText = 'font-size:15px;font-weight:700;max-width:90%;';
        ecTitle.textContent = titleText || 'Sponsored Video';
        endCard.appendChild(ecTitle);
        var ecRow = document.createElement('div');
        ecRow.style.cssText = 'display:flex;align-items:center;gap:10px;flex-wrap:wrap;justify-content:center;';
        if (ctaHref) {
          var ecA = document.createElement('a');
          ecA.href = ctaHref;
          ecA.target = '_blank';
          ecA.rel = 'noopener noreferrer';
          ecA.textContent = ctaText + ' →';
          ecA.style.cssText = 'padding:8px 16px;border-radius:999px;background:' + ft.accent + ';color:' + ft.ctaText + ';font-size:12px;font-weight:700;text-decoration:none;';
          ecRow.appendChild(ecA);
        }
        var repBtn = document.createElement('button');
        repBtn.type = 'button';
        repBtn.setAttribute('data-adsos-video-replay', '1');
        repBtn.textContent = '↺ Replay';
        repBtn.style.cssText = 'padding:8px 14px;border-radius:999px;border:1px solid rgba(255,255,255,0.28);background:rgba(255,255,255,0.12);color:#f8fafc;font-size:12px;font-weight:600;cursor:pointer;';
        if (typeof repBtn.addEventListener === 'function') {
          repBtn.addEventListener('click', function (e) {
            if (e && e.preventDefault) e.preventDefault();
            if (e && e.stopPropagation) e.stopPropagation();
            if (endCard.style) endCard.style.display = 'none';
            v.currentTime = 0;
            try { var pr = v.play(); if (pr && pr.catch) pr.catch(function () {}); } catch (_) {}
            pBtn.textContent = '❚❚';
          });
        }
        ecRow.appendChild(repBtn);
        endCard.appendChild(ecRow);
        stage.appendChild(endCard);

        function syncUi() {
          var dur = isFinite(v.duration) && v.duration > 0 ? v.duration : 0;
          var cur = isFinite(v.currentTime) ? v.currentTime : 0;
          if (dur > 0) {
            pill.textContent = 'Ad · ' + fmtTime(Math.max(0, dur - cur));
            if (pFill.style) pFill.style.width = Math.min(100, Math.max(0, (cur / dur) * 100)).toFixed(1) + '%';
          }
        }
        if (typeof v.addEventListener === 'function') {
          v.addEventListener('loadedmetadata', syncUi);
          v.addEventListener('timeupdate', syncUi);
          v.addEventListener('play', function () { pBtn.textContent = '❚❚'; });
          v.addEventListener('pause', function () { pBtn.textContent = '▶'; });
          v.addEventListener('ended', function () {
            if (pFill.style) pFill.style.width = '100%';
            if (endCard.style) endCard.style.display = 'flex';
            pBtn.textContent = '▶';
          });
        }
        skinned.push(v);
        if (typeof v.play === 'function') {
          try {
            var p = v.play();
            if (p && typeof p.catch === 'function') {
              p.catch(function () {
                if (!v.muted) {
                  v.muted = true;
                  mBtn.textContent = '🔇';
                  try { var p2 = v.play(); if (p2 && p2.catch) p2.catch(function () {}); } catch (_) {}
                }
              });
            }
          } catch (_) {}
        }
      })(vids[i]);
    }
    if (skinned.length > 0 && typeof IntersectionObserver !== 'undefined') {
      try {
        var obs = new IntersectionObserver(function (entries) {
          for (var ei = 0; ei < entries.length; ei++) {
            var vis = entries[ei].intersectionRatio >= 0.5;
            for (var si = 0; si < skinned.length; si++) {
              var sv = skinned[si];
              if (vis) {
                if (typeof sv.play === 'function') {
                  try { var pr = sv.play(); if (pr && pr.catch) pr.catch(function () {}); } catch (_) {}
                }
              } else if (typeof sv.pause === 'function') {
                try { sv.pause(); } catch (_) {}
              }
            }
          }
        }, { threshold: [0, 0.5] });
        obs.observe(rootNode);
        return obs;
      } catch (_) {}
    }
    return null;
  }

  function wireRichMediaControls(rootNode, decision, endpoint, slotContainer, allowPageSkin) {
    if (!rootNode || typeof rootNode.querySelector !== 'function') return;
    var proof = decision && decision.trackers && decision.trackers.impression
      ? parseProofFromUrl(decision.trackers.impression)
      : { rid: decision && decision.requestId ? decision.requestId : '', exp: '', sig: '' };
    // Wire inline DPA carousel prev/next/dot controls on live (!useSandbox) structured responses.
    if (typeof rootNode.querySelectorAll === 'function') {
      var dpaCarousels = rootNode.querySelectorAll('[data-adsos-dpa-carousel="1"]');
      for (var di = 0; di < dpaCarousels.length; di++) {
        (function (cRoot) {
          var tr = cRoot.querySelector('[data-adsos-dpa-track="1"]');
          if (!tr) return;
          var dots = cRoot.querySelectorAll('[data-adsos-dpa-dot]');
          function syncDots(idx) {
            for (var k = 0; k < dots.length; k++) {
              if (dots[k].style) {
                dots[k].style.width = k === idx ? '16px' : '6px';
                dots[k].style.opacity = k === idx ? '1' : '0.45';
              }
            }
          }
          var prev = cRoot.querySelector('[data-adsos-dpa-prev="1"]');
          var next = cRoot.querySelector('[data-adsos-dpa-next="1"]');
          if (prev && typeof prev.addEventListener === 'function') {
            prev.addEventListener('click', function (ev) {
              ev.preventDefault();
              ev.stopPropagation();
              if (typeof tr.scrollBy === 'function') tr.scrollBy({ left: -222, behavior: 'smooth' });
              emitInteractionBeacon(endpoint, '', proof, 'dpa_carousel_prev');
            });
          }
          if (next && typeof next.addEventListener === 'function') {
            next.addEventListener('click', function (ev) {
              ev.preventDefault();
              ev.stopPropagation();
              if (typeof tr.scrollBy === 'function') tr.scrollBy({ left: 222, behavior: 'smooth' });
              emitInteractionBeacon(endpoint, '', proof, 'dpa_carousel_next');
            });
          }
          for (var dk = 0; dk < dots.length; dk++) {
            (function (idx) {
              if (typeof dots[idx].addEventListener === 'function') {
                dots[idx].addEventListener('click', function (ev) {
                  ev.preventDefault();
                  ev.stopPropagation();
                  if (typeof tr.scrollTo === 'function') tr.scrollTo({ left: idx * 222, behavior: 'smooth' });
                  syncDots(idx);
                });
              }
            })(dk);
          }
          if (typeof tr.addEventListener === 'function') {
            tr.addEventListener('scroll', function () {
              if (!dots.length) return;
              var idx = Math.max(0, Math.min(dots.length - 1, Math.round((tr.scrollLeft || 0) / 222)));
              syncDots(idx);
            }, { passive: true });
          }
        })(dpaCarousels[di]);
      }
    }
    var tplEl = rootNode.querySelector('[data-adsos-template]');
    if (!tplEl) return;
    var tpl = tplEl.getAttribute('data-adsos-template');
    var beaconUrl = tplEl.getAttribute('data-adsos-beacon') || '';
    var reducedMotion = prefersReducedMotion();
    if (reducedMotion) {
      if (typeof tplEl.setAttribute === 'function') tplEl.setAttribute('data-adsos-reduced-motion', '1');
      if (slotContainer && typeof slotContainer.setAttribute === 'function') slotContainer.setAttribute('data-adsos-reduced-motion', '1');
      if (tplEl.style) {
        tplEl.style.transition = 'none';
        tplEl.style.animation = 'none';
        tplEl.style.transform = 'none';
        tplEl.style.backgroundAttachment = 'scroll';
      }
    }

    if (tpl === 'expandable') {
      var btn = tplEl.querySelector('.adsos-rm-expand-btn');
      var expanded = false;
      var ch = parseInt(tplEl.getAttribute('data-collapsed-height') || '90', 10);
      var eh = parseInt(tplEl.getAttribute('data-expanded-height') || '320', 10);
      if (btn) {
        btn.addEventListener('click', function (ev) {
          ev.preventDefault();
          ev.stopPropagation();
          expanded = !expanded;
          tplEl.style.height = (expanded ? eh : ch) + 'px';
          btn.textContent = expanded ? 'Collapse' : 'Expand';
          emitInteractionBeacon(endpoint, beaconUrl, proof, expanded ? 'expand' : 'collapse');
        });
      }
    } else if (tpl === 'carousel') {
      var track = tplEl.querySelector('.adsos-rm-carousel-track');
      if (track) {
        track.addEventListener('scroll', function () {
          emitInteractionBeacon(endpoint, beaconUrl, proof, 'carousel_slide');
        }, { passive: true });
      }
    } else if (tpl === 'parallax' || tpl === 'interscroller') {
      if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
        var fired = false;
        window.addEventListener('scroll', function () {
          if (fired) return;
          fired = true;
          emitInteractionBeacon(endpoint, beaconUrl, proof, tpl + '_scroll');
        }, { passive: true });
      }
    } else if (tpl === 'skin_wallpaper') {
      // UX-1: Scope wallpaper styling inside the ad container unless publisher explicitly sets allowPageSkin=true.
      var wpTarget = (allowPageSkin === true && typeof document !== 'undefined' && document.body) ? document.body : (slotContainer || rootNode);
      if (wpTarget && wpTarget.style) {
        var wpImg = sanitizeSafeHref(tplEl.getAttribute('data-wallpaper-image') || '');
        var wpColor = sanitizeSafeCssColor(tplEl.getAttribute('data-wallpaper-color') || '');
        if (wpColor) wpTarget.style.backgroundColor = wpColor;
        if (wpImg) {
          wpTarget.style.backgroundImage = 'url("' + wpImg + '")';
          wpTarget.style.backgroundRepeat = 'no-repeat';
          wpTarget.style.backgroundPosition = 'top center';
        }
      }
      emitInteractionBeacon(endpoint, beaconUrl, proof, 'skin_wallpaper_apply');
    }
  }

  /**
   * Unified Media Readiness (V05 + siblings):
   * Gate impression & viewability strictly on real primary media decode/load:
   *  - <video>: readyState >= 2 && videoWidth > 0 (broken video + valid poster => poster_only; broken video without valid poster => asset_broken_video)
   *  - <audio>: readyState >= 1
   *  - non-avatar/non-icon <img>: naturalWidth > 0
   *  - CSS background-image URLs
   *  - non-empty sanitized HTML & non-empty valid DPA cards
   *  - adsos-sandbox-render on srcdoc / isolated-origin / html5-bundle
   *  - adsos-style-ready (1500ms timeout -> safe fallback) on style-l3
   */
  function observeAdRender(renderedNode, callbacks, options) {
    var cb = callbacks || {};
    var opts = options || {};
    var timeoutMs = typeof opts.renderTimeoutMs === 'number' && opts.renderTimeoutMs > 0 ? opts.renderTimeoutMs : DEFAULT_TIMEOUT_MS;
    var settled = false;
    var timer = null;
    var cleanups = [];
    var renderMeta = { renderMode: 'media' };

    function runCleanups() {
      while (cleanups.length > 0) {
        var fn = cleanups.pop();
        try { fn(); } catch (_) {}
      }
    }

    function finish(ok, reason, meta) {
      if (settled) return;
      settled = true;
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      runCleanups();
      if (ok) {
        if (typeof cb.onLoaded === 'function') cb.onLoaded(meta || renderMeta);
      } else {
        if (typeof cb.onError === 'function') cb.onError(reason || 'asset_load_failed');
      }
    }

    if (!renderedNode) {
      finish(false, 'empty_render_node');
      return { cancel: function () { settled = true; runCleanups(); } };
    }

    var targets = [];
    var videoTargets = [];
    var audioTargets = [];
    var bgImageUrls = [];
    var tag = renderedNode.tagName ? String(renderedNode.tagName).toUpperCase() : '';
    if (tag === 'IFRAME' || tag === 'IMG') {
      targets.push(renderedNode);
    } else if (tag === 'VIDEO') {
      videoTargets.push(renderedNode);
    } else if (tag === 'AUDIO') {
      audioTargets.push(renderedNode);
    } else if (typeof renderedNode.querySelectorAll === 'function') {
      var list = renderedNode.querySelectorAll('img,iframe');
      for (var i = 0; i < list.length; i++) {
        var elItem = list[i];
        var elItemTag = elItem && elItem.tagName ? String(elItem.tagName).toUpperCase() : '';
        if (elItemTag === 'IMG' && typeof elItem.getAttribute === 'function') {
          if (elItem.getAttribute('data-adsos-video-poster') === '1' ||
              elItem.getAttribute('data-adsos-avatar') === '1' ||
              elItem.getAttribute('data-adsos-icon') === '1') {
            continue;
          }
        }
        targets.push(elItem);
      }
      try {
        var vList = renderedNode.querySelectorAll('video');
        for (var vi = 0; vi < vList.length; vi++) videoTargets.push(vList[vi]);
      } catch (_) {}
      try {
        var aList = renderedNode.querySelectorAll('audio');
        for (var ai = 0; ai < aList.length; ai++) audioTargets.push(aList[ai]);
      } catch (_) {}
      try {
        if (typeof Image === 'function') {
          var bgEls = renderedNode.querySelectorAll('[style*="background"]');
          for (var bi = 0; bi < bgEls.length; bi++) {
            var bgStr = (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function'
              ? (window.getComputedStyle(bgEls[bi]).backgroundImage || '')
              : '') || (bgEls[bi].style && bgEls[bi].style.backgroundImage) || '';
            var bm = /url\(["']?([^"')]+)["']?\)/i.exec(bgStr);
            if (bm && bm[1] && !/^data:image\/gif;base64,R0lGOD/i.test(bm[1])) {
              bgImageUrls.push(bm[1]);
            }
          }
        }
      } catch (_) {}
    }

    var totalTargets = targets.length + videoTargets.length + audioTargets.length + bgImageUrls.length;
    if (totalTargets === 0) {
      // Check for empty DPA or empty sanitized HTML
      var isEmptyDpa = false;
      try {
        if (typeof renderedNode.getAttribute === 'function' && renderedNode.getAttribute('data-adsos-dpa-empty') === '1') {
          isEmptyDpa = true;
        } else if (typeof renderedNode.querySelector === 'function') {
          if (renderedNode.querySelector('[data-adsos-dpa-empty="1"]')) {
            isEmptyDpa = true;
          } else {
            var dpaGrid = renderedNode.querySelector('[data-adsos-template="dpa"]');
            if (dpaGrid && typeof dpaGrid.querySelectorAll === 'function' && dpaGrid.querySelectorAll('.adsos-dpa-card').length === 0) {
              isEmptyDpa = true;
            }
          }
        }
      } catch (_) {}
      if (isEmptyDpa) {
        Promise.resolve().then(function () { finish(false, 'asset_empty_dpa'); });
        return { cancel: function () { settled = true; runCleanups(); } };
      }
      var hasVisibleContent = true;
      try {
        var isInlineBox = typeof renderedNode.getAttribute === 'function' && renderedNode.getAttribute('data-isolation') === 'inline';
        if (isInlineBox) {
          var txt = String(renderedNode.textContent || '').replace(/\s+/g, '');
          var hasVisualChild = Boolean(
            typeof renderedNode.querySelector === 'function' &&
            renderedNode.querySelector('svg,canvas,a,button,img,video,audio')
          ) || Boolean(renderedNode.innerHTML && String(renderedNode.innerHTML).replace(/<[^>]+>/g, '').trim().length > 0);
          if (!txt && !hasVisualChild) hasVisibleContent = false;
        }
      } catch (_) {}
      if (!hasVisibleContent) {
        Promise.resolve().then(function () { finish(false, 'asset_empty_html'); });
        return { cancel: function () { settled = true; runCleanups(); } };
      }
      renderMeta.renderMode = 'html';
      Promise.resolve().then(function () { finish(true, '', renderMeta); });
      return { cancel: function () { settled = true; runCleanups(); } };
    }

    var remaining = totalTargets;
    timer = setTimeout(function () {
      finish(false, 'asset_load_timeout');
    }, timeoutMs);

    function markOneLoaded(modeHint) {
      if (modeHint && renderMeta.renderMode !== 'poster_only') {
        renderMeta.renderMode = modeHint;
      }
      remaining--;
      if (remaining <= 0) finish(true, '', renderMeta);
    }

    // 1. Primary <video> elements (inline or structured)
    for (var vj = 0; vj < videoTargets.length; vj++) {
      (function (v) {
        var vSrc = (typeof v.getAttribute === 'function' && v.getAttribute('src')) || v.src || '';
        var posterUrl = (typeof v.getAttribute === 'function' && v.getAttribute('poster')) || '';
        var pIm = v.__adsosPosterImg || null;
        if (!String(vSrc).trim() && !posterUrl && !pIm) {
          finish(false, 'asset_broken_video');
          return;
        }
        if (typeof v.readyState === 'number' && v.readyState >= 2 && v.videoWidth > 0) {
          if (v.style) v.style.opacity = '1';
          if (pIm && pIm.style) pIm.style.display = 'none';
          markOneLoaded('video');
          return;
        }
        var vSettled = false;
        var vFailed = Boolean(!String(vSrc).trim() || v.error);
        var checkPosterFallback = function () {
          if (vSettled || settled) return;
          var fallbackPoster = posterUrl || (pIm && ((typeof pIm.getAttribute === 'function' && pIm.getAttribute('src')) || pIm.src || '')) || '';
          if (pIm && pIm.complete && pIm.naturalWidth > 0 && (!pIm.getAttribute || pIm.getAttribute('data-adsos-poster-failed') !== '1')) {
            vSettled = true;
            renderMeta.renderMode = 'poster_only';
            markOneLoaded('poster_only');
            return;
          }
          if (fallbackPoster && typeof Image === 'function') {
            var probePoster = new Image();
            probePoster.onload = function () {
              if (vSettled || settled) return;
              if (probePoster.naturalWidth > 0) {
                vSettled = true;
                renderMeta.renderMode = 'poster_only';
                markOneLoaded('poster_only');
              } else {
                vSettled = true;
                finish(false, 'asset_broken_video');
              }
            };
            probePoster.onerror = function () {
              if (vSettled || settled) return;
              vSettled = true;
              finish(false, 'asset_broken_video');
            };
            probePoster.src = fallbackPoster;
            return;
          }
          vSettled = true;
          finish(false, 'asset_broken_video');
        };
        if (vFailed) {
          checkPosterFallback();
          return;
        }
        var onVidReady = function () {
          if (vSettled || settled) return;
          if (typeof v.readyState === 'number' && v.readyState >= 2 && v.videoWidth > 0) {
            vSettled = true;
            if (v.style) v.style.opacity = '1';
            if (pIm && pIm.style) pIm.style.display = 'none';
            markOneLoaded('video');
          }
        };
        var onVidErr = function () {
          if (vSettled || settled) return;
          vFailed = true;
          if (v.style) v.style.opacity = '0';
          checkPosterFallback();
        };
        if (typeof v.addEventListener === 'function') {
          v.addEventListener('loadeddata', onVidReady, { once: true });
          v.addEventListener('canplay', onVidReady, { once: true });
          v.addEventListener('playing', onVidReady, { once: true });
          v.addEventListener('error', onVidErr, { once: true });
          cleanups.push(function () {
            if (typeof v.removeEventListener === 'function') {
              v.removeEventListener('loadeddata', onVidReady);
              v.removeEventListener('canplay', onVidReady);
              v.removeEventListener('playing', onVidReady);
              v.removeEventListener('error', onVidErr);
            }
          });
        }
        var vWaitTimer = setTimeout(function () {
          if (vSettled || settled) return;
          if (typeof v.readyState === 'number' && v.readyState >= 2 && v.videoWidth > 0) {
            onVidReady();
          } else {
            checkPosterFallback();
          }
        }, Math.min(timeoutMs, 3500));
        cleanups.push(function () { clearTimeout(vWaitTimer); });
      })(videoTargets[vj]);
    }

    // 2. Primary <audio> elements
    for (var aj = 0; aj < audioTargets.length; aj++) {
      (function (au) {
        var aSrc = (typeof au.getAttribute === 'function' && au.getAttribute('src')) || au.src || '';
        if (!String(aSrc).trim() || au.error) {
          finish(false, 'asset_broken_audio');
          return;
        }
        if (typeof au.readyState === 'number' && au.readyState >= 1) {
          markOneLoaded('audio');
          return;
        }
        var aSettled = false;
        var onAudOk = function () {
          if (aSettled || settled) return;
          aSettled = true;
          markOneLoaded('audio');
        };
        var onAudErr = function () {
          if (aSettled || settled) return;
          aSettled = true;
          finish(false, 'asset_broken_audio');
        };
        if (typeof au.addEventListener === 'function') {
          au.addEventListener('loadedmetadata', onAudOk, { once: true });
          au.addEventListener('canplay', onAudOk, { once: true });
          au.addEventListener('error', onAudErr, { once: true });
        }
        var aWaitTimer = setTimeout(function () {
          if (!aSettled && !settled) {
            if (typeof au.readyState === 'number' && au.readyState >= 1 && !au.error) onAudOk();
            else onAudErr();
          }
        }, Math.min(timeoutMs, 3500));
        cleanups.push(function () { clearTimeout(aWaitTimer); });
      })(audioTargets[aj]);
    }

    // 3. CSS background-image URLs
    for (var bj = 0; bj < bgImageUrls.length; bj++) {
      (function (bgUrl) {
        var probe = new Image();
        probe.onload = function () {
          if (probe.naturalWidth > 0) markOneLoaded('image');
          else finish(false, 'asset_broken_bg_image');
        };
        probe.onerror = function () {
          finish(false, 'asset_broken_bg_image');
        };
        probe.src = bgUrl;
      })(bgImageUrls[bj]);
    }

    // 4. <img> and <iframe> targets
    function pruneInlineBrokenDpaCard(el) {
      if (!el || typeof el.closest !== 'function') return '';
      var card = el.closest('[data-adsos-dpa-card="1"],.adsos-dpa-card');
      if (!card) return '';
      var cRoot = typeof card.closest === 'function' ? card.closest('[data-adsos-dpa-carousel="1"],[data-adsos-dpa="1"]') : null;
      if (card.parentNode) card.parentNode.removeChild(card);
      var rem = (cRoot && typeof cRoot.querySelectorAll === 'function')
        ? cRoot.querySelectorAll('[data-adsos-dpa-card="1"],.adsos-dpa-card').length
        : 0;
      if (cRoot && rem <= 1 && typeof cRoot.querySelectorAll === 'function') {
        var navs = cRoot.querySelectorAll('[data-adsos-dpa-prev="1"],[data-adsos-dpa-next="1"],[data-adsos-dpa-dots="1"]');
        for (var ni = 0; ni < navs.length; ni++) {
          if (navs[ni].style) navs[ni].style.display = 'none';
        }
      }
      if (cRoot && rem === 0) {
        if (typeof cRoot.setAttribute === 'function') cRoot.setAttribute('data-adsos-dpa-empty', '1');
        if (cRoot.style) cRoot.style.display = 'none';
        return 'empty';
      }
      return 'pruned';
    }
    for (var j = 0; j < targets.length; j++) {
      (function (el) {
        var elTag = el.tagName ? String(el.tagName).toUpperCase() : '';
        if (elTag === 'IMG' && el.complete) {
          if (el.naturalWidth > 0) {
            markOneLoaded('image');
          } else {
            var pState = pruneInlineBrokenDpaCard(el);
            if (pState === 'pruned') markOneLoaded('image');
            else finish(false, pState === 'empty' ? 'asset_empty_dpa' : 'asset_broken_image');
          }
          return;
        }
        var isoType = (elTag === 'IFRAME' && typeof el.getAttribute === 'function')
          ? String(el.getAttribute('data-isolation') || '')
          : '';
        // Style-L3: require adsos-style-ready within 1500ms, else invoke safe fallback!
        if (elTag === 'IFRAME' && isoType === 'style-l3' && typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
          var l3Rid = typeof el.getAttribute === 'function' ? String(el.getAttribute('data-request-id') || '') : '';
          var l3Settled = false;
          var l3Timer = setTimeout(function () {
            if (l3Settled || settled) return;
            l3Settled = true;
            if (typeof cb.onStyleFallback === 'function') {
              cb.onStyleFallback('l3_ready_timeout');
            }
            finish(false, 'l3_ready_timeout');
          }, typeof opts.l3ReadyTimeoutMs === 'number' && opts.l3ReadyTimeoutMs > 0 ? opts.l3ReadyTimeoutMs : 1500);
          cleanups.push(function () { clearTimeout(l3Timer); });
          var onL3Ready = function (ev) {
            if (l3Settled || settled || !ev || !ev.data || typeof ev.data !== 'object') return;
            var msg = ev.data;
            if (msg.type !== 'adsos-style-ready' && msg.type !== 'adsos:style-ready') return;
            if (el.contentWindow && ev.source && ev.source !== el.contentWindow) return;
            if (l3Rid && msg.requestId && String(msg.requestId) !== l3Rid) return;
            l3Settled = true;
            clearTimeout(l3Timer);
            if (typeof window.removeEventListener === 'function') {
              window.removeEventListener('message', onL3Ready);
            }
            if (msg.ok === false) {
              if (typeof cb.onStyleFallback === 'function') cb.onStyleFallback(msg.reason || 'l3_ready_failed');
              finish(false, msg.reason || 'l3_ready_failed');
            } else {
              markOneLoaded('style-l3');
            }
          };
          window.addEventListener('message', onL3Ready);
          cleanups.push(function () {
            if (typeof window.removeEventListener === 'function') {
              window.removeEventListener('message', onL3Ready);
            }
          });
          if (typeof el.addEventListener === 'function') {
            el.addEventListener('error', function () {
              if (l3Settled || settled) return;
              l3Settled = true;
              clearTimeout(l3Timer);
              if (typeof cb.onStyleFallback === 'function') cb.onStyleFallback('l3_load_error');
              finish(false, 'l3_load_error');
            }, { once: true });
          }
          return;
        }
        var isSandboxRenderFrame =
          elTag === 'IFRAME' &&
          typeof window !== 'undefined' &&
          typeof window.addEventListener === 'function' &&
          (
            isoType === 'srcdoc' ||
            isoType === 'isolated-origin' ||
            isoType === 'html5-bundle' ||
            (typeof el.srcdoc === 'string' && el.srcdoc.indexOf('__adsosSandboxRender') !== -1)
          );
        if (isSandboxRenderFrame) {
          var expectedRid = typeof el.getAttribute === 'function' ? String(el.getAttribute('data-request-id') || '') : '';
          var frameSettled = false;
          var onSandboxRenderMsg = function (ev) {
            if (frameSettled || settled || !ev || !ev.data || typeof ev.data !== 'object') return;
            var msg = ev.data;
            if (msg.__adsosSandboxRender !== true && msg.type !== 'adsos-sandbox-render') return;
            if (el.contentWindow && ev.source && ev.source !== el.contentWindow) return;
            if (expectedRid && msg.requestId && String(msg.requestId) !== expectedRid) return;
            frameSettled = true;
            if (typeof window.removeEventListener === 'function') {
              window.removeEventListener('message', onSandboxRenderMsg);
            }
            if (msg.ok === false) {
              finish(false, msg.reason || 'asset_broken_image');
            } else {
              if (msg.mode === 'poster_only') renderMeta.renderMode = 'poster_only';
              markOneLoaded(msg.mode || 'sandbox');
            }
          };
          window.addEventListener('message', onSandboxRenderMsg);
          cleanups.push(function () {
            if (typeof window.removeEventListener === 'function') {
              window.removeEventListener('message', onSandboxRenderMsg);
            }
          });
          var pingSandboxFrame = function () {
            if (!frameSettled && !settled && el.contentWindow && typeof el.contentWindow.postMessage === 'function') {
              try {
                el.contentWindow.postMessage({ schema: SANDBOX_MSG_SCHEMA, type: 'adsos-sandbox-render-ping', requestId: expectedRid }, '*');
              } catch (_) {}
            }
          };
          pingSandboxFrame();
          if (typeof el.addEventListener === 'function') {
            el.addEventListener('load', function () {
              pingSandboxFrame();
              // In Node mock DOMs where no real iframe document runs scripts (el.contentWindow absent),
              // allow load event to settle mock isolated-origin / html5-bundle frames without hanging.
              if ((isoType === 'isolated-origin' || isoType === 'html5-bundle') && !el.contentWindow && !frameSettled && !settled) {
                frameSettled = true;
                markOneLoaded(isoType);
              } else if (isoType === 'html5-bundle' && !frameSettled && !settled) {
                // Wave 41 §4: Managed html5-bundle MUST fail closed unless explicit adsos-sandbox-render ok:true arrives.
                // ONLY explicit opt-in (allowLegacyNoBridge: true) enables a degraded legacy_unverified fallback.
                var allowLegacy =
                  (typeof el.getAttribute === 'function' && el.getAttribute('data-adsos-allow-legacy-no-bridge') === '1') ||
                  Boolean(cb && cb.allowLegacyNoBridge === true);
                if (allowLegacy) {
                  var legacyTimer = setTimeout(function () {
                    if (!frameSettled && !settled) {
                      frameSettled = true;
                      markOneLoaded('legacy_unverified');
                    }
                  }, 500);
                  cleanups.push(function () { clearTimeout(legacyTimer); });
                }
              }
            }, { once: true });
            el.addEventListener('error', function () {
              finish(false, 'asset_load_error');
            }, { once: true });
          }
          return;
        }
        if (typeof el.addEventListener !== 'function') {
          markOneLoaded();
          return;
        }
        el.addEventListener('load', function onLoad() {
          if (elTag === 'IMG' && typeof el.naturalWidth === 'number' && el.naturalWidth === 0) {
            var pLoad = pruneInlineBrokenDpaCard(el);
            if (pLoad === 'pruned') {
              markOneLoaded('image');
            } else {
              finish(false, pLoad === 'empty' ? 'asset_empty_dpa' : 'asset_broken_image');
            }
            return;
          }
          markOneLoaded(elTag === 'IMG' ? 'image' : 'iframe');
        }, { once: true });
        el.addEventListener('error', function onErr() {
          if (elTag === 'IMG') {
            var pErr = pruneInlineBrokenDpaCard(el);
            if (pErr === 'pruned') {
              markOneLoaded('image');
              return;
            }
            if (pErr === 'empty') {
              finish(false, 'asset_empty_dpa');
              return;
            }
          }
          finish(false, 'asset_load_error');
        }, { once: true });
      })(targets[j]);
    }

    return {
      cancel: function () {
        settled = true;
        if (timer) {
          clearTimeout(timer);
          timer = null;
        }
        runCleanups();
      },
    };
  }

  /**
   * Two-phase real MRC viewability observer:
   *  - Phase 1: when visible ratio >= threshold while page is visible, fires onFirstViewable(ratioBps)
   *    so the server anchors server_first_viewable_at.
   *  - Phase 2: after continuous minVisibleMs >= threshold while visible, fires onViewable(ratioBps, continuousMs).
   */
  function observeContinuousViewability(element, callbacks, options) {
    if (!element || typeof IntersectionObserver === 'undefined') {
      return { disconnect: function () {} };
    }
    var opts = options || {};
    var threshold = typeof opts.threshold === 'number' ? opts.threshold : 0.5;
    var minVisibleMs = typeof opts.minVisibleMs === 'number' ? opts.minVisibleMs : 1000;
    // Small safety margin absorbs setTimeout timer clamping and Phase-1/2 RTT skew
    // so server-anchored elapsedMs and client continuous_visible_ms both clear minVisibleMs.
    var marginMs = typeof opts.clockMarginMs === 'number' ? Math.max(0, opts.clockMarginMs) : (minVisibleMs >= 500 ? 50 : 0);
    var targetMs = minVisibleMs + marginMs;
    var continuousStart = null;
    var anchored = false;
    var anchorPending = false;
    var anchorAckAt = null;
    var firstViewableClientMs = 0;
    var done = false;
    var lastRatio = 0;
    var lastRatioBps = 0;
    var timer = null;

    function pageVisible() {
      return typeof document === 'undefined' ? true : document.visibilityState === 'visible';
    }

    function clearTimer() {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
    }

    function onAnchorSettled() {
      anchorPending = false;
      anchorAckAt = Date.now();
      evaluate();
    }

    function evaluate() {
      lastRatioBps = Math.round(lastRatio * 10000);
      if (callbacks && typeof callbacks.onRatioChange === 'function') {
        callbacks.onRatioChange(lastRatioBps);
      }
      if (done) return;
      if (lastRatio >= threshold && pageVisible()) {
        if (continuousStart === null) {
          continuousStart = Date.now();
          if (!anchored) {
            anchored = true;
            firstViewableClientMs = continuousStart;
            if (callbacks && typeof callbacks.onFirstViewable === 'function') {
              var anchorRes = callbacks.onFirstViewable(lastRatioBps);
              if (anchorRes && typeof anchorRes.then === 'function') {
                anchorPending = true;
                anchorRes.then(onAnchorSettled, onAnchorSettled);
              } else {
                anchorAckAt = Date.now();
              }
            } else {
              anchorAckAt = Date.now();
            }
          }
        }
        if (anchorPending) return;
        if (!timer) {
          var baseStart = anchorAckAt !== null && anchorAckAt > continuousStart ? anchorAckAt : continuousStart;
          var remaining = Math.max(0, targetMs - (Date.now() - baseStart));
          timer = setTimeout(function () {
            timer = null;
            if (done || anchorPending) return;
            if (lastRatio >= threshold && pageVisible() && continuousStart !== null) {
              var now = Date.now();
              var curBase = anchorAckAt !== null && anchorAckAt > continuousStart ? anchorAckAt : continuousStart;
              if (now - curBase < targetMs) {
                evaluate();
                return;
              }
              done = true;
              // V04: Keep lightweight IntersectionObserver connected after Phase-2 viewability
              // so scroll-out / scroll-back updates lastRatioBps accurately for autoRefresh eligibility!
              var elapsed = now - continuousStart;
              lastRatioBps = Math.round(lastRatio * 10000);
              if (callbacks && typeof callbacks.onViewable === 'function') {
                callbacks.onViewable(lastRatioBps, elapsed);
              }
            }
          }, remaining);
        }
      } else {
        continuousStart = null;
        clearTimer();
      }
    }

    var observer = new IntersectionObserver(
      function (entries) {
        for (var i = 0; i < entries.length; i++) {
          lastRatio = entries[i].intersectionRatio;
          evaluate();
        }
      },
      { threshold: [0, 0.25, 0.5, 0.75, 1] }
    );
    observer.observe(element);
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', evaluate);
    }

    return {
      getLastVisibleRatioBps: function () { return lastRatioBps; },
      getFirstViewableClientMs: function () { return firstViewableClientMs; },
      disconnect: function () {
        clearTimer();
        observer.disconnect();
        if (typeof document !== 'undefined') {
          document.removeEventListener('visibilitychange', evaluate);
        }
      },
    };
  }

  function createPublisherSdk(config, transport) {
    if (!config || !config.siteId || !config.zoneId) {
      throw new Error('siteId and zoneId are required');
    }
    var send = transport || createBrowserTransport(config.endpoint, { timeoutMs: config.timeoutMs, fetchImpl: config.fetchImpl });
    var session = {};
    var resolvedSdkConfig = (config.sdkConfig && typeof config.sdkConfig === 'object') ? config.sdkConfig : null;
    // LOG-03: strictly server-issued time-boxed debug grant (ignores URL params / localStorage / bare debug:true).
    var emitDebug = createDebugLogger(function () {
      return (resolvedSdkConfig && resolvedSdkConfig.debug) || (session.sdkConfig && session.sdkConfig.debug) || (config.serverDebug && typeof config.serverDebug === 'object' ? config.serverDebug : null);
    }, config.debugLogFn);
    var domSampleSeq = 0;
    var domSampleRateBps = typeof config.domSampleRateBps === 'number'
      ? config.domSampleRateBps
      : (typeof config.dom_sample_rate_bps === 'number' ? config.dom_sample_rate_bps : DEFAULT_DOM_SAMPLE_RATE_BPS);
    var cachedCmpPayload = null;

    function onCmpUpdated(ev) {
      var detail = ev && ev.detail ? ev.detail : null;
      if (!detail || typeof detail !== 'object') return;
      if (detail.consent && typeof detail.consent === 'object') {
        cachedCmpPayload = detail;
      } else {
        cachedCmpPayload = { consent: detail, receipt_id: detail.receipt_id || detail.receiptId || '' };
      }
      if (typeof config.onCmpUpdated === 'function') {
        try { config.onCmpUpdated(cachedCmpPayload); } catch (_) {}
      }
    }
    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      document.addEventListener('adsos:cmp:updated', onCmpUpdated);
      document.addEventListener('adsos:consent', onCmpUpdated);
    }

    function unsubscribeCmp() {
      if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
        document.removeEventListener('adsos:cmp:updated', onCmpUpdated);
        document.removeEventListener('adsos:consent', onCmpUpdated);
      }
    }

    async function fetchConfig() {
      var res = await send(SDK_PATHS.sdkConfig, undefined, 'GET');
      if (res && res.ok && res.data && typeof res.data === 'object') {
        resolvedSdkConfig = res.data;
        session.sdkConfig = res.data;
        var rBps = typeof res.data.dom_sample_rate_bps === 'number'
          ? res.data.dom_sample_rate_bps
          : (res.data.telemetry && typeof res.data.telemetry.dom_sample_rate_bps === 'number' ? res.data.telemetry.dom_sample_rate_bps : null);
        if (rBps !== null && !isNaN(rBps)) {
          domSampleRateBps = Math.max(0, Math.min(10000, Math.floor(rBps)));
        }
      }
      return res;
    }

    function getEventsBatchUrl() {
      return resolveEventsBatchUrl(config, resolvedSdkConfig, config.endpoint);
    }

    async function requestAd(ctx) {
      var c = ctx || {};
      var requestId = c.requestId || randomId('req');
      // Review #03 / Doc 30 D-30-04: collectCmpConsent MUST execute strictly BEFORE collectProbeEvidence!
      // When CMP resolves to denied / unknown / gpc / contextual_only, DO NOT collect or attach cross-site probe/kinematics telemetry.
      var cmpResolved = await collectCmpConsent(c.consent || config.consent, { cachedCmp: cachedCmpPayload, cmpTimeoutMs: config.cmpTimeoutMs });
      var normalizedConsent = cmpResolved.consent;
      var probeAllowed = isProbeTelemetryAllowed(normalizedConsent, cmpResolved.rawConsent, c.consent, config.consent);
      session.privacySuppressed = !probeAllowed;
      var probe = probeAllowed
        ? await collectProbeEvidence(config, Object.assign({ siteId: config.siteId, zoneId: config.zoneId }, c))
        : { probe_session_id: '', sealed_evidence: '' };
      if (!probeAllowed) {
        session.probeSessionId = '';
        session.sealedEvidence = '';
      }
      var cmpReceiptId = c.cmpReceiptId || c.cmp_receipt_id || cmpResolved.receiptId || '';
      var rtVisitorId = readRetargetingVisitorId(config, c, normalizedConsent, cmpResolved.rawConsent);
      var pageCtx = collectContextualSignals();
      var brandId = c.brandId || c.brand_id || config.brandId || config.brand_id || '';
      var dev = Object.assign({}, detectClientDeviceHints(), c.device || {});
      var cfgLocale = c.locale || config.locale || '';
      if (cfgLocale === 'auto' && typeof navigator !== 'undefined' && navigator.language) {
        cfgLocale = navigator.language;
      }
      if (!dev.language && cfgLocale && cfgLocale !== 'auto') {
        dev.language = cfgLocale;
      }
      var sub1 = String(c.sub1 || config.sub1 || '').trim();
      var sub2 = String(c.sub2 || config.sub2 || '').trim();
      var sub3 = String(c.sub3 || config.sub3 || '').trim();
      var sub4 = String(c.sub4 || config.sub4 || '').trim();
      var sub5 = String(c.sub5 || config.sub5 || '').trim();
      var reqPromoCode = String(c.promo_code || c.promoCode || config.promo_code || config.promoCode || '').trim();
      var payload = {
        requestId: requestId,
        brand_id: brandId || undefined,
        siteId: config.siteId,
        zoneId: config.zoneId,
        publisherId: config.publisherId || '',
        pageUrl: c.pageUrl || (typeof location !== 'undefined' ? location.href : ''),
        userAgent: c.userAgent || (typeof navigator !== 'undefined' ? navigator.userAgent : ''),
        device: dev,
        geo: c.geo || {},
        keywords: c.keywords || [],
        pageTitle: c.pageTitle || pageCtx.pageTitle || undefined,
        metaKeywords: c.metaKeywords || (pageCtx.metaKeywords.length ? pageCtx.metaKeywords : undefined),
        pageSnippet: c.pageSnippet || pageCtx.pageSnippet || undefined,
        bcat: Array.isArray(c.bcat) ? c.bcat : undefined,
        badv: Array.isArray(c.badv) ? c.badv : undefined,
        bapp: Array.isArray(c.bapp) ? c.bapp : undefined,
        consent: normalizedConsent,
        cmp_receipt_id: cmpReceiptId || undefined,
        visitorId: rtVisitorId || undefined,
        userKey: c.userKey || '',
        sessionId: c.sessionId || '',
        probe_session_id: probe.probe_session_id || undefined,
        sealed_evidence: probe.sealed_evidence || undefined,
        presentation: c.presentation || config.presentation || '',
        format: c.format || config.format || '',
        width: (typeof c.width === 'number' && c.width > 0) ? Math.floor(c.width) : (typeof config.width === 'number' && config.width > 0 ? Math.floor(config.width) : undefined),
        height: (typeof c.height === 'number' && c.height > 0) ? Math.floor(c.height) : (typeof config.height === 'number' && config.height > 0 ? Math.floor(config.height) : undefined),
        allowedSizes: (function () {
          var norm = normalizeAllowedSizesList(c.allowedSizes || c.allowed_sizes);
          if (norm.length === 0) norm = normalizeAllowedSizesList(config.allowedSizes || config.allowed_sizes);
          return norm.length > 0 ? norm : undefined;
        })(),
        containerWidth: (typeof c.containerWidth === 'number' && c.containerWidth > 0) ? Math.floor(c.containerWidth) : (typeof config.containerWidth === 'number' && config.containerWidth > 0 ? Math.floor(config.containerWidth) : undefined),
        sub1: sub1 || undefined,
        sub2: sub2 || undefined,
        sub3: sub3 || undefined,
        sub4: sub4 || undefined,
        sub5: sub5 || undefined,
        promo_code: reqPromoCode || undefined,
      };
      var reqHeaders = {};
      if (brandId) reqHeaders['X-AdsOS-Brand-ID'] = brandId;
      if (probe.probe_session_id) reqHeaders['X-Adsos-Probe-Session'] = probe.probe_session_id;
      if (probe.sealed_evidence) reqHeaders['X-Adsos-Sealed-Evidence'] = probe.sealed_evidence;
      var reqStartMs = Date.now();
      var consentSummary = normalizedConsent && normalizedConsent.personalizationAllowed === false ? 'contextual_only' : 'personalized';
      emitDebug({
        site_id: config.siteId,
        zone_id: config.zoneId,
        request_id: requestId,
        stage: 'request',
        result: 'pending',
        format: c.format || config.format || '',
        consent_state: consentSummary,
      });
      var res = await send(SDK_PATHS.adRequest, payload, 'POST', { headers: reqHeaders });
      if (res && res.ok && res.data && res.data.debug && isValidServerDebugGrant(res.data.debug, Date.now())) {
        resolvedSdkConfig = Object.assign({}, resolvedSdkConfig || {}, { debug: res.data.debug });
      }
      var reqElapsedMs = Math.max(0, Date.now() - reqStartMs);
      if (res.ok && res.data && res.data.decision) {
        var d = res.data.decision;
        var trk = d.trackers || {};
        if (!resolvedSdkConfig && (res.data.events_origin || res.data.eventsOrigin || (res.data.endpoints && (res.data.endpoints.events_batch || res.data.endpoints.eventsBatch)))) {
          resolvedSdkConfig = {
            events_origin: res.data.events_origin || res.data.eventsOrigin || '',
            endpoints: res.data.endpoints || undefined,
          };
        }
        session = {
          requestId: d.requestId || requestId,
          decision: d,
          sdkConfig: resolvedSdkConfig,
          probeSessionId: probe.probe_session_id || '',
          sealedEvidence: probe.sealed_evidence || '',
          impProof: parseProofFromUrl(trk.impression || ''),
          viewProof: parseProofFromUrl(trk.viewability || ''),
          clickProof: parseProofFromUrl(trk.click || ''),
          viewAnchorSig: d.viewAnchorToken || d.view_anchor_token || '',
          firstViewableAt: '',
          lastVisibleRatioBps: null,
          firstViewableClientMs: 0,
          cmpReceiptId: cmpReceiptId || '',
        };
        emitDebug({
          site_id: config.siteId,
          zone_id: config.zoneId,
          request_id: session.requestId,
          stage: 'response',
          result: 'filled',
          reason_code: 'ok',
          format: d.presentation || d.format || '',
          size: d.width && d.height ? (d.width + 'x' + d.height) : '',
          elapsed_ms: reqElapsedMs,
          viewability_state: 'pending',
          consent_state: consentSummary,
        });
      } else {
        emitDebug({
          site_id: config.siteId,
          zone_id: config.zoneId,
          request_id: (res && res.data && (res.data.request_id || res.data.requestId)) || requestId,
          stage: 'response',
          result: res && res.ok ? 'no_fill' : 'error',
          reason_code: (res && res.data && (res.data.reason || res.data.error)) || (res && res.status ? ('http_' + res.status) : 'no_fill'),
          elapsed_ms: reqElapsedMs,
          consent_state: consentSummary,
        });
      }
      return res;
    }

    async function trackDomSample(slotEl, extra) {
      var opts = extra || {};
      var rid = opts.request_id || session.requestId || (session.impProof && session.impProof.rid) || '';
      var exp = opts.exp || (session.impProof && session.impProof.exp) || '';
      var sig = opts.sig || (session.impProof && session.impProof.sig) || '';
      var effectiveRate = typeof opts.domSampleRateBps === 'number'
        ? opts.domSampleRateBps
        : (typeof opts.dom_sample_rate_bps === 'number' ? opts.dom_sample_rate_bps : domSampleRateBps);
      if (!opts.force && !shouldSampleDom(rid, effectiveRate)) {
        return { ok: true, sampled: false, dom_sample_rate_bps: effectiveRate };
      }
      if (!rid || !sig) {
        return { ok: false, sampled: false, error: 'no_active_session' };
      }
      domSampleSeq += 1;
      var diag = collectDomSampleDiagnostics(slotEl, opts);
      var body = {
        request_id: rid,
        event_type: 'dom_sample',
        exp: exp,
        sig: sig,
        dom_sample_seq: typeof opts.dom_sample_seq === 'number' ? opts.dom_sample_seq : domSampleSeq,
        dom_sample: diag.dom_sample,
      };
      var res = await send(SDK_PATHS.events, body, 'POST');
      return Object.assign({ sampled: true, dom_sample_rate_bps: effectiveRate, diagnostics: diag }, res);
    }

    async function trackBatch(items, trackOpts) {
      var list = Array.isArray(items) ? items : [];
      var privacySuppressed = Boolean(session.privacySuppressed);
      var liveSeal = !privacySuppressed && hasLiveGRSeal();
      var baseProbe = null;
      if (privacySuppressed) {
        baseProbe = { probe_session_id: '', sealed_evidence: '' };
      } else if (!liveSeal) {
        var singleKind = list.length === 1 && list[0] && list[0].event_type ? String(list[0].event_type) : 'batch';
        baseProbe = await collectProbeEvidence(config, {
          siteId: config.siteId,
          zoneId: config.zoneId,
          brandId: config.brandId || config.brand_id || '',
          probe_session_id: session.probeSessionId,
          sealed_evidence: session.sealedEvidence,
          batchKind: singleKind,
        });
        if (baseProbe.probe_session_id) {
          session.probeSessionId = baseProbe.probe_session_id;
        }
        if (baseProbe.sealed_evidence) {
          session.sealedEvidence = baseProbe.sealed_evidence;
        }
      }
      var events = [];
      var lastProbe = baseProbe || { probe_session_id: session.probeSessionId || '', sealed_evidence: session.sealedEvidence || '' };
      for (var ei = 0; ei < list.length; ei++) {
        var ev = list[ei] || {};
        var evProbe = baseProbe;
        // Mint a fresh single-use transport envelope per outbound event when active.
        if (liveSeal && !ev.sealed_evidence) {
          evProbe = await collectProbeEvidence(config, {
            siteId: config.siteId,
            zoneId: config.zoneId,
            brandId: config.brandId || config.brand_id || '',
            probe_session_id: session.probeSessionId,
            sealed_evidence: '',
            fresh: true,
            batchKind: ev.event_type || 'batch',
          });
          if (evProbe.probe_session_id) {
            session.probeSessionId = evProbe.probe_session_id;
          }
          if (evProbe.sealed_evidence) {
            session.sealedEvidence = evProbe.sealed_evidence;
          } else if (session.sealedEvidence) {
            evProbe = {
              probe_session_id: evProbe.probe_session_id || session.probeSessionId || '',
              sealed_evidence: session.sealedEvidence,
            };
          }
          lastProbe = evProbe;
        }
        var proof =
          ev.event_type === 'viewability'
            ? session.viewProof
            : ev.event_type === 'click'
              ? session.clickProof
              : session.impProof;
        proof = proof || {};
        var merged = Object.assign(
          {
            request_id: ev.request_id || session.requestId || proof.rid || '',
            exp: ev.exp || proof.exp || '',
            sig: ev.sig || proof.sig || '',
          },
          ev
        );
        if (!merged.probe_session_id && evProbe && evProbe.probe_session_id) {
          merged.probe_session_id = evProbe.probe_session_id;
        }
        if (!merged.sealed_evidence && evProbe && evProbe.sealed_evidence) {
          merged.sealed_evidence = evProbe.sealed_evidence;
        }
        events.push(merged);
      }
      var optsObj = trackOpts || {};
      var batchOverride = resolveEventsBatchOverride(
        Object.assign({}, config, optsObj),
        optsObj.sdkConfig || resolvedSdkConfig,
        config.endpoint
      );
      if (optsObj.beacon === true && typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
        var beaconUrl = batchOverride || buildEndpointUrl(config.endpoint, SDK_PATHS.eventsBatch);
        var payloadStr = JSON.stringify({ events: events });
        var beaconBody = typeof Blob === 'function' ? new Blob([payloadStr], { type: 'application/json' }) : payloadStr;
        var sent = navigator.sendBeacon(beaconUrl, beaconBody) === true;
        return { ok: sent, beacon: true, url: beaconUrl };
      }
      var reqHeaders = {};
      var brandId = config.brandId || config.brand_id || '';
      if (brandId) reqHeaders['X-AdsOS-Brand-ID'] = brandId;
      var headerProbeSid = (lastProbe && lastProbe.probe_session_id) || session.probeSessionId || '';
      if (headerProbeSid) reqHeaders['X-Adsos-Probe-Session'] = headerProbeSid;
      if (events.length === 1 && events[0] && events[0].sealed_evidence) {
        reqHeaders['X-Adsos-Sealed-Evidence'] = events[0].sealed_evidence;
      } else if (!liveSeal && lastProbe && lastProbe.sealed_evidence) {
        reqHeaders['X-Adsos-Sealed-Evidence'] = lastProbe.sealed_evidence;
      }
      var batchRes = await send(batchOverride || SDK_PATHS.eventsBatch, { events: events }, 'POST', { headers: reqHeaders });
      if (batchRes && typeof batchRes === 'object') {
        batchRes.__sentEvents = events;
        batchRes.__sentHeaders = reqHeaders;
      }
      return batchRes;
    }

    async function trackImpression(extra) {
      return trackBatch([Object.assign({ event_type: 'impression' }, extra || {})]);
    }

    async function trackViewability(visibleRatioBps, continuousVisibleMs, extra) {
      if (typeof visibleRatioBps === 'number' && visibleRatioBps >= 0) {
        session.lastVisibleRatioBps = visibleRatioBps;
        if (!session.firstViewableClientMs && visibleRatioBps > 0) {
          session.firstViewableClientMs = Date.now();
        }
      }
      var domDiag = collectDomSampleDiagnostics((extra && extra.slotEl) || session.slotEl || null, extra);
      var stackedOccluded = Boolean(
        extra && extra.stacked_occluded !== undefined
          ? extra.stacked_occluded
          : (extra && extra.stackedOccluded !== undefined
              ? extra.stackedOccluded
              : (domDiag && domDiag.dom_sample && domDiag.dom_sample.stacked_occluded))
      );
      var iframeDepth = (extra && typeof extra.iframe_depth === 'number')
        ? Math.max(0, Math.floor(extra.iframe_depth))
        : ((extra && typeof extra.iframeDepth === 'number')
            ? Math.max(0, Math.floor(extra.iframeDepth))
            : (domDiag && typeof domDiag.iframe_depth === 'number' ? domDiag.iframe_depth : measureIframeDepth()));
      var isOccluded = (extra && extra.occluded !== undefined) ? Boolean(extra.occluded) : stackedOccluded;
      var body = Object.assign(
        {
          event_type: 'viewability',
          visible_ratio_bps: visibleRatioBps,
          continuous_visible_ms: continuousVisibleMs || 0,
          page_visible: typeof document === 'undefined' ? true : document.visibilityState === 'visible',
          occluded: isOccluded,
          stacked_occluded: stackedOccluded,
          iframe_depth: iframeDepth,
        },
        extra || {}
      );
      if (session.viewAnchorSig) {
        body.view_anchor_sig = session.viewAnchorSig;
        body.first_viewable_at = session.firstViewableAt;
      }
      var res = await trackBatch([body]);
      if (res.ok && res.data && Array.isArray(res.data.results) && res.data.results[0]) {
        var first = res.data.results[0];
        if (first.view_anchor_sig) {
          session.viewAnchorSig = first.view_anchor_sig;
          session.firstViewableAt = first.first_viewable_at || '';
        }
      }
      return res;
    }

    async function releaseOnNoRender(reason) {
      if (!session.requestId || !session.impProof || !session.impProof.sig) {
        return { ok: false, error: 'no_active_session' };
      }
      return send(
        SDK_PATHS.reservationRelease,
        {
          request_id: session.requestId,
          exp: session.impProof.exp,
          sig: session.impProof.sig,
          reason: reason || 'no_render',
        },
        'POST'
      );
    }

    async function requestSpc(slots, ctx) {
      var c = ctx || {};
      // Review #03 / Doc 30 D-30-04: collectCmpConsent MUST execute strictly BEFORE collectProbeEvidence!
      var cmpResolved = await collectCmpConsent(c.consent || config.consent, { cachedCmp: cachedCmpPayload, cmpTimeoutMs: config.cmpTimeoutMs });
      var normalizedConsent = cmpResolved.consent;
      var probeAllowed = isProbeTelemetryAllowed(normalizedConsent, cmpResolved.rawConsent, c.consent, config.consent);
      session.privacySuppressed = !probeAllowed;
      var probe = probeAllowed
        ? await collectProbeEvidence(config, Object.assign({ siteId: config.siteId, zoneId: config.zoneId }, c))
        : { probe_session_id: '', sealed_evidence: '' };
      if (probeAllowed) {
        if (probe.probe_session_id) session.probeSessionId = probe.probe_session_id;
        if (probe.sealed_evidence) session.sealedEvidence = probe.sealed_evidence;
      } else {
        session.probeSessionId = '';
        session.sealedEvidence = '';
      }
      var cmpReceiptId = c.cmpReceiptId || c.cmp_receipt_id || cmpResolved.receiptId || '';
      var rtVisitorId = readRetargetingVisitorId(config, c, normalizedConsent, cmpResolved.rawConsent);
      var brandId = c.brandId || c.brand_id || config.brandId || config.brand_id || '';
      var dev = Object.assign({}, detectClientDeviceHints(), c.device || {});
      var cfgLocale = c.locale || config.locale || '';
      if (cfgLocale === 'auto' && typeof navigator !== 'undefined' && navigator.language) {
        cfgLocale = navigator.language;
      }
      if (!dev.language && cfgLocale && cfgLocale !== 'auto') {
        dev.language = cfgLocale;
      }
      var payload = {
        brand_id: brandId || undefined,
        siteId: config.siteId,
        publisherId: config.publisherId || '',
        pageUrl: c.pageUrl || (typeof location !== 'undefined' ? location.href : ''),
        referrer: c.referrer || (typeof document !== 'undefined' ? document.referrer : ''),
        userAgent: c.userAgent || (typeof navigator !== 'undefined' ? navigator.userAgent : ''),
        device: dev,
        geo: c.geo || {},
        keywords: c.keywords || [],
        customKv: c.customKv || undefined,
        consent: normalizedConsent,
        cmp_receipt_id: cmpReceiptId || undefined,
        visitorId: rtVisitorId || undefined,
        userKey: c.userKey || '',
        sessionId: c.sessionId || '',
        probe_session_id: probe.probe_session_id || undefined,
        sealed_evidence: probe.sealed_evidence || undefined,
        slots: Array.isArray(slots) ? slots.map(function (sl) {
          if (!sl || typeof sl !== 'object') return sl;
          var copy = Object.assign({}, sl);
          if (copy.allowedSizes !== undefined || copy.allowed_sizes !== undefined) {
            var normSl = normalizeAllowedSizesList(copy.allowedSizes !== undefined ? copy.allowedSizes : copy.allowed_sizes);
            delete copy.allowed_sizes;
            if (normSl.length > 0) copy.allowedSizes = normSl;
            else delete copy.allowedSizes;
          }
          return copy;
        }) : [],
      };
      var reqHeaders = {};
      if (brandId) reqHeaders['X-AdsOS-Brand-ID'] = brandId;
      return send(SDK_PATHS.spc, payload, 'POST', { headers: reqHeaders });
    }

    async function subscribePush(opts) {
      var o = opts || {};
      if (!o.consentGranted) return { ok: false, error: 'consent_required' };
      var sub = o.subscription;
      if (!sub && typeof navigator !== 'undefined' && navigator.serviceWorker && typeof PushManager !== 'undefined') {
        var keyRes = await send(SDK_PATHS.pushVapidKey + (o.brandId ? '?brand_id=' + encodeURIComponent(o.brandId) : ''), undefined, 'GET');
        if (!keyRes.ok || !keyRes.data || !keyRes.data.public_key_b64url) return keyRes;
        var reg = await navigator.serviceWorker.register(o.swPath || SDK_PATHS.sw);
        var pmSub = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(keyRes.data.public_key_b64url),
        });
        sub = pmSub.toJSON();
      }
      if (!sub || !sub.endpoint) return { ok: false, error: 'subscription_unavailable' };
      return send(SDK_PATHS.pushSubscribe, {
        brand_id: o.brandId || '',
        endpoint_url: sub.endpoint,
        keys: sub.keys || {},
        zone_id: config.zoneId || '',
        campaign_id: o.campaignId || '',
        consent_granted: true,
        topics: Array.isArray(o.topics) ? o.topics : undefined,
      }, 'POST');
    }

    async function unsubscribePush(opts) {
      var o = opts || {};
      return send(SDK_PATHS.pushUnsubscribe, {
        brand_id: o.brandId || '',
        subscription_id: o.subscriptionId || '',
        endpoint_url: o.endpointUrl || '',
      }, 'DELETE');
    }

    function stripVisitorPageUrlQuery(rawUrl) {
      var s = String(rawUrl || '').trim();
      if (!s) return '';
      try {
        var u = new URL(s);
        if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
        return u.origin + u.pathname;
      } catch (_) {
        var cut = s.search(/[?#]/);
        return cut >= 0 ? s.slice(0, cut) : s;
      }
    }

    async function reportAdFeedback(feedback) {
      var fb = feedback || {};
      var d = session.decision || {};
      var brandId = fb.brandId || fb.brand_id || config.brandId || config.brand_id || d.brandId || d.brand_id || '';
      var payload = {
        request_id: fb.request_id || fb.requestId || session.requestId || d.requestId || '',
        campaign_id: fb.campaign_id || fb.campaignId || d.campaignId || '',
        creative_id: fb.creative_id || fb.creativeId || d.creativeId || '',
        advertiser_id: fb.advertiser_id || fb.advertiserId || d.advertiserId || '',
        publisher_id: fb.publisher_id || fb.publisherId || config.publisherId || '',
        zone_id: fb.zone_id || fb.zoneId || config.zoneId || '',
        site_id: fb.site_id || fb.siteId || config.siteId || '',
        reason_code: fb.reason_code || fb.reasonCode || (fb.action === 'mute' ? 'repetitive' : 'other'),
        action: fb.action || 'report',
        comment: fb.comment || '',
        page_url: stripVisitorPageUrlQuery(fb.page_url || fb.pageUrl || (typeof location !== 'undefined' ? location.href : '')),
        user_key: fb.user_key || fb.userKey || '',
      };
      if (brandId) payload.brand_id = brandId;
      var reqHeaders = { 'Content-Type': 'application/json' };
      if (brandId) reqHeaders['X-AdsOS-Brand-ID'] = brandId;
      if (typeof transport === 'function') {
        var maxRetries = typeof config.feedbackMaxRetries === 'number' ? Math.max(0, Math.min(3, Math.floor(config.feedbackMaxRetries))) : 2;
        var baseDelay = typeof config.feedbackRetryDelayMs === 'number' && config.feedbackRetryDelayMs >= 0 ? Math.min(2000, config.feedbackRetryDelayMs) : 150;
        var attempts = 0;
        var lastRes = { ok: false, acked: false, status: 0, attempts: 0, data: null, error: 'feedback_failed' };
        for (var i = 0; i <= maxRetries; i++) {
          attempts++;
          var res = await send(SDK_PATHS.adFeedback, payload, 'POST', { headers: reqHeaders });
          var acked = Boolean(res && res.ok && res.data && res.data.ok === true);
          if (acked) {
            return { ok: true, acked: true, status: res.status || 200, attempts: attempts, data: res.data };
          }
          var st = (res && res.status) || 0;
          lastRes = { ok: false, acked: false, status: st, attempts: attempts, data: res && res.data, error: (res && res.data && res.data.error) || 'feedback_not_acknowledged' };
          var transient = st === 0 || st === 408 || st === 429 || st >= 500;
          if (!transient || i === maxRetries) return lastRes;
          if (baseDelay > 0) await new Promise(function (resolve) { setTimeout(resolve, baseDelay * Math.pow(2, i)); });
        }
        return lastRes;
      }
      var fetchFn = config.fetchImpl || (typeof fetch === 'function' ? fetch : null);
      var feedbackUrl = buildEndpointUrl(config.endpoint, SDK_PATHS.adFeedback);
      return postFeedbackWithRetry(fetchFn, feedbackUrl, reqHeaders, payload, {
        maxRetries: config.feedbackMaxRetries,
        retryDelayMs: config.feedbackRetryDelayMs,
      });
    }

    async function submitCmpReceipt(receipt) {
      var rc = receipt || {};
      var brandId = rc.brandId || rc.brand_id || config.brandId || config.brand_id || '';
      var payload = Object.assign({}, rc, {
        site_id: rc.site_id || rc.siteId || config.siteId || '',
        zone_id: rc.zone_id || rc.zoneId || config.zoneId || '',
      });
      delete payload.brandId;
      if (brandId) payload.brand_id = brandId;
      else delete payload.brand_id;
      var reqHeaders = {};
      if (brandId) reqHeaders['X-AdsOS-Brand-ID'] = brandId;
      return send(SDK_PATHS.cmpReceipt, payload, 'POST', { headers: reqHeaders });
    }

    async function trackClick(extra) {
      var ex = extra || {};
      var proof = session.clickProof && session.clickProof.sig ? session.clickProof : {};
      var eid = ex.event_id || ex.eid || randomId('clk');
      var body = Object.assign({
        event_type: 'click',
        event_id: eid,
        request_id: ex.request_id || session.requestId || proof.rid || '',
        exp: ex.exp || proof.exp || '',
        sig: ex.sig || proof.sig || '',
        page_visible: typeof document === 'undefined' ? true : document.visibilityState === 'visible',
      }, ex);
      if (typeof session.lastVisibleRatioBps === 'number' && body.visible_ratio_bps === undefined) {
        body.visible_ratio_bps = Math.round(session.lastVisibleRatioBps);
      }
      var res = await trackBatch([body]);
      var sentEvent = (res && Array.isArray(res.__sentEvents) && res.__sentEvents[0]) ? res.__sentEvents[0] : body;
      var sentHeaders = (res && res.__sentHeaders && typeof res.__sentHeaders === 'object') ? res.__sentHeaders : {};
      var delivery = classifyBatchClickDelivery(
        res && typeof res.status === 'number' ? res.status : 0,
        res ? (res.data !== undefined && res.data !== null ? res.data : res.raw) : null,
        eid
      );
      var outRes = res && typeof res === 'object' ? Object.assign({}, res) : { ok: false, status: 0 };
      delete outRes.__sentEvents;
      delete outRes.__sentHeaders;
      if (!delivery.ok) {
        outRes.ok = false;
        outRes.retryable = delivery.retryable;
        if (delivery.error && !outRes.error) outRes.error = delivery.error;
        if (delivery.retryable) {
          var outboxUrl = resolveEventsBatchUrl(config, session.sdkConfig);
          if (outboxUrl) {
            var outboxHdrs = Object.assign({ 'Content-Type': 'application/json' }, sentHeaders);
            if (config.brandId && !outboxHdrs['X-AdsOS-Brand-ID']) outboxHdrs['X-AdsOS-Brand-ID'] = config.brandId;
            if (sentEvent.probe_session_id && !outboxHdrs['X-Adsos-Probe-Session']) outboxHdrs['X-Adsos-Probe-Session'] = sentEvent.probe_session_id;
            if (sentEvent.sealed_evidence && !outboxHdrs['X-Adsos-Sealed-Evidence']) outboxHdrs['X-Adsos-Sealed-Evidence'] = sentEvent.sealed_evidence;
            upsertClickOutboxEntry({
              eid: eid,
              url: outboxUrl,
              headers: outboxHdrs,
              body: JSON.stringify({ events: [sentEvent] }),
              ts: Date.now(),
              attempts: 1,
            });
            outRes.queued = true;
          }
        }
      }
      // Non-billable redirect trace: record redirect telemetry if requested without double-charging.
      if (ex.redirectTrace === true || ex.nonBillableRedirectTrace === true) {
        var clickUrl = (session.decision && (session.decision.clickRedirectUrl || (session.decision.trackers && session.decision.trackers.click))) || '';
        if (clickUrl) {
          var traceRes = dispatchTrackedClick(clickUrl, session, config, Object.assign({ eid: eid }, ex));
          return Object.assign({ redirectTrace: traceRes }, outRes);
        }
      }
      return outRes;
    }

    async function trackRewardComplete(extra) {
      var ex = extra || {};
      var evType = ex.event_type || (session.decision && normalizeClientPresentation(session.decision.presentation) === 'rewarded' ? 'vast_complete' : 'reward_complete');
      var progUrl = (session.decision && session.decision.trackers && session.decision.trackers.progress) || '';
      var progProof = progUrl ? parseProofFromUrl(progUrl) : null;
      var proof = (progProof && progProof.sig) ? progProof : (session.impProof || {});
      var body = Object.assign({
        event_type: evType,
        request_id: ex.request_id || session.requestId || proof.rid || '',
        exp: ex.exp || proof.exp || '',
        sig: ex.sig || proof.sig || '',
        watch_pct: typeof ex.watch_pct === 'number' ? ex.watch_pct : 100,
        completion_pct_bps: typeof ex.completion_pct_bps === 'number' ? ex.completion_pct_bps : 10000,
      }, ex);
      var res = await trackBatch([body]);
      if (res && res.ok && res.data && Array.isArray(res.data.results) && res.data.results[0]) {
        return Object.assign({}, res, res.data.results[0]);
      }
      return res;
    }

    return {
      version: SDK_VERSION,
      fetchConfig: fetchConfig,
      requestAd: requestAd,
      requestSpc: requestSpc,
      subscribePush: subscribePush,
      unsubscribePush: unsubscribePush,
      trackBatch: trackBatch,
      trackImpression: trackImpression,
      trackViewability: trackViewability,
      trackClick: trackClick,
      trackRewardComplete: trackRewardComplete,
      trackDomSample: trackDomSample,
      releaseOnNoRender: releaseOnNoRender,
      reportAdFeedback: reportAdFeedback,
      submitCmpReceipt: submitCmpReceipt,
      unsubscribeCmp: unsubscribeCmp,
      observeContinuousViewability: observeContinuousViewability,
      renderAd: function (el, decision, opts) {
        return renderAd(el, decision || session.decision, config.endpoint, Object.assign({ session: session, config: config }, opts || {}));
      },
      observeAdRender: observeAdRender,
      getDomSampleRateBps: function () { return domSampleRateBps; },
      setDomSampleRateBps: function (bps) {
        if (typeof bps === 'number' && !isNaN(bps)) domSampleRateBps = Math.max(0, Math.min(10000, Math.floor(bps)));
      },
      getEventsBatchUrl: getEventsBatchUrl,
      getSdkConfig: function () {
        return resolvedSdkConfig;
      },
      emitDebug: emitDebug,
      getSession: function () {
        return session;
      },
    };
  }

  function waitForLazyLoadMargin(slot, marginPx) {
    if (!slot || !(marginPx > 0) || typeof IntersectionObserver === 'undefined') {
      return Promise.resolve();
    }
    return new Promise(function (resolve) {
      var settled = false;
      var obs = null;
      function done() {
        if (settled) return;
        settled = true;
        if (obs && typeof obs.disconnect === 'function') obs.disconnect();
        if (typeof slot.removeAttribute === 'function') slot.removeAttribute('data-adsos-lazy-pending');
        resolve();
      }
      if (typeof slot.setAttribute === 'function') slot.setAttribute('data-adsos-lazy-pending', '1');
      try {
        obs = new IntersectionObserver(function (entries) {
          for (var i = 0; i < entries.length; i++) {
            if (entries[i] && (entries[i].isIntersecting || entries[i].intersectionRatio > 0)) {
              done();
              return;
            }
          }
        }, { rootMargin: marginPx + 'px' });
        obs.observe(slot);
      } catch (_) {
        done();
      }
    });
  }

  function observeViewport1px(targetEl, onVisible) {
    if (!targetEl || typeof IntersectionObserver === 'undefined') {
      onVisible();
      return { disconnect: function () {} };
    }
    var fired = false;
    var obs = null;
    function pageVis() {
      return typeof document === 'undefined' ? true : document.visibilityState === 'visible';
    }
    function triggerIfEligible(entry) {
      if (fired || !pageVis()) return;
      var rect = entry && entry.intersectionRect;
      var has1px = Boolean(
        entry && (
          entry.isIntersecting ||
          entry.intersectionRatio > 0 ||
          (rect && rect.width >= 1 && rect.height >= 1)
        )
      );
      if (!has1px) return;
      fired = true;
      if (obs && typeof obs.disconnect === 'function') obs.disconnect();
      if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
        document.removeEventListener('visibilitychange', onVisChange);
      }
      onVisible();
    }
    var lastEntry = null;
    function onVisChange() {
      if (lastEntry) triggerIfEligible(lastEntry);
    }
    try {
      obs = new IntersectionObserver(function (entries) {
        for (var i = 0; i < entries.length; i++) {
          lastEntry = entries[i];
          triggerIfEligible(entries[i]);
        }
      }, { threshold: [0, 0.01] });
      obs.observe(targetEl);
      if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
        document.addEventListener('visibilitychange', onVisChange);
      }
    } catch (_) {
      fired = true;
      onVisible();
    }
    return {
      disconnect: function () {
        fired = true;
        if (obs && typeof obs.disconnect === 'function') obs.disconnect();
        if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
          document.removeEventListener('visibilitychange', onVisChange);
        }
      },
    };
  }

  function scheduleAutoRefresh(slot, refreshSec, getStateFn, triggerRefreshFn, opts) {
    if (!slot || !(refreshSec >= 30) || typeof setTimeout !== 'function') return null;
    var sec = Math.min(300, Math.max(30, Math.floor(refreshSec)));
    var o = opts || {};
    var thresholdBps = typeof o.thresholdBps === 'number' && o.thresholdBps > 0 ? o.thresholdBps : 5000;
    var slotGen = typeof o.slotGen === 'number' ? o.slotGen : (slot && typeof slot.__adsosGen__ === 'number' ? slot.__adsosGen__ : null);
    var cancelled = false;
    var timer = null;
    var pausedOffscreen = false;
    var visListener = null;

    function clearTimer() {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
    }

    function clearListeners() {
      clearTimer();
      if (visListener && typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
        document.removeEventListener('visibilitychange', visListener);
        visListener = null;
      }
    }

    function isEligibleNow() {
      if (cancelled) return { ok: false, terminal: true };
      if (slotGen !== null && slot && typeof slot.__adsosGen__ === 'number' && slot.__adsosGen__ !== slotGen) {
        return { ok: false, terminal: true };
      }
      var st = getStateFn ? getStateFn() : {};
      if (st.closed || !isSlotRenderableInDocument(slot, st.viewTarget || slot, Boolean(st.isFixedChrome)) || (st.zoneId && isZoneDismissedInSession(st.zoneId))) {
        return { ok: false, terminal: true };
      }
      var tabVis = typeof document === 'undefined' ? true : document.visibilityState === 'visible';
      // V04: Unknown visibility ratio (null/undefined) MUST NOT allow autoRefresh.
      var ratioKnown = typeof st.lastVisibleRatioBps === 'number' && !isNaN(st.lastVisibleRatioBps);
      var viewable = ratioKnown && st.lastVisibleRatioBps >= thresholdBps;
      return { ok: Boolean(tabVis && viewable), terminal: false };
    }

    function armTimer(delayMs) {
      clearTimer();
      if (cancelled) return;
      timer = setTimeout(attemptRefresh, Math.max(0, delayMs));
      slot.__adsosRefreshTimer__ = timer;
    }

    function attemptRefresh() {
      timer = null;
      slot.__adsosRefreshTimer__ = null;
      var check = isEligibleNow();
      if (check.terminal) {
        clearListeners();
        slot.__adsosRefreshHandle__ = null;
        return;
      }
      if (!check.ok) {
        // Pause while off-screen or backgrounded; resume cleanly on scroll-back or tab focus.
        pausedOffscreen = true;
        return;
      }
      pausedOffscreen = false;
      clearListeners();
      triggerRefreshFn();
    }

    function pauseRefreshTimer() {
      clearTimer();
      pausedOffscreen = true;
    }

    function resumeRefreshTimerIfEligible() {
      if (cancelled || !pausedOffscreen) return;
      var check = isEligibleNow();
      if (check.terminal) {
        clearListeners();
        slot.__adsosRefreshHandle__ = null;
        return;
      }
      if (check.ok) {
        pausedOffscreen = false;
        // Require a full continuous active-viewable interval (sec * 1000) after returning to viewport/tab focus
        // rather than a premature 500ms burst after sitting offscreen or backgrounded.
        armTimer(sec * 1000);
      }
    }

    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      visListener = function () {
        if (cancelled) return;
        if (document.visibilityState !== 'visible') {
          pauseRefreshTimer();
          return;
        }
        resumeRefreshTimerIfEligible();
      };
      document.addEventListener('visibilitychange', visListener);
    }

    var initCheck = isEligibleNow();
    if (initCheck.ok) {
      armTimer(sec * 1000);
    } else if (!initCheck.terminal) {
      pausedOffscreen = true;
    }
    return {
      notifyVisibilityChange: function (ratioBps) {
        if (cancelled) return;
        if (typeof ratioBps !== 'number' || isNaN(ratioBps) || ratioBps < thresholdBps) {
          pauseRefreshTimer();
          return;
        }
        resumeRefreshTimerIfEligible();
      },
      cancel: function () {
        cancelled = true;
        clearListeners();
        slot.__adsosRefreshTimer__ = null;
      },
    };
  }

  function isRetryableHttpResult(res) {
    if (!res) return true;
    var st = typeof res.status === 'number' ? res.status : 0;
    if (st === 0 || st === 408 || st === 429 || st >= 500) return true;
    return false;
  }

  function markSlotMountState(slot, res, filled) {
    if (!slot || typeof slot.setAttribute !== 'function') return;
    if (isRetryableHttpResult(res) || (res && res.status === 404)) {
      if (typeof slot.removeAttribute === 'function') slot.removeAttribute('data-adsos-mounted');
      slot.setAttribute('data-adsos-mount-state', 'retryable_error');
      return;
    }
    slot.setAttribute('data-adsos-mounted', '1');
    slot.setAttribute('data-adsos-mount-state', filled ? 'filled' : (res && res.ok ? 'no_fill' : 'terminal_error'));
  }

  function readAttrFirst(el, names) {
    if (!el || typeof el.getAttribute !== 'function') return '';
    for (var i = 0; i < names.length; i++) {
      var v = el.getAttribute(names[i]);
      if (v !== null && v !== undefined && String(v).trim() !== '') {
        return String(v).trim();
      }
    }
    return '';
  }

  var AdsOS = {
    version: SDK_VERSION,
    apiVersion: API_VERSION,
    styleSchemaVersion: STYLE_SCHEMA_VERSION,
    getMountedSlotCount: getMountedSlotCount,
    getActiveFixedEdgeOverlayCount: getActiveFixedEdgeOverlayCount,
    isFixedEdgeOverlayFormat: isFixedEdgeOverlayFormat,
    recomputeFixedEdgeOverlayOffsets: recomputeFixedEdgeOverlayOffsets,
    collapseEmptySlot: collapseEmptySlot,
    resetPageState: resetPageState,
    isHiddenAfterClick: isHiddenAfterClick,
    recordHideAfterClick: recordHideAfterClick,
    clearHideAfterClick: clearHideAfterClick,
    isZoneDismissedInSession: isZoneDismissedInSession,
    recordZoneDismissCooldown: recordZoneDismissCooldown,
    clearDismissCooldowns: clearDismissCooldowns,
    sanitizePublicDecisionPayload: sanitizePublicDecisionPayload,
    flushClickOutbox: flushClickOutbox,
    init: function (config) {
      var slot = null;
      if (config && config.slot && typeof config.slot === 'object') {
        slot = config.slot;
      } else if (config && typeof config.slot === 'string' && typeof document !== 'undefined' && typeof document.querySelector === 'function') {
        slot = document.querySelector(config.slot);
      } else {
        slot = resolveSlotElement(config && (config.slotId || config.slot_id), config && config.zoneId, []);
      }
      if (!slot) return Promise.resolve({ ok: false, error: 'slot_not_found' });
      var gen = nextSlotGeneration(slot);
      if (!(config && config.__isRefresh === true)) {
        var wasAdsosClosed = typeof slot.getAttribute === 'function' && (
          slot.getAttribute('data-adsos-closed') === '1' ||
          slot.getAttribute('data-adsos-muted') === '1' ||
          slot.getAttribute('data-adsos-collapsed') === '1' ||
          slot.getAttribute('data-adsos-hidden-after-click') === '1'
        );
        if (wasAdsosClosed) {
          resetSlotCycleAttributes(slot);
          if (typeof slot.removeAttribute === 'function') {
            slot.removeAttribute('data-adsos-closed');
            slot.removeAttribute('data-adsos-muted');
            slot.removeAttribute('data-adsos-collapsed');
            slot.removeAttribute('data-adsos-hidden-after-click');
          }
          if (slot.style && slot.style.display === 'none') {
            slot.style.display = '';
          }
        }
        if (typeof slot.setAttribute === 'function') {
          slot.setAttribute('data-adsos-mount-state', 'loading');
        }
      }
      var effectiveConfig = config;
      if (config && !config.eventsOrigin && !config.events_origin && typeof slot.getAttribute === 'function') {
        var attrEventsOrigin = readAttrFirst(slot, ['data-adsos-events-origin', 'data-events-origin']);
        if (attrEventsOrigin) {
          effectiveConfig = Object.assign({}, config, { eventsOrigin: attrEventsOrigin });
        }
      }
      if (config && !config.probeScriptUrl && !config.probe_script && typeof slot.getAttribute === 'function') {
        var attrProbe = readAttrFirst(slot, ['data-adsos-probe', 'data-adsos-probe-script', 'data-probe-script']);
        if (attrProbe) {
          effectiveConfig = Object.assign({}, effectiveConfig, { probeScriptUrl: attrProbe });
        }
      }
      if (slot.__adsosRefreshHandle__ && typeof slot.__adsosRefreshHandle__.cancel === 'function') {
        slot.__adsosRefreshHandle__.cancel();
        slot.__adsosRefreshHandle__ = null;
      }
      // UX-2: Never resurrect a visitor-muted/dismissed slot via autoRefresh.
      if (effectiveConfig && effectiveConfig.__isRefresh === true) {
        var refZone = effectiveConfig.zoneId || '';
        if (isElementHiddenOrClosed(slot) || (refZone && isZoneDismissedInSession(refZone))) {
          return Promise.resolve({ ok: true, skipped: 'dismissed_by_user' });
        }
      }
      var attrLazy = typeof slot.getAttribute === 'function' ? parseInt(slot.getAttribute('data-adsos-lazy-margin') || '0', 10) || 0 : 0;
      var cfgLazy = Number(
        (effectiveConfig && (effectiveConfig.lazyLoadMarginPx || effectiveConfig.lazy_load_margin_px)) ||
        (effectiveConfig && effectiveConfig.sdkConfig && effectiveConfig.sdkConfig.zoneControls && effectiveConfig.sdkConfig.zoneControls.lazyLoadMarginPx) ||
        attrLazy || 0
      ) || 0;
      if (cfgLazy > 0 && !(effectiveConfig && effectiveConfig.__lazyResolved)) {
        return waitForLazyLoadMargin(slot, cfgLazy).then(function () {
          if (slot.__adsosGen__ !== gen) return { ok: true, skipped: 'stale_generation' };
          return AdsOS.init(Object.assign({}, effectiveConfig, { __lazyResolved: true }));
        });
      }
      var attrMaxAds = typeof slot.getAttribute === 'function' ? parseInt(slot.getAttribute('data-adsos-max-ads-per-page') || '0', 10) || 0 : 0;
      var cfgMaxAds = Number(
        (effectiveConfig && (effectiveConfig.maxAdsPerPage || effectiveConfig.max_ads_per_page)) ||
        (effectiveConfig && effectiveConfig.sdkConfig && effectiveConfig.sdkConfig.zoneControls && effectiveConfig.sdkConfig.zoneControls.maxAdsPerPage) ||
        attrMaxAds || 0
      ) || 0;
      var sdk = createPublisherSdk(effectiveConfig);
      var fluidReqParams = resolveFluidSlotParams(slot, effectiveConfig);
      return sdk.requestAd(fluidReqParams).then(function (res) {
        if (slot.__adsosGen__ !== gen) {
          if (res && res.ok && res.data && res.data.decision) {
            void sdk.releaseOnNoRender('stale_generation');
          }
          return Object.assign({}, res, { skipped: 'stale_generation' });
        }
        var topGam = Boolean(res && res.ok && res.data && (res.data.passback_type === 'gam_passback' || res.data.passbackType === 'gam_passback' || res.data.gam_passback || res.data.gamPassback));
        var topPassback = Boolean(res && res.ok && res.data && (res.data.passback === true || res.data.passback_html || topGam));
        var d = res && res.data && res.data.decision ? res.data.decision : null;
        var decGam = Boolean(d && (d.passbackType === 'gam_passback' || d.passback_type === 'gam_passback' || d.gamPassback || d.gam_passback));
        var decPassback = Boolean(d && (d.passback === true || d.passbackHtml || d.passback_html || decGam));
        if (res && res.ok && (topPassback || decPassback) && !(d && d.html)) {
          markSlotMountState(slot, res, false);
          if (typeof slot.setAttribute === 'function') slot.setAttribute('data-adsos-mount-state', 'passback');
          var pbHtml = (res.data && (res.data.passback_html || res.data.passbackHtml)) || (d && (d.passbackHtml || d.passback_html)) || '';
          var gamPayload = (res.data && (res.data.gam_passback || res.data.gamPassback)) || (d && (d.gamPassback || d.gam_passback)) || null;
          var pbDecision = Object.assign({}, d || {}, {
            passback: true,
            passbackHtml: pbHtml,
            passbackType: (topGam || decGam) ? 'gam_passback' : (d && (d.passbackType || d.passback_type) || 'html'),
            gamPassback: gamPayload,
          });
          if (pbDecision.passbackType !== 'gam_passback' && !String(pbHtml || '').trim()) {
            collapseEmptySlot(slot, '');
          } else {
            sdk.renderAd(slot, pbDecision, config.renderOptions || {});
            slot.setAttribute('data-filled', '0');
          }
          slot.setAttribute('data-passback', '1');
          return res;
        }
        if (!res || !res.ok || !d) {
          markSlotMountState(slot, res, false);
          collapseEmptySlot(slot, '');
          unregisterMountedSlot(slot);
          return res;
        }
        markSlotMountState(slot, res, true);
        var dZc = normalizeZoneControls(d.zoneControls || d.zone_controls);
        // UX-2: Respect polite session dismiss cooldown on floating/sticky/push/overlay formats unless explicitly overridden.
        var cooldownZid = effectiveConfig.zoneId || d.servedZoneId || d.requestedZoneId || '';
        var presKeyInit = normalizeClientPresentation(d.presentation || effectiveConfig.presentation || '');
        var isOverlayInit = isFullscreenModalPresentation(presKeyInit);
        var isFixedChromeInit = Boolean(isOverlayInit || isFixedEdgeOverlayFormat(presKeyInit));
        var isFloatingCooldownFmt = Boolean(isOverlayInit || isFixedEdgeOverlayFormat(presKeyInit));
        // Advertiser hideAfterClickSec suppression on re-fetch (check before renderability so re-init returns hidden_after_click)
        if (d.campaignId && isHiddenAfterClick(effectiveConfig.zoneId || d.servedZoneId || '', d.campaignId)) {
          collapseEmptySlot(slot, 'hidden_after_click');
          slot.setAttribute('data-adsos-hidden-after-click', '1');
          unregisterMountedSlot(slot);
          void sdk.releaseOnNoRender('hidden_after_click');
          return Object.assign({}, res, { skipped: 'hidden_after_click' });
        }
        // V01: Check connection + full ancestor visibility BEFORE rendering!
        if (!isSlotRenderableInDocument(slot, slot, isFixedChromeInit, true)) {
          collapseEmptySlot(slot, 'container_hidden_or_detached');
          unregisterMountedSlot(slot);
          void sdk.releaseOnNoRender('container_hidden_or_detached');
          return Object.assign({}, res, { skipped: 'container_hidden_or_detached' });
        }
        if (cooldownZid && isFloatingCooldownFmt && effectiveConfig.ignoreDismissCooldown !== true && isZoneDismissedInSession(cooldownZid)) {
          collapseEmptySlot(slot, 'dismiss_cooldown');
          unregisterMountedSlot(slot);
          void sdk.releaseOnNoRender('dismiss_cooldown');
          return Object.assign({}, res, { skipped: 'dismiss_cooldown' });
        }
        // §2.5: Page-wide fullscreen modal mutex & host input/modal suppression.
        if (isOverlayInit) {
          if (activeFullscreenModalSlot && activeFullscreenModalSlot !== slot && activeFullscreenModalSlot.isConnected !== false && !isElementHiddenOrClosed(activeFullscreenModalSlot)) {
            collapseEmptySlot(slot, 'fullscreen_modal_mutex');
            unregisterMountedSlot(slot);
            void sdk.releaseOnNoRender('fullscreen_modal_mutex');
            return Object.assign({}, res, { skipped: 'fullscreen_modal_mutex' });
          }
          if (effectiveConfig.allowOverHostInput !== true && isHostInteractiveFocusOrModalActive()) {
            collapseEmptySlot(slot, 'host_interactive_context');
            unregisterMountedSlot(slot);
            void sdk.releaseOnNoRender('host_interactive_context');
            return Object.assign({}, res, { skipped: 'host_interactive_context' });
          }
        }
        // V2 + U4: Viewport Fixed-Edge Overlay Courtesy Cap (mobile <= 1, desktop <= 2).
        var maxFixedCap = Number(effectiveConfig.maxFixedOverlays || dZc.maxFixedOverlays || 0) || 0;
        var overlayCapReason = isFixedEdgeOverlayFormat(presKeyInit) ? shouldCapFixedEdgeOverlay(slot, presKeyInit, maxFixedCap) : '';
        if (overlayCapReason) {
          collapseEmptySlot(slot, overlayCapReason);
          unregisterMountedSlot(slot);
          void sdk.releaseOnNoRender(overlayCapReason);
          return Object.assign({}, res, { skipped: overlayCapReason });
        }
        // Publisher maxAdsPerPage cap enforcement: release excess reservation cleanly
        var effMaxAds = dZc.maxAdsPerPage || cfgMaxAds || 0;
        if (effMaxAds > 0 && !isSlotMounted(slot) && getMountedSlotCount() >= effMaxAds) {
          collapseEmptySlot(slot, 'max_ads_per_page');
          void sdk.releaseOnNoRender('max_ads_per_page');
          return Object.assign({}, res, { skipped: 'max_ads_per_page' });
        }
        registerMountedSlot(slot);
        var collisionYieldedReason = '';
        var mobileOverlayExcludedReason = '';
        var closedByUser = false;
        var renderObserver = null;
        var viewObserver = null;
        var impGateObserver = null;
        var refreshHandle = null;
        var userOnClose = effectiveConfig.renderOptions && typeof effectiveConfig.renderOptions.onClose === 'function'
          ? effectiveConfig.renderOptions.onClose
          : null;
        var cancelSlotLifecycle = function () {
          closedByUser = true;
          unregisterMountedSlot(slot);
          unregisterFixedEdgeOverlay(slot);
          if (isOverlayInit) releaseFullscreenModalMutex(slot);
          if (renderObserver && typeof renderObserver.cancel === 'function') renderObserver.cancel();
          if (viewObserver && typeof viewObserver.disconnect === 'function') viewObserver.disconnect();
          if (impGateObserver && typeof impGateObserver.disconnect === 'function') impGateObserver.disconnect();
          if (refreshHandle && typeof refreshHandle.cancel === 'function') refreshHandle.cancel();
          refreshHandle = null;
          slot.__adsosRefreshHandle__ = null;
          slot.__adsosRefreshTimer__ = null;
        };
        slot.__adsosCancelLifecycle__ = cancelSlotLifecycle;
        var handleOverlayCollisionYield = function (reason) {
          var yReason = reason || 'inline_ad_collision_yield';
          collisionYieldedReason = yReason;
          cancelSlotLifecycle();
          collapseEmptySlot(slot, yReason);
          void sdk.releaseOnNoRender(yReason);
        };
        if (isFixedEdgeOverlayFormat(presKeyInit)) {
          registerFixedEdgeOverlay(slot, null, presKeyInit, d.height || 0, {
            width: d.width || 0,
            onCollisionYield: handleOverlayCollisionYield,
            avoidInlineCollision: effectiveConfig.avoidInlineCollision !== false,
          });
        }
        var renderOpts = Object.assign({
          brandId: config.brandId || config.brand_id || '',
          siteId: config.siteId || '',
          zoneId: config.zoneId || '',
          publisherId: config.publisherId || '',
          fetchImpl: config.fetchImpl,
          enableFeedback: true,
          allowPageSkin: effectiveConfig.allowPageSkin === true,
          dismissCooldownSec: effectiveConfig.dismissCooldownSec,
          session: sdk.getSession(),
          config: effectiveConfig,
          container: slot,
          decision: d,
          slotGen: gen,
          verifyRewardCompletion: function (info) {
            return sdk.trackRewardComplete({
              event_type: info && info.eventType,
              watch_pct: info && info.watchPct,
            });
          },
        }, effectiveConfig.renderOptions || {}, {
          deferVerification: true,
          deferComplianceUntilRendered: true,
          onMobileOverlayExcluded: function (reason) {
            mobileOverlayExcludedReason = reason || 'mobile_overlay_tall_image_excluded';
            cancelSlotLifecycle();
            void sdk.releaseOnNoRender(mobileOverlayExcludedReason);
          },
          onCollisionYield: handleOverlayCollisionYield,
          onMuteOrDismiss: function () {
            cancelSlotLifecycle();
          },
          onClose: function () {
            cancelSlotLifecycle();
            if (userOnClose) userOnClose();
          },
        });
        if (collisionYieldedReason) {
          return Object.assign({}, res, { skipped: collisionYieldedReason });
        }
        var onFilledCb = typeof effectiveConfig.onFilled === 'function'
          ? effectiveConfig.onFilled
          : (effectiveConfig.renderOptions && typeof effectiveConfig.renderOptions.onFilled === 'function' ? effectiveConfig.renderOptions.onFilled : null);
        if (onFilledCb) {
          try { onFilledCb(sanitizePublicDecisionPayload(d), { slot: slot, zoneId: effectiveConfig.zoneId || '' }); } catch (_) {}
        }
        if (presKeyInit === 'rewarded' || presKeyInit === 'rewarded_card') {
          if (typeof slot.setAttribute === 'function') slot.setAttribute('data-adsos-media-ready', '0');
        }
        var node = sdk.renderAd(slot, d, renderOpts);
        if (mobileOverlayExcludedReason) {
          return Object.assign({}, res, { skipped: mobileOverlayExcludedReason });
        }
        if (collisionYieldedReason) {
          return Object.assign({}, res, { skipped: collisionYieldedReason });
        }
        var viewTarget = slot.__adsosViewTarget__ || slot;
        var initSess = sdk.getSession();
        if (initSess) {
          initSess.slotEl = viewTarget;
          initSess.containerEl = slot;
        }
        slot.setAttribute('data-campaign-id', d.campaignId || '');
        var require1px = Boolean(
          dZc.appNativeRequireViewport1px === true ||
          (effectiveConfig.sdkConfig && effectiveConfig.sdkConfig.app_native_require_viewport_1px_before_imp === true &&
            (String(d.kind || '').toLowerCase() === 'native_assets' || /^native/i.test(String(d.presentation || ''))))
        );
        var attachRenderLifecycle = function (targetNode, activeDecision, fallbackAttempted) {
          renderObserver = observeAdRender(targetNode, {
            onStyleFallback: function (fbReason) {
              if (fallbackAttempted || closedByUser || slot.isConnected === false || slot.__adsosGen__ !== gen) return;
              var strippedDec = Object.assign({}, activeDecision, { style: null });
              var fbNode = sdk.renderAd(slot, strippedDec, renderOpts);
              if (typeof slot.setAttribute === 'function') {
                slot.setAttribute('data-adsos-style-fallback', fbReason || 'l3_ready_timeout');
              }
              viewTarget = slot.__adsosViewTarget__ || slot;
              attachRenderLifecycle(fbNode, strippedDec, true);
            },
            onLoaded: function (renderMeta) {
              if (slot.__adsosGen__ !== gen) return;
              // V01 + STY-04: verify connection, ancestor chain & layout box before emitting impression.
              if (closedByUser || !isSlotRenderableInDocument(slot, viewTarget, isFixedChromeInit)) {
                collapseEmptySlot(slot, '');
                unregisterMountedSlot(slot);
                if (isOverlayInit) releaseFullscreenModalMutex(slot);
                void sdk.releaseOnNoRender('container_hidden_or_closed');
                return;
              }
              if (isFixedEdgeOverlayFormat(presKeyInit)) {
                recomputeFixedEdgeOverlayOffsets();
                if (closedByUser || collisionYieldedReason || slot.__adsosGen__ !== gen) return;
              }
              var rMode = (renderMeta && renderMeta.renderMode) || 'media';
              if (typeof slot.setAttribute === 'function') {
                slot.setAttribute('data-adsos-render-mode', rMode);
                slot.setAttribute('data-adsos-media-ready', rMode === 'poster_only' && presKeyInit === 'rewarded' ? '0' : '1');
              }
              slot.setAttribute('data-filled', '1');
              slot.setAttribute('data-rendered', '1');
              if (typeof slot.__adsosRevealCompliance__ === 'function') {
                slot.__adsosRevealCompliance__();
              }
              if (rMode === 'poster_only' && presKeyInit === 'rewarded') {
                // Rewarded video falling back to static poster_only MUST NOT emit a billable rewarded impression.
                void sdk.releaseOnNoRender('rewarded_poster_only_no_video');
                return;
              }
              if (require1px && typeof IntersectionObserver !== 'undefined') {
                slot.setAttribute('data-adsos-imp-gated', 'viewport_1px');
                impGateObserver = observeViewport1px(viewTarget, function () {
                  if (closedByUser || slot.__adsosGen__ !== gen || !isSlotRenderableInDocument(slot, viewTarget, isFixedChromeInit)) return;
                  slot.setAttribute('data-adsos-imp-gated', 'satisfied');
                  var impPayload1px = { rendered: true, viewport_1px_satisfied: true };
                  if (rMode === 'poster_only') impPayload1px.render_mode = 'poster_only';
                  void sdk.trackImpression(impPayload1px);
                });
              } else {
                var impPayload = { rendered: true };
                if (rMode === 'poster_only') impPayload.render_mode = 'poster_only';
                void sdk.trackImpression(impPayload);
              }
              void sdk.trackDomSample(viewTarget);
              attachParentVerification(viewTarget, activeDecision, config.endpoint);
              var area = (activeDecision.width || 300) * (activeDecision.height || 250);
              var isVideo = activeDecision.kind === 'video' && rMode !== 'poster_only';
              var activeSess = sdk.getSession();
              var viewThreshold = area >= 242500 ? 0.3 : 0.5;
              viewObserver = observeContinuousViewability(viewTarget, {
                onRatioChange: function (ratioBps) {
                  if (slot.__adsosGen__ !== gen) return;
                  if (activeSess) activeSess.lastVisibleRatioBps = ratioBps;
                  if (refreshHandle && typeof refreshHandle.notifyVisibilityChange === 'function') {
                    refreshHandle.notifyVisibilityChange(ratioBps);
                  }
                },
                onFirstViewable: function (ratioBps) {
                  if (closedByUser || slot.__adsosGen__ !== gen || !isSlotRenderableInDocument(slot, viewTarget, isFixedChromeInit)) return;
                  if (activeSess) {
                    activeSess.lastVisibleRatioBps = ratioBps;
                    if (!activeSess.firstViewableClientMs) activeSess.firstViewableClientMs = Date.now();
                  }
                  return sdk.trackViewability(ratioBps, 0);
                },
                onViewable: function (ratioBps, elapsedMs) {
                  if (closedByUser || slot.__adsosGen__ !== gen || !isSlotRenderableInDocument(slot, viewTarget, isFixedChromeInit)) return;
                  if (activeSess) activeSess.lastVisibleRatioBps = ratioBps;
                  return sdk.trackViewability(ratioBps, elapsedMs);
                },
              }, {
                threshold: viewThreshold,
                minVisibleMs: isVideo ? 2000 : 1000,
              });
              var effRefreshSec = dZc.autoRefreshSec || Number(effectiveConfig.autoRefreshSec || effectiveConfig.auto_refresh_sec || 0) || 0;
              if (effRefreshSec >= 30) {
                refreshHandle = scheduleAutoRefresh(
                  slot,
                  effRefreshSec,
                  function () {
                    return {
                      closed: closedByUser,
                      zoneId: effectiveConfig.zoneId || activeDecision.servedZoneId || '',
                      lastVisibleRatioBps: activeSess ? activeSess.lastVisibleRatioBps : null,
                      viewTarget: viewTarget,
                      isFixedChrome: isFixedChromeInit,
                    };
                  },
                  function () {
                    if (viewObserver && typeof viewObserver.disconnect === 'function') viewObserver.disconnect();
                    if (impGateObserver && typeof impGateObserver.disconnect === 'function') impGateObserver.disconnect();
                    void AdsOS.init(Object.assign({}, effectiveConfig, { __isRefresh: true, __lazyResolved: true }));
                  },
                  { thresholdBps: Math.round(viewThreshold * 10000), slotGen: gen }
                );
                slot.__adsosRefreshHandle__ = refreshHandle;
              }
            },
            onError: function (reason) {
              if (slot.__adsosGen__ !== gen) return;
              if (!fallbackAttempted && (reason === 'l3_ready_timeout' || reason === 'l3_ready_failed' || reason === 'l3_load_error')) {
                return;
              }
              collapseEmptySlot(slot, '');
              unregisterMountedSlot(slot);
              if (isOverlayInit) releaseFullscreenModalMutex(slot);
              void sdk.releaseOnNoRender(reason);
            },
          }, config);
        };
        attachRenderLifecycle(node, d, false);
        return res;
      });
    },
    spc: function (config) {
      var cfg = config || {};
      var slotDefs = Array.isArray(cfg.slots) ? cfg.slots : [];
      var firstZone = cfg.zoneId || (slotDefs[0] && (slotDefs[0].zoneId || slotDefs[0].zone_id)) || 'spc';
      if (!cfg.siteId) return Promise.resolve({ ok: false, error: 'siteId_required' });
      var claimedSlots = [];
      var resolvedDefs = slotDefs.map(function (s, idx) {
        var sid = String((s && (s.slotId || s.slot_id)) || ('slot_' + idx));
        var zid = String((s && (s.zoneId || s.zone_id)) || firstZone);
        var el = null;
        if (s && s.slot && typeof s.slot === 'object') {
          el = s.slot;
          claimedSlots.push(el);
        } else if (s && typeof s.slot === 'string' && typeof document !== 'undefined' && typeof document.querySelector === 'function') {
          el = document.querySelector(s.slot);
          if (el) claimedSlots.push(el);
        } else {
          el = resolveSlotElement(sid, zid, claimedSlots);
        }
        var attrLazy = el && typeof el.getAttribute === 'function' ? parseInt(el.getAttribute('data-adsos-lazy-margin') || '0', 10) || 0 : 0;
        var lazyPx = Number((s && (s.lazyLoadMarginPx || s.lazy_load_margin_px)) || cfg.lazyLoadMarginPx || cfg.lazy_load_margin_px || attrLazy || 0) || 0;
        return { raw: s || {}, sid: sid, zid: zid, el: el, lazyPx: lazyPx };
      });

      var eagerDefs = [];
      var lazyDefs = [];
      for (var ri = 0; ri < resolvedDefs.length; ri++) {
        if (resolvedDefs[ri].lazyPx > 0 && resolvedDefs[ri].el && !(cfg.__lazyResolved === true)) {
          lazyDefs.push(resolvedDefs[ri]);
        } else {
          eagerDefs.push(resolvedDefs[ri]);
        }
      }

      var executeSpcBatch = function (batchDefs) {
        if (!batchDefs || batchDefs.length === 0) {
          return Promise.resolve({ ok: true, status: 200, data: { ok: true, results: [] } });
        }
        var sdk = createPublisherSdk(Object.assign({}, cfg, { zoneId: (batchDefs[0] && batchDefs[0].zid) || firstZone }));
        var slotMap = {};
        var slotZoneMap = {};
        var slotGenMap = {};
        var apiSlots = batchDefs.map(function (rd) {
          var s = rd.raw;
          var sid = rd.sid;
          var zid = rd.zid;
          slotZoneMap[sid] = zid;
          if (rd.el) {
            slotMap[sid] = rd.el;
            slotGenMap[sid] = nextSlotGeneration(rd.el);
            if (typeof rd.el.setAttribute === 'function') {
              rd.el.setAttribute('data-adsos-mount-state', 'loading');
            }
          }
          var slotEl = rd.el || null;
          var slotFluid = resolveFluidSlotParams(slotEl, s);
          var entry = {
            slotId: sid,
            zoneId: zid,
            format: s.format || '',
            presentation: normalizeClientPresentation(s.presentation || ''),
          };
          var cg = String(s.companionGroup || s.companion_group || (slotEl && typeof slotEl.getAttribute === 'function' && (slotEl.getAttribute('data-adsos-companion-group') || slotEl.getAttribute('data-companion-group'))) || '').trim();
          if (cg) entry.companionGroup = cg;
          if (typeof s.width === 'number' && s.width > 0) entry.width = Math.floor(s.width);
          else if (slotFluid.width > 0) entry.width = slotFluid.width;
          if (typeof s.height === 'number' && s.height > 0) entry.height = Math.floor(s.height);
          else if (slotFluid.height > 0) entry.height = slotFluid.height;
          if (slotFluid.allowedSizes && slotFluid.allowedSizes.length > 0) entry.allowedSizes = slotFluid.allowedSizes;
          if (slotFluid.containerWidth > 0) entry.containerWidth = slotFluid.containerWidth;
          return entry;
        });

        return sdk.requestSpc(apiSlots, cfg).then(function (res) {
          if (!res || !res.ok) {
            batchDefs.forEach(function (rd) {
              if (rd.el && slotGenMap[rd.sid] === rd.el.__adsosGen__) {
                markSlotMountState(rd.el, res, false);
              }
            });
            return res;
          }
          if (res && res.ok && res.data && Array.isArray(res.data.results)) {
            var matchedSids = {};
            res.data.results.forEach(function (item) {
              if (!item) return;
              var sid = item.slotId || item.slot_id;
              if (sid) matchedSids[sid] = true;
              var el = slotMap[sid];
              if (!el) return;
              var gen = slotGenMap[sid];
              if (el.__adsosGen__ !== gen) {
                if (item.decision && item.decision.trackers && item.decision.trackers.impression) {
                  var staleSdk = createPublisherSdk(Object.assign({}, cfg, { zoneId: slotZoneMap[sid] || firstZone }));
                  var staleSess = staleSdk.getSession();
                  if (staleSess) {
                    staleSess.requestId = item.decision.requestId || '';
                    staleSess.impProof = parseProofFromUrl(item.decision.trackers.impression || '');
                  }
                  void staleSdk.releaseOnNoRender('stale_generation');
                }
                return;
              }
              var itemGam = Boolean(item.passback_type === 'gam_passback' || item.passbackType === 'gam_passback' || item.gam_passback || item.gamPassback);
              if (!item.decision && (item.passback === true || item.passback_html || itemGam)) {
                markSlotMountState(el, res, false);
                if (typeof el.setAttribute === 'function') el.setAttribute('data-adsos-mount-state', 'passback');
                var pbSlotSdk = createPublisherSdk(Object.assign({}, cfg, { zoneId: slotZoneMap[sid] || firstZone }));
                var spcPbHtml = item.passback_html || item.passbackHtml || '';
                if (!itemGam && !String(spcPbHtml || '').trim()) {
                  collapseEmptySlot(el, '');
                } else {
                  pbSlotSdk.renderAd(el, {
                    passback: true,
                    passbackHtml: spcPbHtml,
                    passbackType: itemGam ? 'gam_passback' : 'html',
                    gamPassback: item.gam_passback || item.gamPassback || null,
                  }, cfg.renderOptions || {});
                  if (typeof el.setAttribute === 'function') {
                    el.setAttribute('data-filled', '0');
                  }
                }
                if (typeof el.setAttribute === 'function') {
                  el.setAttribute('data-passback', '1');
                }
                return;
              }
              if (!item.decision) {
                markSlotMountState(el, res, false);
                collapseEmptySlot(el, '');
                unregisterMountedSlot(el);
                return;
              }
              markSlotMountState(el, res, true);
              var d = item.decision;
              var trk = d.trackers || {};
              var slotZoneId = slotZoneMap[sid] || d.servedZoneId || d.requestedZoneId || firstZone;
              var slotSdk = createPublisherSdk(Object.assign({}, cfg, { zoneId: slotZoneId }));
              var slotSess = slotSdk.getSession();
              if (slotSess) {
                slotSess.decision = d;
                slotSess.requestId = d.requestId || '';
                slotSess.impProof = parseProofFromUrl(trk.impression || '');
                slotSess.viewProof = parseProofFromUrl(trk.viewability || '');
                slotSess.clickProof = parseProofFromUrl(trk.click || '');
                slotSess.viewAnchorSig = d.viewAnchorToken || d.view_anchor_token || '';
                slotSess.impressionSent = false;
                slotSess.viewabilitySent = false;
                slotSess.firstViewableSent = false;
                slotSess.slotEl = el;
                slotSess.containerEl = el;
              }
              var dZc = normalizeZoneControls(d.zoneControls || d.zone_controls);
              var spcPresKey = normalizeClientPresentation(d.presentation || '');
              var spcIsOverlay = isFullscreenModalPresentation(spcPresKey);
              var spcIsFixedChrome = Boolean(spcIsOverlay || isFixedEdgeOverlayFormat(spcPresKey));
              var spcIsFloating = spcIsFixedChrome;
              if (!isSlotRenderableInDocument(el, el, spcIsFixedChrome, true)) {
                collapseEmptySlot(el, 'container_hidden_or_detached');
                unregisterMountedSlot(el);
                void slotSdk.releaseOnNoRender('container_hidden_or_detached');
                return;
              }
              if (slotZoneId && spcIsFloating && cfg.ignoreDismissCooldown !== true && isZoneDismissedInSession(slotZoneId)) {
                collapseEmptySlot(el, 'dismiss_cooldown');
                unregisterMountedSlot(el);
                void slotSdk.releaseOnNoRender('dismiss_cooldown');
                return;
              }
              if (spcIsOverlay) {
                if (activeFullscreenModalSlot && activeFullscreenModalSlot !== el && activeFullscreenModalSlot.isConnected !== false && !isElementHiddenOrClosed(activeFullscreenModalSlot)) {
                  collapseEmptySlot(el, 'fullscreen_modal_mutex');
                  unregisterMountedSlot(el);
                  void slotSdk.releaseOnNoRender('fullscreen_modal_mutex');
                  return;
                }
                if (cfg.allowOverHostInput !== true && isHostInteractiveFocusOrModalActive()) {
                  collapseEmptySlot(el, 'host_interactive_context');
                  unregisterMountedSlot(el);
                  void slotSdk.releaseOnNoRender('host_interactive_context');
                  return;
                }
              }
              if (d.campaignId && isHiddenAfterClick(slotZoneId, d.campaignId)) {
                collapseEmptySlot(el, 'hidden_after_click');
                if (typeof el.setAttribute === 'function') {
                  el.setAttribute('data-adsos-hidden-after-click', '1');
                }
                unregisterMountedSlot(el);
                void slotSdk.releaseOnNoRender('hidden_after_click');
                return;
              }
              var spcMaxFixedCap = Number(cfg.maxFixedOverlays || dZc.maxFixedOverlays || 0) || 0;
              var spcOverlayCapReason = isFixedEdgeOverlayFormat(spcPresKey) ? shouldCapFixedEdgeOverlay(el, spcPresKey, spcMaxFixedCap) : '';
              if (spcOverlayCapReason) {
                collapseEmptySlot(el, spcOverlayCapReason);
                unregisterMountedSlot(el);
                void slotSdk.releaseOnNoRender(spcOverlayCapReason);
                return;
              }
              var attrMaxAds = typeof el.getAttribute === 'function' ? parseInt(el.getAttribute('data-adsos-max-ads-per-page') || '0', 10) || 0 : 0;
              var effMaxAds = dZc.maxAdsPerPage || Number(cfg.maxAdsPerPage || cfg.max_ads_per_page || attrMaxAds || 0) || 0;
              if (effMaxAds > 0 && !isSlotMounted(el) && getMountedSlotCount() >= effMaxAds) {
                collapseEmptySlot(el, 'max_ads_per_page');
                void slotSdk.releaseOnNoRender('max_ads_per_page');
                return;
              }
              registerMountedSlot(el);
              var spcCollisionYielded = false;
              var spcMobileExcluded = false;
              var closedByUser = false;
              var rObs = null;
              var vObs = null;
              var spcImpGate = null;
              var spcRefreshHandle = null;
              var cancelSpcLifecycle = function () {
                closedByUser = true;
                unregisterMountedSlot(el);
                unregisterFixedEdgeOverlay(el);
                if (spcIsOverlay) releaseFullscreenModalMutex(el);
                if (rObs && typeof rObs.cancel === 'function') rObs.cancel();
                if (vObs && typeof vObs.disconnect === 'function') vObs.disconnect();
                if (spcImpGate && typeof spcImpGate.disconnect === 'function') spcImpGate.disconnect();
                if (spcRefreshHandle && typeof spcRefreshHandle.cancel === 'function') spcRefreshHandle.cancel();
                spcRefreshHandle = null;
                el.__adsosRefreshHandle__ = null;
                el.__adsosRefreshTimer__ = null;
              };
              el.__adsosCancelLifecycle__ = cancelSpcLifecycle;
              var handleSpcCollisionYield = function (reason) {
                var yReason = reason || 'inline_ad_collision_yield';
                spcCollisionYielded = true;
                cancelSpcLifecycle();
                collapseEmptySlot(el, yReason);
                void slotSdk.releaseOnNoRender(yReason);
              };
              if (isFixedEdgeOverlayFormat(spcPresKey)) {
                registerFixedEdgeOverlay(el, null, spcPresKey, d.height || 0, {
                  width: d.width || 0,
                  onCollisionYield: handleSpcCollisionYield,
                  avoidInlineCollision: cfg.avoidInlineCollision !== false,
                });
              }
              if (spcCollisionYielded) return;
              var spcOnFilled = typeof cfg.onFilled === 'function'
                ? cfg.onFilled
                : (cfg.renderOptions && typeof cfg.renderOptions.onFilled === 'function' ? cfg.renderOptions.onFilled : null);
              if (spcOnFilled) {
                try { spcOnFilled(sanitizePublicDecisionPayload(d), { slot: el, slotId: sid, zoneId: slotZoneId }); } catch (_) {}
              }
              var spcRenderOpts = Object.assign({
                brandId: cfg.brandId || cfg.brand_id || '',
                siteId: cfg.siteId || '',
                zoneId: slotZoneId,
                fetchImpl: cfg.fetchImpl,
                enableFeedback: true,
                allowPageSkin: cfg.allowPageSkin === true,
                dismissCooldownSec: cfg.dismissCooldownSec,
                session: slotSess,
                config: cfg,
                container: el,
                decision: d,
                slotGen: gen,
                verifyRewardCompletion: function (info) {
                  return slotSdk.trackRewardComplete({
                    event_type: info && info.eventType,
                    watch_pct: info && info.watchPct,
                  });
                },
              }, cfg.renderOptions || {}, {
                deferVerification: true,
                deferComplianceUntilRendered: true,
                onMobileOverlayExcluded: function (reason) {
                  spcMobileExcluded = true;
                  cancelSpcLifecycle();
                  void slotSdk.releaseOnNoRender(reason || 'mobile_overlay_tall_image_excluded');
                },
                onCollisionYield: handleSpcCollisionYield,
                onMuteOrDismiss: cancelSpcLifecycle,
                onClose: cancelSpcLifecycle,
              });
              var renderNode = slotSdk.renderAd(el, d, spcRenderOpts);
              if (spcMobileExcluded || spcCollisionYielded) return;
              var viewTarget = el.__adsosViewTarget__ || el;
              if (slotSess) slotSess.slotEl = viewTarget;
              if (typeof el.setAttribute === 'function') {
                el.setAttribute('data-campaign-id', d.campaignId || '');
                el.setAttribute('data-adsos-spc-rendered', '1');
              }
              var spcRequire1px = Boolean(
                dZc.appNativeRequireViewport1px === true ||
                (cfg.sdkConfig && cfg.sdkConfig.app_native_require_viewport_1px_before_imp === true &&
                  (String(d.kind || '').toLowerCase() === 'native_assets' || /^native/i.test(String(d.presentation || ''))))
              );
              var attachSpcLifecycle = function (targetNode, activeDec, fbAttempted) {
                rObs = observeAdRender(targetNode, {
                  onStyleFallback: function (fbReason) {
                    if (fbAttempted || closedByUser || el.isConnected === false || el.__adsosGen__ !== gen) return;
                    var stripped = Object.assign({}, activeDec, { style: null });
                    var fbNode = slotSdk.renderAd(el, stripped, spcRenderOpts);
                    if (typeof el.setAttribute === 'function') el.setAttribute('data-adsos-style-fallback', fbReason || 'l3_ready_timeout');
                    viewTarget = el.__adsosViewTarget__ || el;
                    attachSpcLifecycle(fbNode, stripped, true);
                  },
                  onLoaded: function (renderMeta) {
                    if (el.__adsosGen__ !== gen) return;
                    if (closedByUser || !isSlotRenderableInDocument(el, viewTarget, spcIsFixedChrome)) {
                      collapseEmptySlot(el, '');
                      unregisterMountedSlot(el);
                      if (spcIsOverlay) releaseFullscreenModalMutex(el);
                      void slotSdk.releaseOnNoRender('container_hidden_or_closed');
                      return;
                    }
                    if (isFixedEdgeOverlayFormat(spcPresKey)) {
                      recomputeFixedEdgeOverlayOffsets();
                      if (closedByUser || spcCollisionYielded || el.__adsosGen__ !== gen) return;
                    }
                    var rMode = (renderMeta && renderMeta.renderMode) || 'media';
                    if (typeof el.setAttribute === 'function') {
                      el.setAttribute('data-adsos-render-mode', rMode);
                      el.setAttribute('data-filled', '1');
                      el.setAttribute('data-rendered', '1');
                    }
                    if (typeof el.__adsosRevealCompliance__ === 'function') {
                      el.__adsosRevealCompliance__();
                    }
                    if (spcRequire1px && typeof IntersectionObserver !== 'undefined') {
                      if (typeof el.setAttribute === 'function') el.setAttribute('data-adsos-imp-gated', 'viewport_1px');
                      spcImpGate = observeViewport1px(viewTarget, function () {
                        if (closedByUser || el.__adsosGen__ !== gen || !isSlotRenderableInDocument(el, viewTarget, spcIsFixedChrome)) return;
                        if (typeof el.setAttribute === 'function') el.setAttribute('data-adsos-imp-gated', 'satisfied');
                        void slotSdk.trackImpression({ rendered: true, viewport_1px_satisfied: true });
                      });
                    } else {
                      void slotSdk.trackImpression({ rendered: true });
                    }
                    void slotSdk.trackDomSample(viewTarget);
                    attachParentVerification(viewTarget, activeDec, cfg.endpoint);
                    var area = (activeDec.width || 300) * (activeDec.height || 250);
                    var isVideo = activeDec.kind === 'video' && rMode !== 'poster_only';
                    var spcThreshold = area >= 242500 ? 0.3 : 0.5;
                    vObs = observeContinuousViewability(viewTarget, {
                      onRatioChange: function (ratioBps) {
                        if (el.__adsosGen__ !== gen) return;
                        if (slotSess) slotSess.lastVisibleRatioBps = ratioBps;
                        if (spcRefreshHandle && typeof spcRefreshHandle.notifyVisibilityChange === 'function') {
                          spcRefreshHandle.notifyVisibilityChange(ratioBps);
                        }
                      },
                      onFirstViewable: function (ratioBps) {
                        if (closedByUser || el.__adsosGen__ !== gen || !isSlotRenderableInDocument(el, viewTarget, spcIsFixedChrome)) return;
                        if (slotSess) {
                          slotSess.lastVisibleRatioBps = ratioBps;
                          if (!slotSess.firstViewableClientMs) slotSess.firstViewableClientMs = Date.now();
                        }
                        return slotSdk.trackViewability(ratioBps, 0);
                      },
                      onViewable: function (ratioBps, elapsedMs) {
                        if (closedByUser || el.__adsosGen__ !== gen || !isSlotRenderableInDocument(el, viewTarget, spcIsFixedChrome)) return;
                        if (slotSess) slotSess.lastVisibleRatioBps = ratioBps;
                        return slotSdk.trackViewability(ratioBps, elapsedMs);
                      },
                    }, {
                      threshold: spcThreshold,
                      minVisibleMs: isVideo ? 2000 : 1000,
                    });
                    var effRefreshSec = dZc.autoRefreshSec || Number(cfg.autoRefreshSec || cfg.auto_refresh_sec || 0) || 0;
                    if (effRefreshSec >= 30) {
                      spcRefreshHandle = scheduleAutoRefresh(
                        el,
                        effRefreshSec,
                        function () {
                          return {
                            closed: closedByUser,
                            zoneId: slotZoneId,
                            lastVisibleRatioBps: slotSess ? slotSess.lastVisibleRatioBps : null,
                            viewTarget: viewTarget,
                            isFixedChrome: spcIsFixedChrome,
                          };
                        },
                        function () {
                          if (vObs && typeof vObs.disconnect === 'function') vObs.disconnect();
                          if (spcImpGate && typeof spcImpGate.disconnect === 'function') spcImpGate.disconnect();
                          void AdsOS.init(Object.assign({}, cfg, { zoneId: slotZoneId, slot: el, __isRefresh: true, __lazyResolved: true }));
                        },
                        { thresholdBps: Math.round(spcThreshold * 10000), slotGen: gen }
                      );
                      el.__adsosRefreshHandle__ = spcRefreshHandle;
                    }
                  },
                  onError: function (reason) {
                    if (el.__adsosGen__ !== gen) return;
                    if (!fbAttempted && (reason === 'l3_ready_timeout' || reason === 'l3_ready_failed' || reason === 'l3_load_error')) {
                      return;
                    }
                    collapseEmptySlot(el, '');
                    unregisterMountedSlot(el);
                    if (spcIsOverlay) releaseFullscreenModalMutex(el);
                    void slotSdk.releaseOnNoRender(reason);
                  },
                }, cfg);
              };
              attachSpcLifecycle(renderNode, d, false);
            });
            batchDefs.forEach(function (rd) {
              if (rd.el && !matchedSids[rd.sid] && slotGenMap[rd.sid] === rd.el.__adsosGen__) {
                markSlotMountState(rd.el, res, false);
              }
            });
          } else {
            batchDefs.forEach(function (rd) {
              if (rd.el && slotGenMap[rd.sid] === rd.el.__adsosGen__) {
                markSlotMountState(rd.el, res, false);
              }
            });
          }
          return res;
        });
      };

      // Schedule lazy slots independently once within lazyLoadMarginPx of viewport, fenced by slot generation.
      lazyDefs.forEach(function (ld) {
        var lazyGen = ld.el ? (typeof ld.el.__adsosGen__ === 'number' ? ld.el.__adsosGen__ : nextSlotGeneration(ld.el)) : null;
        void waitForLazyLoadMargin(ld.el, ld.lazyPx).then(function () {
          if (ld.el && (ld.el.isConnected === false || (lazyGen !== null && ld.el.__adsosGen__ !== lazyGen))) return;
          return AdsOS.spc(Object.assign({}, cfg, {
            __lazyResolved: true,
            slots: [Object.assign({}, ld.raw, { slotId: ld.sid, zoneId: ld.zid, slot: ld.el })],
          }));
        });
      });

      if (eagerDefs.length === 0) {
        return Promise.resolve({ ok: true, status: 200, data: { ok: true, results: [] }, lazyScheduled: lazyDefs.length });
      }
      // §2.7: Chunk SPC into <= 20-slot batches while keeping companionGroup atomic.
      var rawBatchObjects = eagerDefs.map(function (rd) {
        return Object.assign({}, rd.raw, { slotId: rd.sid, zoneId: rd.zid, slot: rd.el, __rd: rd });
      });
      var chunks = chunkSpcSlotsAtomic(rawBatchObjects, 20);
      if (chunks.length === 1) {
        return executeSpcBatch(chunks[0].map(function (c) { return c.__rd; }));
      }
      return Promise.all(chunks.map(function (chunk) {
        return executeSpcBatch(chunk.map(function (c) { return c.__rd; }));
      })).then(function (batchResList) {
        var combinedResults = [];
        var allOk = true;
        var lastStatus = 200;
        for (var bi = 0; bi < batchResList.length; bi++) {
          var br = batchResList[bi];
          if (!br || !br.ok) allOk = false;
          if (br && typeof br.status === 'number') lastStatus = br.status;
          if (br && br.data && Array.isArray(br.data.results)) {
            combinedResults = combinedResults.concat(br.data.results);
          }
        }
        return {
          ok: allOk,
          status: lastStatus,
          batches: batchResList.length,
          data: { ok: allOk, results: combinedResults },
        };
      });
    },
    scanSlots: function (opts) {
      if (typeof document === 'undefined' || typeof document.querySelectorAll !== 'function') {
        return Promise.resolve([]);
      }
      var o = opts || {};
      var defaultEp = String(o.endpoint || '').trim();
      var defaultProbe = String(o.probeScriptUrl || o.probe_script || '').trim();
      var defaultBrand = String(o.brandId || o.brand_id || '').trim();
      var defaultSite = String(o.siteId || o.site_id || '').trim();
      var defaultEventsOrigin = String(o.eventsOrigin || o.events_origin || '').trim();
      var defaultLazyMargin = Number(o.lazyLoadMarginPx || o.lazy_load_margin_px || 0) || 0;
      try {
        var scs = document.querySelectorAll('script[src*="adsos.js"], script[src*="adsos4-universal.js"], script[src*="adsos4-embed.js"], script[data-adsos-endpoint], script[data-adsos-sdk-url]');
        var fallbackSrcEp = '';
        for (var si = scs.length - 1; si >= 0; si--) {
          var sc = scs[si];
          if (!defaultEp) {
            var epAttr = readAttrFirst(sc, ['data-adsos-endpoint', 'data-endpoint', 'data-origin']);
            if (epAttr) defaultEp = epAttr;
          }
          if (!defaultProbe) {
            var prAttr = readAttrFirst(sc, ['data-adsos-probe', 'data-adsos-probe-script', 'data-probe-script']);
            if (prAttr) defaultProbe = prAttr;
          }
          if (!defaultBrand) {
            var brAttr = readAttrFirst(sc, ['data-adsos-brand', 'data-brand', 'data-brand-id']);
            if (brAttr) defaultBrand = brAttr;
          }
          if (!defaultSite) {
            var stAttr = readAttrFirst(sc, ['data-adsos-site', 'data-site', 'data-site-id']);
            if (stAttr) defaultSite = stAttr;
          }
          if (!defaultEventsOrigin) {
            var evAttr = readAttrFirst(sc, ['data-adsos-events-origin', 'data-events-origin']);
            if (evAttr) defaultEventsOrigin = evAttr;
          }
          if (!defaultLazyMargin) {
            var lmAttr = parseInt(readAttrFirst(sc, ['data-adsos-lazy-margin']) || '0', 10) || 0;
            if (lmAttr > 0) defaultLazyMargin = lmAttr;
          }
          if (!fallbackSrcEp) {
            var srcVal = (sc.getAttribute && sc.getAttribute('src')) || sc.src || '';
            if (srcVal) {
              var u = new URL(srcVal, typeof location !== 'undefined' ? location.href : 'https://localhost');
              var p = u.pathname || '';
              var idx = p.lastIndexOf('/sdk/');
              fallbackSrcEp = (u.origin + (idx >= 0 ? p.slice(0, idx) : '')).replace(/\/+$/, '');
            }
          }
        }
        if (!defaultEp && fallbackSrcEp) {
          defaultEp = fallbackSrcEp;
        }
      } catch (_) {}
      var insNodes = document.querySelectorAll('ins.adsos-slot, ins[data-adsos-zone], ins[data-revive-zoneid]');
      var groups = {};
      var groupKeys = [];
      for (var i = 0; i < insNodes.length; i++) {
        var node = insNodes[i];
        if (!node || !node.getAttribute) continue;
        var mountState = String(node.getAttribute('data-adsos-mount-state') || '').toLowerCase();
        // I-03: Skip already mounted or currently loading slots, but ALLOW retryable_error slots to recover on scanSlots()!
        if (node.getAttribute('data-adsos-mounted') === '1' && mountState !== 'retryable_error') continue;
        if (mountState === 'loading') continue;
        var zid = readAttrFirst(node, ['data-adsos-zone', 'data-zone', 'data-revive-zoneid']);
        var sid = readAttrFirst(node, ['data-adsos-site', 'data-site']) || defaultSite;
        if (!zid || !sid) continue;
        var ep = readAttrFirst(node, ['data-adsos-endpoint', 'data-endpoint']) || defaultEp;
        if (!ep) continue;
        var bid = readAttrFirst(node, ['data-adsos-brand', 'data-brand']) || defaultBrand;
        var prb = readAttrFirst(node, ['data-adsos-probe', 'data-adsos-probe-script', 'data-probe-script']) || defaultProbe;
        var evOrg = readAttrFirst(node, ['data-adsos-events-origin', 'data-events-origin']) || defaultEventsOrigin;
        var fmt = readAttrFirst(node, ['data-adsos-format', 'data-format']);
        var pres = readAttrFirst(node, ['data-adsos-presentation', 'data-presentation']);
        var smode = readAttrFirst(node, ['data-adsos-size-mode', 'data-size-mode']);
        var cg = readAttrFirst(node, ['data-adsos-companion-group', 'data-companion-group']);
        var lazyM = parseInt(readAttrFirst(node, ['data-adsos-lazy-margin']) || '0', 10) || defaultLazyMargin || 0;
        var slotId = readAttrFirst(node, ['data-adsos-slot']) || node.id || ('ins_' + i + '_' + zid);
        var gk = ep + '|' + sid + '|' + bid + '|' + evOrg + '|' + prb;
        if (!groups[gk]) {
          groups[gk] = {
            endpoint: ep,
            siteId: sid,
            brandId: bid,
            eventsOrigin: evOrg,
            probeScriptUrl: prb,
            slots: [],
          };
          groupKeys.push(gk);
        }
        var slotObj = {
          slotId: slotId,
          zoneId: zid,
          format: fmt,
          presentation: pres,
          sizeMode: smode,
          slot: node,
        };
        var wAttr = parseInt(readAttrFirst(node, ['data-adsos-width', 'data-width']) || '0', 10) || 0;
        var hAttr = parseInt(readAttrFirst(node, ['data-adsos-height', 'data-height']) || '0', 10) || 0;
        if (wAttr > 0) slotObj.width = wAttr;
        if (hAttr > 0) slotObj.height = hAttr;
        if (cg) slotObj.companionGroup = cg;
        if (lazyM > 0) slotObj.lazyLoadMarginPx = lazyM;
        if (typeof node.setAttribute === 'function') {
          node.setAttribute('data-adsos-mount-state', 'loading');
        }
        groups[gk].slots.push(slotObj);
      }
      if (groupKeys.length === 0) return Promise.resolve([]);
      var cmpRef = typeof globalThis !== 'undefined' ? (globalThis.AdsOSCMP || globalThis.AdsosCMP) : null;
      var consent = o.consent || (cmpRef && typeof cmpRef.getConsent === 'function' ? cmpRef.getConsent() : undefined);
      var reqs = groupKeys.map(function (gk) {
        var g = groups[gk];
        var spcCfg = Object.assign({}, o, {
          endpoint: g.endpoint,
          siteId: g.siteId,
          slots: g.slots,
          consent: consent,
        });
        if (g.brandId) spcCfg.brandId = g.brandId;
        if (g.eventsOrigin) spcCfg.eventsOrigin = g.eventsOrigin;
        if (g.probeScriptUrl) spcCfg.probeScriptUrl = g.probeScriptUrl;
        return AdsOS.spc(spcCfg);
      });
      return Promise.all(reqs);
    },
    observeInsSlots: function (opts) {
      if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') return null;
      if (AdsOS.__insObserver__) return AdsOS.__insObserver__;
      var timer = null;
      var obs = new MutationObserver(function (mutations) {
        var sawIns = false;
        for (var i = 0; i < mutations.length && !sawIns; i++) {
          var added = mutations[i].addedNodes || [];
          for (var j = 0; j < added.length; j++) {
            var n = added[j];
            if (!n || n.nodeType !== 1) continue;
            if (String(n.tagName || '').toUpperCase() === 'INS' || (typeof n.querySelector === 'function' && n.querySelector('ins.adsos-slot, ins[data-adsos-zone], ins[data-revive-zoneid]'))) {
              sawIns = true;
              break;
            }
          }
        }
        if (!sawIns) return;
        if (timer) clearTimeout(timer);
        timer = setTimeout(function () {
          timer = null;
          void AdsOS.scanSlots(opts);
        }, 20);
      });
      var rootTarget = document.body || document.documentElement;
      if (rootTarget) {
        obs.observe(rootTarget, { childList: true, subtree: true });
        AdsOS.__insObserver__ = obs;
      }
      return obs;
    },
    drainQueue: function (items) {
      var out = [];
      var list = Array.isArray(items) ? items : [];
      for (var i = 0; i < list.length; i++) {
        var cmd = list[i];
        try {
          if (typeof cmd === 'function') {
            out.push(Promise.resolve(cmd(AdsOS)));
          } else if (Array.isArray(cmd) && cmd.length > 0) {
            var fnName = String(cmd[0] || '');
            var args = cmd.slice(1);
            if (fnName === 'init') out.push(Promise.resolve(AdsOS.init.apply(AdsOS, args)));
            else if (fnName === 'spc') out.push(Promise.resolve(AdsOS.spc.apply(AdsOS, args)));
            else if (fnName === 'push' && typeof args[0] === 'function') out.push(Promise.resolve(args[0](AdsOS)));
            else if (typeof AdsOS[fnName] === 'function') out.push(Promise.resolve(AdsOS[fnName].apply(AdsOS, args)));
          }
        } catch (err) {
          out.push(Promise.resolve({ ok: false, error: err && err.message ? String(err.message) : 'queue_command_failed' }));
        }
      }
      return out;
    },
  };
  AdsOS.q = {
    push: function () {
      var args = Array.prototype.slice.call(arguments);
      return AdsOS.drainQueue(args);
    },
  };

  // Auto-discover declarative Revive-style <ins class="adsos-slot"> tags on browser DOM ready + MutationObserver,
  // and flush any pending E-01 click receipts persisted in sessionStorage across navigations.
  if (typeof window !== 'undefined' && typeof document !== 'undefined' && typeof document.querySelectorAll === 'function') {
    var bootDeclarativeIns = function () {
      try {
        void flushClickOutbox();
        var foundIns = document.querySelectorAll('ins.adsos-slot, ins[data-adsos-zone], ins[data-revive-zoneid]');
        if (foundIns && foundIns.length > 0) {
          void AdsOS.scanSlots();
        }
        AdsOS.observeInsSlots();
      } catch (_) {}
    };
    if (typeof window.addEventListener === 'function') {
      window.addEventListener('online', function () { void flushClickOutbox(); });
    }
    if (typeof document.addEventListener === 'function') {
      document.addEventListener('visibilitychange', function () {
        if (document.visibilityState === 'visible') void flushClickOutbox();
      });
    }
    if (document.readyState === 'loading' && typeof document.addEventListener === 'function') {
      document.addEventListener('DOMContentLoaded', bootDeclarativeIns);
    } else if (typeof setTimeout === 'function') {
      setTimeout(bootDeclarativeIns, 0);
    }
  }

  return {
    SDK_VERSION: SDK_VERSION,
    API_VERSION: API_VERSION,
    STYLE_SCHEMA_VERSION: STYLE_SCHEMA_VERSION,
    SDK_PATHS: SDK_PATHS,
    SANDBOX_MSG_SCHEMA: SANDBOX_MSG_SCHEMA,
    FORMAT_TEMPLATES: FORMAT_TEMPLATES,
    DEFAULT_TIMEOUT_MS: DEFAULT_TIMEOUT_MS,
    DEFAULT_DOM_SAMPLE_RATE_BPS: DEFAULT_DOM_SAMPLE_RATE_BPS,
    AdsOS: AdsOS,
    createPublisherSdk: createPublisherSdk,
    createBrowserTransport: createBrowserTransport,
    collectProbeEvidence: collectProbeEvidence,
    loadProbeScript: loadProbeScript,
    collectCmpConsent: collectCmpConsent,
    isProbeTelemetryAllowed: isProbeTelemetryAllowed,
    collectCompactProbeSnapshot: collectCompactProbeSnapshot,
    isRetargetingAllowed: isRetargetingAllowed,
    readRetargetingVisitorId: readRetargetingVisitorId,
    shouldSampleDom: shouldSampleDom,
    measureIframeDepth: measureIframeDepth,
    collectDomSample: collectDomSample,
    collectDomSampleDiagnostics: collectDomSampleDiagnostics,
    parseProofFromUrl: parseProofFromUrl,
    normalizeConsent: normalizeConsent,
    observeContinuousViewability: observeContinuousViewability,
    observeAdRender: observeAdRender,
    renderAd: renderAd,
    renderPassbackHtml: renderPassbackHtml,
    renderGamPassback: renderGamPassback,
    renderComplianceChrome: renderComplianceChrome,
    isAllowedSandboxClickTarget: isAllowedSandboxClickTarget,
    isExternalDspDecision: isExternalDspDecision,
    fireExternalClickBeacon: fireExternalClickBeacon,
    buildBundleClickBridgeScript: buildBundleClickBridgeScript,
    dispatchTrackedClick: dispatchTrackedClick,
    wrapSandboxDocument: wrapSandboxDocument,
    stripExternalScripts: stripExternalScripts,
    extractVerificationFromHtml: extractVerificationFromHtml,
    resolveVerificationConfig: resolveVerificationConfig,
    buildFormatTemplate: buildFormatTemplate,
    computeResponsiveAllowedSizes: computeResponsiveAllowedSizes,
    resolveFluidSlotParams: resolveFluidSlotParams,
    normalizeZoneControls: normalizeZoneControls,
    detectHostThemeContext: detectHostThemeContext,
    detectHostDarkMode: detectHostDarkMode,
    formatRewardLabel: formatRewardLabel,
    buildPromoBadgeHtml: buildPromoBadgeHtml,
    isHiddenAfterClick: isHiddenAfterClick,
    recordHideAfterClick: recordHideAfterClick,
    clearHideAfterClick: clearHideAfterClick,
    isZoneDismissedInSession: isZoneDismissedInSession,
    recordZoneDismissCooldown: recordZoneDismissCooldown,
    clearDismissCooldowns: clearDismissCooldowns,
    sanitizePublicDecisionPayload: sanitizePublicDecisionPayload,
    buildPublicL3StyleInitMessage: buildPublicL3StyleInitMessage,
    getMountedSlotCount: getMountedSlotCount,
    getActiveFixedEdgeOverlayCount: getActiveFixedEdgeOverlayCount,
    isFixedEdgeOverlayFormat: isFixedEdgeOverlayFormat,
    recomputeFixedEdgeOverlayOffsets: recomputeFixedEdgeOverlayOffsets,
    collapseEmptySlot: collapseEmptySlot,
    resetPageState: resetPageState,
    buildProductClickHref: buildProductClickHref,
    buildNativeEditorialHtml: buildNativeEditorialHtml,
    buildDpaCarouselHtml: buildDpaCarouselHtml,
    buildEndpointUrl: buildEndpointUrl,
    resolveEventsBatchUrl: resolveEventsBatchUrl,
    buildSandboxFrameUrl: buildSandboxFrameUrl,
    verifySandboxMessage: verifySandboxMessage,
    collectContextualSignals: collectContextualSignals,
    isValidServerDebugGrant: isValidServerDebugGrant,
    formatSdkDebugEntry: formatSdkDebugEntry,
    createDebugLogger: createDebugLogger,
    validateStylePackage: validateStylePackage,
    postFeedbackWithRetry: postFeedbackWithRetry,
    isElementHiddenOrClosed: isElementHiddenOrClosed,
    isSlotRenderableInDocument: isSlotRenderableInDocument,
    normalizeClientPresentation: normalizeClientPresentation,
    chunkSpcSlotsAtomic: chunkSpcSlotsAtomic,
    resolveSlotElement: resolveSlotElement,
    flushClickOutbox: flushClickOutbox,
    readClickOutbox: readClickOutbox,
    resetSlotCycleAttributes: resetSlotCycleAttributes,
  };
});
