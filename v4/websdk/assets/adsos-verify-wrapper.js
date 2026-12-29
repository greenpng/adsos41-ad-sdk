/* AdsOS 4.1 Verification Wrapper — first-party viewability observation beacon (unverified; no external vendor certification claimed). */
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

  function resolveThresholdRatio(el, cfg) {
    if (typeof cfg.threshold === 'number' && cfg.threshold > 0 && cfg.threshold <= 1) {
      return cfg.threshold;
    }
    var w = Number(cfg.adWidth || 0);
    var h = Number(cfg.adHeight || 0);
    if ((!w || !h) && el && typeof el.getBoundingClientRect === 'function') {
      try {
        var rect = el.getBoundingClientRect();
        if (rect && rect.width > 0 && rect.height > 0) {
          w = rect.width;
          h = rect.height;
        }
      } catch (_) {}
    }
    // BD-04: large ads (> 242,000 px) use 30% threshold; standard ads use 50%.
    if (w > 0 && h > 0 && w * h > 242000) {
      return 0.3;
    }
    return 0.5;
  }

  function observeElementVerification(el, opts) {
    var cfg = opts || {};
    var endpoint = cfg.endpoint || '/v1/verification/events';
    var vendors = Array.isArray(cfg.vendors) && cfg.vendors.length > 0 ? cfg.vendors : ['first_party'];
    var minMs = Number(cfg.minVisibleMs || (cfg.video ? 2000 : 1000));
    var threshold = resolveThresholdRatio(el, cfg);
    var visibleSince = null;
    var sent = false;
    var timer = null;

    function resolveBrandSafety() {
      // DEV-MEASURE-001 / BD-51: Never fabricate a positive brand-safety verdict without an evaluated provider result.
      if (cfg.brandSafetyVerified === true && typeof cfg.brandSafe === 'boolean') {
        return {
          brand_safe: cfg.brandSafe,
          brand_safety: cfg.brandSafe ? 'verified_safe' : 'verified_unsafe',
        };
      }
      return {
        brand_safe: null,
        brand_safety: 'unverified',
      };
    }

    function emit(viewable, viewTimeMs, measurable, state) {
      if (sent) return;
      sent = true;
      if (timer) clearTimeout(timer);
      var bs = resolveBrandSafety();
      var isMeasurable = Boolean(measurable);
      var isViewable = isMeasurable && Boolean(viewable);
      var viewState = state || (isMeasurable ? (isViewable ? 'viewable' : 'not_viewable') : 'unobservable');
      vendors.forEach(function (v) {
        void sendVerificationEvent(endpoint, {
          brand_id: cfg.brandId || '',
          request_id: cfg.requestId || '',
          campaign_id: cfg.campaignId || '',
          creative_id: cfg.creativeId || '',
          vendor: v,
          viewable: isViewable,
          measurable: isMeasurable,
          viewability_state: viewState,
          status: viewState,
          view_time_ms: isMeasurable ? Math.max(0, Math.round(viewTimeMs || 0)) : 0,
          brand_safe: bs.brand_safe,
          brand_safety: bs.brand_safety,
          invalid_traffic: Boolean(typeof navigator !== 'undefined' && navigator.webdriver),
        });
      });
    }

    // BD-04 / DEV-MEASURE-001: Whenever viewability cannot genuinely be observed,
    // emit explicit "unobservable" with viewable=false and measurable=false.
    if (cfg.unobservable === true || typeof IntersectionObserver !== 'function' || !el) {
      emit(false, 0, false, 'unobservable');
      return function () {};
    }

    var obs;
    try {
      obs = new IntersectionObserver(
        function (entries) {
          entries.forEach(function (entry) {
            var docVisible = typeof document === 'undefined' || document.visibilityState !== 'hidden';
            if (entry.isIntersecting && entry.intersectionRatio >= threshold && docVisible) {
              if (!visibleSince) {
                visibleSince = Date.now();
                timer = setTimeout(function () {
                  emit(true, Date.now() - visibleSince, true, 'viewable');
                  if (obs && typeof obs.disconnect === 'function') obs.disconnect();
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
        { threshold: [threshold] }
      );
      obs.observe(el);
    } catch (_) {
      emit(false, 0, false, 'unobservable');
      return function () {};
    }
    return function () {
      if (timer) clearTimeout(timer);
      if (obs && typeof obs.disconnect === 'function') obs.disconnect();
    };
  }

  function autoAttach() {
    if (typeof document === 'undefined' || typeof document.querySelectorAll !== 'function') return;
    var scripts = document.querySelectorAll('script[data-adsos-request]');
    for (var i = 0; i < scripts.length; i++) {
      var sc = scripts[i];
      if (sc.getAttribute('data-adsos-attached') === '1') continue;
      sc.setAttribute('data-adsos-attached', '1');
      var vendorsRaw = sc.getAttribute('data-adsos-vendors') || 'first_party';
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
