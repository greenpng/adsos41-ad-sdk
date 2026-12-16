/* AdsOS 4.0 Retargeting & Dynamic Product Ads (DPA) Pixel SDK */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.AdsOSRT = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : this, function () {
  'use strict';

  var STORAGE_KEY = 'adsos_rt_vid';
  var COOKIE_MAX_AGE_SEC = 60 * 60 * 24 * 90;

  function readCookie(name) {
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

  function writeCookie(name, value, maxAgeSec) {
    try {
      if (typeof document === 'undefined' || !value) return;
      var age = typeof maxAgeSec === 'number' && maxAgeSec > 0 ? Math.floor(maxAgeSec) : COOKIE_MAX_AGE_SEC;
      var secure = typeof location !== 'undefined' && location.protocol === 'https:' ? '; Secure' : '';
      document.cookie = String(name) + '=' + encodeURIComponent(String(value)) + '; Path=/; Max-Age=' + age + '; SameSite=Lax' + secure;
    } catch (_) {}
  }

  function getVisitorId() {
    try {
      if (typeof globalThis !== 'undefined' && typeof globalThis.__adsosRtVid === 'string' && globalThis.__adsosRtVid) {
        return globalThis.__adsosRtVid;
      }
    } catch (_) {}
    var fromCookie = readCookie(STORAGE_KEY);
    if (fromCookie) {
      try {
        if (typeof globalThis !== 'undefined') globalThis.__adsosRtVid = fromCookie;
      } catch (_) {}
      return fromCookie;
    }
    try {
      if (typeof localStorage !== 'undefined') {
        var existing = localStorage.getItem(STORAGE_KEY);
        if (existing) {
          if (typeof globalThis !== 'undefined') globalThis.__adsosRtVid = existing;
          return existing;
        }
      }
    } catch (_) {
      // privacy mode fallback
    }
    return '';
  }

  function getOrCreateVisitorId(opts) {
    var existing = getVisitorId();
    if (existing) {
      if (!(opts && opts.noCookie)) writeCookie(STORAGE_KEY, existing);
      return existing;
    }
    var generated = 'vis_' + (typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID()
      : (Date.now().toString(36) + Math.random().toString(36).slice(2, 10)));
    try {
      if (typeof globalThis !== 'undefined') globalThis.__adsosRtVid = generated;
    } catch (_) {}
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(STORAGE_KEY, generated);
      }
    } catch (_) {
      // privacy mode fallback
    }
    if (!(opts && opts.noCookie)) writeCookie(STORAGE_KEY, generated);
    return generated;
  }

  function createRetargetingPixel(config) {
    var cfg = config || {};
    var endpoint = String(cfg.endpoint || '').replace(/\/$/, '');
    var brandId = String(cfg.brandId || cfg.brand_id || '');
    var fetchImpl = cfg.fetchImpl || (typeof fetch === 'function' ? fetch : null);
    var visitorId = String(cfg.visitorId || cfg.visitor_id || getOrCreateVisitorId(cfg) || '');
    if (visitorId) {
      try {
        if (typeof globalThis !== 'undefined') globalThis.__adsosRtVid = visitorId;
      } catch (_) {}
      if (!cfg.noCookie) writeCookie(STORAGE_KEY, visitorId);
    }

    function track(eventType, opts) {
      var o = opts || {};
      var payload = {
        brand_id: String(o.brandId || o.brand_id || brandId),
        visitor_id: String(o.visitorId || o.visitor_id || visitorId),
        event_type: String(eventType || 'page_view'),
        url: String(o.url || (typeof location !== 'undefined' ? location.href : '')),
        sku: o.sku ? String(o.sku) : undefined,
        skus: Array.isArray(o.skus) ? o.skus.map(String) : undefined,
        currency: o.currency ? String(o.currency) : undefined,
        value_micros: typeof o.valueMicros === 'number' ? o.valueMicros : (typeof o.value_micros === 'number' ? o.value_micros : undefined),
      };
      var targetUrl = (endpoint || '') + '/v1/retargeting/event';
      if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function' && o.beacon) {
        try {
          navigator.sendBeacon(targetUrl, new Blob([JSON.stringify(payload)], { type: 'application/json' }));
          return Promise.resolve({ ok: true, beacon: true });
        } catch (_) {
          // fallback to fetch
        }
      }
      if (!fetchImpl) return Promise.resolve({ ok: false, error: 'fetch_unavailable' });
      return fetchImpl(targetUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
        keepalive: true,
      }).then(function (resp) {
        return resp.json().catch(function () { return { ok: resp.ok }; });
      }).catch(function (err) {
        return { ok: false, error: String(err && err.message ? err.message : err) };
      });
    }

    return {
      visitorId: visitorId,
      track: track,
      trackProductView: function (sku, opts) {
        return track('view_item', Object.assign({}, opts || {}, { sku: sku }));
      },
      trackAddToCart: function (sku, opts) {
        return track('add_to_cart', Object.assign({}, opts || {}, { sku: sku }));
      },
      trackPurchase: function (skus, opts) {
        return track('purchase', Object.assign({}, opts || {}, { skus: Array.isArray(skus) ? skus : [skus] }));
      },
    };
  }

  return {
    STORAGE_KEY: STORAGE_KEY,
    getVisitorId: getVisitorId,
    getOrCreateVisitorId: getOrCreateVisitorId,
    createRetargetingPixel: createRetargetingPixel,
    init: function (config) {
      var px = createRetargetingPixel(config);
      if (!config || config.autoPageView !== false) {
        void px.track('page_view', config);
      }
      return px;
    },
  };
});
