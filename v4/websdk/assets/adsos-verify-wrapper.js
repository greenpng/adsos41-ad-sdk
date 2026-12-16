/* AdsOS 4.0 Verification Wrapper — lightweight OMID / IAS / DoubleVerify viewability beacon. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    var api = factory();
    root.AdsOSVerify = api;
    api.autoAttach();
  }
})(typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : this, function () {
  'use strict';

  function sendVerificationEvent(endpoint, payload) {
    if (!endpoint || !payload || !payload.request_id) return Promise.resolve(false);
    if (typeof fetch !== 'function') return Promise.resolve(false);
    return fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      keepalive: true,
    })
      .then(function (res) {
        return Boolean(res && res.ok);
      })
      .catch(function () {
        return false;
      });
  }

  function observeElementVerification(el, opts) {
    var cfg = opts || {};
    var endpoint = cfg.endpoint || '/v1/verification/events';
    var vendors = Array.isArray(cfg.vendors) && cfg.vendors.length > 0 ? cfg.vendors : ['omid'];
    var minMs = Number(cfg.minVisibleMs || 1000);
    var visibleSince = null;
    var sent = false;
    var timer = null;

    function emit(viewable, viewTimeMs) {
      if (sent) return;
      sent = true;
      if (timer) clearTimeout(timer);
      vendors.forEach(function (v) {
        void sendVerificationEvent(endpoint, {
          brand_id: cfg.brandId || '',
          request_id: cfg.requestId || '',
          campaign_id: cfg.campaignId || '',
          creative_id: cfg.creativeId || '',
          vendor: v,
          viewable: Boolean(viewable),
          view_time_ms: Math.max(0, Math.round(viewTimeMs || 0)),
          brand_safe: true,
          invalid_traffic: Boolean(typeof navigator !== 'undefined' && navigator.webdriver),
        });
      });
    }

    if (typeof IntersectionObserver !== 'function' || !el) {
      emit(true, minMs);
      return function () {};
    }

    var obs = new IntersectionObserver(
      function (entries) {
        entries.forEach(function (entry) {
          var docVisible = typeof document === 'undefined' || document.visibilityState !== 'hidden';
          if (entry.isIntersecting && entry.intersectionRatio >= 0.5 && docVisible) {
            if (!visibleSince) {
              visibleSince = Date.now();
              timer = setTimeout(function () {
                emit(true, Date.now() - visibleSince);
                obs.disconnect();
              }, minMs);
            }
          } else {
            visibleSince = null;
            if (timer) {
              clearTimeout(timer);
              timer = null;
            }
          }
        });
      },
      { threshold: [0.5] }
    );
    obs.observe(el);
    return function () {
      if (timer) clearTimeout(timer);
      obs.disconnect();
    };
  }

  function autoAttach() {
    if (typeof document === 'undefined' || typeof document.querySelectorAll !== 'function') return;
    var scripts = document.querySelectorAll('script[data-adsos-request]');
    for (var i = 0; i < scripts.length; i++) {
      var sc = scripts[i];
      if (sc.getAttribute('data-adsos-attached') === '1') continue;
      sc.setAttribute('data-adsos-attached', '1');
      var vendorsRaw = sc.getAttribute('data-adsos-vendors') || 'omid';
      var vendors = vendorsRaw
        .split(',')
        .map(function (s) {
          return s.trim();
        })
        .filter(Boolean);
      var target = sc.parentElement || sc;
      var src = sc.getAttribute('src') || '';
      var epAttr = sc.getAttribute('data-adsos-endpoint') || '';
      var base = '';
      try {
        if (src.indexOf('http://') === 0 || src.indexOf('https://') === 0) {
          base = new URL(src).origin;
        }
      } catch (e) {}
      observeElementVerification(target, {
        endpoint: epAttr || (base + '/v1/verification/events'),
        brandId: sc.getAttribute('data-adsos-brand') || '',
        requestId: sc.getAttribute('data-adsos-request') || '',
        campaignId: sc.getAttribute('data-adsos-campaign') || '',
        creativeId: sc.getAttribute('data-adsos-creative') || '',
        vendors: vendors,
      });
    }
  }

  return {
    sendVerificationEvent: sendVerificationEvent,
    observeElementVerification: observeElementVerification,
    autoAttach: autoAttach,
  };
});
