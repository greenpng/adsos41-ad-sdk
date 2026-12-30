/* AdsOS 4.1 First-Party Landing-Page Quality Beacon (non-billable) */
(function (global) {
  'use strict';

  function parseLptFromUrl(href) {
    try {
      var u = new URL(href || (global.location ? global.location.href : ''));
      return (u.searchParams.get('adsos_lpt') || '').trim();
    } catch (_) {
      return '';
    }
  }

  function captureScriptEndpoint() {
    try {
      var cur = global.document && global.document.currentScript;
      if (cur) {
        var attr = typeof cur.getAttribute === 'function' ? cur.getAttribute('data-endpoint') : '';
        if (attr && String(attr).trim()) return String(attr).trim();
        if (cur.src) {
          var su = new URL(cur.src);
          return su.origin + '/v1/track/lp-quality';
        }
      }
    } catch (_) {}
    return '';
  }

  // Capture data-endpoint / script src origin synchronously before DOMContentLoaded,
  // because document.currentScript is always null once DOMContentLoaded fires.
  var BOOT_ENDPOINT = captureScriptEndpoint();

  function resolveBeaconEndpoint(explicitEndpoint) {
    if (explicitEndpoint && String(explicitEndpoint).trim()) return String(explicitEndpoint).trim();
    var live = captureScriptEndpoint();
    if (live) return live;
    if (BOOT_ENDPOINT) return BOOT_ENDPOINT;
    if (global.location && global.location.origin) {
      return global.location.origin + '/v1/track/lp-quality';
    }
    return '/v1/track/lp-quality';
  }

  function measureClickToLoadMs() {
    try {
      if (global.performance && typeof global.performance.getEntriesByType === 'function') {
        var navs = global.performance.getEntriesByType('navigation');
        if (navs && navs.length > 0 && typeof navs[0].domContentLoadedEventEnd === 'number' && navs[0].domContentLoadedEventEnd > 0) {
          return Math.max(0, Math.round(navs[0].domContentLoadedEventEnd));
        }
      }
    } catch (_) {}
    return 0;
  }

  function initAdsOSLandingQuality(opts) {
    var cfg = opts || {};
    var token = (cfg.token || parseLptFromUrl(cfg.href)).trim();
    // Privacy-first: if no signed adsos_lpt token is present (e.g. contextual_only / denied / gpc), stay completely silent.
    if (!token || token.indexOf('v4lpt|') !== 0) {
      return { active: false };
    }
    var endpoint = resolveBeaconEndpoint(cfg.endpoint);
    var startMs = Date.now();
    var visibleAccumMs = 0;
    var visibleSinceMs = (global.document && global.document.visibilityState === 'hidden') ? 0 : startMs;
    var maxScrollPct = 0;
    var interactionCount = 0;
    var engagedInteraction = false;
    var arriveSent = false;
    var unloadSent = false;

    function updateVisibleAccum(now) {
      if (visibleSinceMs > 0 && now > visibleSinceMs) {
        visibleAccumMs += (now - visibleSinceMs);
        visibleSinceMs = now;
      }
    }

    function updateScrollPct() {
      try {
        var doc = global.document;
        if (!doc) return;
        var de = doc.documentElement || {};
        var body = doc.body || {};
        var scrollTop = (global.pageYOffset || de.scrollTop || body.scrollTop || 0);
        var viewH = (global.innerHeight || de.clientHeight || 0);
        var totalH = Math.max(de.scrollHeight || 0, body.scrollHeight || 0, viewH, 1);
        var pct = Math.min(100, Math.max(0, Math.round(((scrollTop + viewH) / totalH) * 100)));
        if (pct > maxScrollPct) maxScrollPct = pct;
        if (pct >= 25) engagedInteraction = true;
      } catch (_) {}
    }

    function postBeacon(payload) {
      var body = JSON.stringify(payload);
      try {
        if (typeof global.fetch === 'function') {
          var p = global.fetch(endpoint, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: body,
            keepalive: true,
            credentials: 'omit'
          });
          if (p && typeof p.catch === 'function') {
            p.catch(function () {});
          }
          return true;
        }
      } catch (_) {}
      try {
        if (global.navigator && typeof global.navigator.sendBeacon === 'function') {
          var blob = (typeof Blob === 'function') ? new Blob([body], { type: 'text/plain;charset=UTF-8' }) : body;
          if (global.navigator.sendBeacon(endpoint, blob)) {
            return true;
          }
        }
      } catch (_) {}
      return false;
    }

    function sendArrive() {
      if (arriveSent) return false;
      arriveSent = true;
      updateScrollPct();
      return postBeacon({
        adsos_lpt: token,
        stage: 'arrive',
        click_to_lp_load_ms: measureClickToLoadMs(),
        max_scroll_pct: maxScrollPct
      });
    }

    function sendUnload() {
      if (unloadSent) return false;
      unloadSent = true;
      var now = Date.now();
      updateVisibleAccum(now);
      updateScrollPct();
      var dwellMs = Math.max(0, now - startMs);
      var visMs = Math.min(dwellMs, Math.max(0, Math.round(visibleAccumMs)));
      var immediateBounce = visMs < 1000 && !engagedInteraction;
      return postBeacon({
        adsos_lpt: token,
        stage: 'unload',
        dwell_ms: dwellMs,
        visible_dwell_ms: visMs,
        max_scroll_pct: maxScrollPct,
        engaged_interaction: engagedInteraction,
        interaction_count: interactionCount,
        immediate_bounce: immediateBounce,
        click_to_lp_load_ms: measureClickToLoadMs()
      });
    }

    function onInteraction() {
      interactionCount += 1;
      engagedInteraction = true;
    }

    function onVisibilityChange() {
      var now = Date.now();
      if (global.document && global.document.visibilityState === 'hidden') {
        updateVisibleAccum(now);
        visibleSinceMs = 0;
        sendUnload();
      } else {
        visibleSinceMs = now;
      }
    }

    if (global.document && typeof global.document.addEventListener === 'function') {
      global.document.addEventListener('visibilitychange', onVisibilityChange, { passive: true });
      global.document.addEventListener('pointerdown', onInteraction, { passive: true });
      global.document.addEventListener('keydown', onInteraction, { passive: true });
    }
    if (typeof global.addEventListener === 'function') {
      global.addEventListener('scroll', updateScrollPct, { passive: true });
      global.addEventListener('pagehide', sendUnload, { passive: true });
    }

    sendArrive();

    return {
      active: true,
      sendUnload: sendUnload
    };
  }

  global.AdsOSLandingQuality = { init: initAdsOSLandingQuality };
  if (global.document) {
    if (global.document.readyState === 'loading') {
      global.document.addEventListener('DOMContentLoaded', function () {
        initAdsOSLandingQuality();
      }, { once: true });
    } else {
      initAdsOSLandingQuality();
    }
  }
})(typeof globalThis !== 'undefined' ? globalThis : window);
