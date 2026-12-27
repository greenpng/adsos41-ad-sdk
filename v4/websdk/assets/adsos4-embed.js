/* AdsOS 4.0 Shopify Theme App Extension & Storefront Embed Script — MIT License
 * Served at /sdk/adsos4-embed.js (and mirrored under public/ad-sdk/v4/websdk/assets/adsos4-embed.js).
 */
(function (root) {
  'use strict';

  var ALLOWED_PROXY_PATHS = [
    '/v1/ad/request', '/v1/ad/url', '/v1/bid', '/v1/events', '/v1/events/batch',
    '/v1/imp', '/v1/view', '/v1/click', '/v1/track/click', '/v1/sdk/config',
    '/sdk/adsos.js', '/sdk/adsos-vast.js', '/sdk/adsos4-universal.js', '/sdk/adsos4-embed.js',
    '/sdk/adsos-rt.js', '/sdk/adsos-cmp.js', '/sdk/adsos-verify-wrapper.js',
    '/v1/vast', '/v1/ad/vast', '/v1/reservations/release', '/v1/verification/events',
    '/v1/spc', '/v1/why-this-ad', '/v1/public/ad-feedback', '/v1/public/cmp/receipt',
    '/v1/public/privacy/visitor-dsar', '/v1/retargeting/event'
  ];

  var bootScriptEl = (typeof document !== 'undefined' && document.currentScript) ? document.currentScript : null;

  function loadScript(src, onload, onerror) {
    if (typeof document === 'undefined' || !src) return;
    var s = document.createElement('script');
    s.src = src;
    s.async = true;
    s.onload = onload;
    s.onerror = onerror || onload;
    (document.head || document.documentElement).appendChild(s);
  }

  function loadScriptWithFallback(primarySrc, fallbackSrc, onload, onerror) {
    if (!primarySrc) {
      if (onerror) onerror();
      return;
    }
    loadScript(primarySrc, onload, function () {
      if (fallbackSrc && fallbackSrc !== primarySrc) {
        loadScript(fallbackSrc, onload, onerror || onload);
      } else if (onerror) {
        onerror();
      } else if (onload) {
        onload();
      }
    });
  }

  function isCmpModeOff(mode) {
    var m = String(mode || '').toLowerCase().trim();
    return m === 'off' || m === 'none' || m === 'false' || m === '0' || m === 'disabled';
  }

  function resolveEmbedScriptEl(scriptEl) {
    if (scriptEl) return scriptEl;
    if (typeof document !== 'undefined' && document.currentScript) return document.currentScript;
    if (bootScriptEl) return bootScriptEl;
    if (typeof document !== 'undefined' && typeof document.querySelectorAll === 'function') {
      var list = document.querySelectorAll('script[src*="adsos4-embed.js"]');
      if (list && list.length) return list[list.length - 1];
    }
    return null;
  }

  function inferOriginFromScript(scriptEl) {
    if (typeof document === 'undefined') return '';
    var sc = resolveEmbedScriptEl(scriptEl);
    if (!sc || !sc.src) return '';
    try {
      return new URL(sc.src, typeof location !== 'undefined' ? location.href : 'https://localhost').origin;
    } catch (_) {
      return '';
    }
  }

  function extractShopifyContext() {
    var analytics = root.ShopifyAnalytics && root.ShopifyAnalytics.meta ? root.ShopifyAnalytics.meta : {};
    var product = analytics.product || {};
    var page = analytics.page || {};
    var sku = '';
    if (Array.isArray(product.variants) && product.variants.length > 0) {
      sku = String(product.variants[0].sku || product.variants[0].id || '');
    } else if (product.id) {
      sku = String(product.id);
    }
    return {
      sku: sku,
      productId: product.id ? String(product.id) : '',
      pageType: page.pageType ? String(page.pageType) : '',
      currency: analytics.currency ? String(analytics.currency) : 'USD'
    };
  }

  function normalizeConfig(config, scriptEl) {
    var sc = resolveEmbedScriptEl(scriptEl);
    var cfg = config || root.__ADSOS4_SHOPIFY_CONFIG__ || {};
    var origin = String(
      cfg.displayOrigin ||
      cfg.display_origin ||
      cfg.endpoint ||
      (sc && sc.getAttribute && (sc.getAttribute('data-endpoint') || sc.getAttribute('data-origin'))) ||
      inferOriginFromScript(sc) ||
      ''
    ).replace(/\/+$/, '');
    var sdkOrigin = String(
      cfg.sdkOrigin ||
      cfg.sdk_origin ||
      (sc && sc.getAttribute && (sc.getAttribute('data-sdk-origin') || sc.getAttribute('data-adsos-sdk-origin'))) ||
      inferOriginFromScript(sc) ||
      origin ||
      ''
    ).replace(/\/+$/, '');
    var proxyBase = String(cfg.proxyBase || cfg.proxy_base || (sc && sc.getAttribute && sc.getAttribute('data-proxy-base')) || '').replace(/\/+$/, '');
    var eventsOrigin = String(
      cfg.eventsOrigin ||
      cfg.events_origin ||
      (sc && sc.getAttribute && (sc.getAttribute('data-adsos-events-origin') || sc.getAttribute('data-events-origin'))) ||
      ''
    ).trim();
    var brandId = String(cfg.brandId || cfg.brand_id || (sc && sc.getAttribute && (sc.getAttribute('data-adsos-brand') || sc.getAttribute('data-brand'))) || '').trim();
    var siteId = String(cfg.siteId || cfg.site_id || (sc && sc.getAttribute && (sc.getAttribute('data-adsos-site') || sc.getAttribute('data-site'))) || '').trim();
    var zoneId = String(cfg.zoneId || cfg.zone_id || (sc && sc.getAttribute && (sc.getAttribute('data-adsos-zone') || sc.getAttribute('data-zone'))) || '').trim();
    var locale = String(cfg.locale || (sc && sc.getAttribute && (sc.getAttribute('data-adsos-locale') || sc.getAttribute('data-locale'))) || 'auto').trim();
    var presentation = String(cfg.presentation || (sc && sc.getAttribute && (sc.getAttribute('data-adsos-presentation') || sc.getAttribute('data-presentation'))) || '').trim();
    var cmpEnabled = cfg.cmp_enabled !== undefined ? Boolean(cfg.cmp_enabled) : (cfg.cmpEnabled !== undefined ? Boolean(cfg.cmpEnabled) : true);
    var cmpMode = String(cfg.cmp_mode || cfg.cmpMode || (sc && sc.getAttribute && sc.getAttribute('data-cmp')) || 'auto');
    var rawWaitMs = cfg.cmpWaitTimeoutMs !== undefined ? cfg.cmpWaitTimeoutMs : cfg.cmp_wait_timeout_ms;
    var cmpWaitTimeoutMs = typeof rawWaitMs === 'number' && rawWaitMs >= 0 ? rawWaitMs : 2000;
    return {
      displayOrigin: origin,
      sdkOrigin: sdkOrigin,
      eventsOrigin: eventsOrigin,
      publisherApiOrigin: String(cfg.publisherApiOrigin || cfg.publisher_api_origin || '').replace(/\/+$/, ''),
      proxyBase: proxyBase,
      antiAdblockProxy: Boolean(cfg.antiAdblockProxy !== false && proxyBase),
      brandId: brandId,
      siteId: siteId,
      zoneId: zoneId,
      locale: locale,
      format: String(cfg.format || (sc && sc.getAttribute && (sc.getAttribute('data-adsos-format') || sc.getAttribute('data-format'))) || '').trim(),
      presentation: presentation,
      slot: cfg.slot || '',
      sandbox: cfg.sandbox !== false,
      cmpEnabled: cmpEnabled,
      cmpMode: cmpMode,
      cmpWaitTimeoutMs: cmpWaitTimeoutMs,
      consent: cfg.consent,
      probeScriptUrl: String(cfg.probeScriptUrl || cfg.probe_script_url || (sc && sc.getAttribute && (sc.getAttribute('data-adsos-probe-script') || sc.getAttribute('data-probe-script'))) || '').trim(),
      lazyLoadMarginPx: Number(cfg.lazyLoadMarginPx || cfg.lazy_load_margin_px || (sc && sc.getAttribute && sc.getAttribute('data-adsos-lazy-margin')) || 0) || 0,
      maxAdsPerPage: Number(cfg.maxAdsPerPage || cfg.max_ads_per_page || (sc && sc.getAttribute && sc.getAttribute('data-adsos-max-ads-per-page')) || 0) || 0,
      ctx: extractShopifyContext()
    };
  }

  function initZones(norm, sdkBase) {
    if (!root.AdsOS || typeof root.AdsOS.init !== 'function') return;
    var cmpApi = root.AdsOSCMP || root.AdsosCMP;
    var consent = (cmpApi && typeof cmpApi.getConsent === 'function') ? cmpApi.getConsent() : norm.consent;
    var zoneNodes = typeof document !== 'undefined' && typeof document.querySelectorAll === 'function'
      ? document.querySelectorAll('[data-adsos-zone]')
      : [];
    var initialized = false;
    if (typeof document !== 'undefined' && typeof document.querySelectorAll === 'function' && typeof root.AdsOS.scanSlots === 'function') {
      var insNodes = document.querySelectorAll('ins.adsos-slot, ins[data-adsos-zone], ins[data-revive-zoneid]');
      if (insNodes && insNodes.length > 0) {
        initialized = true;
        var spcOpts = {
          endpoint: sdkBase,
          publisherApiOrigin: norm.publisherApiOrigin,
          siteId: norm.siteId,
          brandId: norm.brandId,
          locale: norm.locale,
          probeScriptUrl: norm.probeScriptUrl || undefined,
          renderOptions: { sandbox: norm.sandbox },
          consent: consent
        };
        if (norm.eventsOrigin) spcOpts.eventsOrigin = norm.eventsOrigin;
        void root.AdsOS.scanSlots(spcOpts);
        if (typeof root.AdsOS.observeInsSlots === 'function') {
          root.AdsOS.observeInsSlots(spcOpts);
        }
      }
    }
    for (var i = 0; i < zoneNodes.length; i++) {
      var node = zoneNodes[i];
      if (node.getAttribute && (node.getAttribute('data-adsos-mounted') === '1' || node.getAttribute('data-adsos-universal-mounted') === '1')) continue;
      var z = node.getAttribute('data-adsos-zone');
      if (!z) continue;
      if (typeof node.setAttribute === 'function') {
        node.setAttribute('data-adsos-mounted', '1');
      }
      initialized = true;
      var cfg = {
        endpoint: sdkBase,
        publisherApiOrigin: norm.publisherApiOrigin,
        zoneId: z,
        siteId: node.getAttribute('data-adsos-site') || node.getAttribute('data-site') || norm.siteId,
        locale: norm.locale,
        format: node.getAttribute('data-adsos-format') || norm.format,
        probeScriptUrl: node.getAttribute('data-adsos-probe-script') || node.getAttribute('data-probe-script') || norm.probeScriptUrl || undefined,
        renderOptions: { sandbox: norm.sandbox },
        slot: node,
        consent: consent
      };
      var pres = node.getAttribute('data-adsos-presentation') || node.getAttribute('data-presentation') || norm.presentation;
      if (pres) cfg.presentation = pres;
      var b = node.getAttribute('data-adsos-brand') || node.getAttribute('data-brand') || norm.brandId;
      if (b) cfg.brandId = b;
      var evOrig = node.getAttribute('data-adsos-events-origin') || node.getAttribute('data-events-origin') || norm.eventsOrigin;
      if (evOrig) cfg.eventsOrigin = evOrig;
      var lazyM = Number((node.getAttribute && node.getAttribute('data-adsos-lazy-margin')) || norm.lazyLoadMarginPx || 0) || 0;
      if (lazyM > 0) cfg.lazyLoadMarginPx = lazyM;
      var maxAds = Number((node.getAttribute && node.getAttribute('data-adsos-max-ads-per-page')) || norm.maxAdsPerPage || 0) || 0;
      if (maxAds > 0) cfg.maxAdsPerPage = maxAds;
      void root.AdsOS.init(cfg);
    }
    if (!initialized && norm.zoneId) {
      var singleCfg = {
        endpoint: sdkBase,
        publisherApiOrigin: norm.publisherApiOrigin,
        zoneId: norm.zoneId,
        siteId: norm.siteId,
        locale: norm.locale,
        format: norm.format,
        probeScriptUrl: norm.probeScriptUrl || undefined,
        renderOptions: { sandbox: norm.sandbox },
        slot: norm.slot || '[data-zone="' + norm.zoneId + '"],[data-adsos-zone="' + norm.zoneId + '"]',
        consent: consent
      };
      if (norm.presentation) singleCfg.presentation = norm.presentation;
      if (norm.brandId) singleCfg.brandId = norm.brandId;
      if (norm.eventsOrigin) singleCfg.eventsOrigin = norm.eventsOrigin;
      if (norm.lazyLoadMarginPx > 0) singleCfg.lazyLoadMarginPx = norm.lazyLoadMarginPx;
      if (norm.maxAdsPerPage > 0) singleCfg.maxAdsPerPage = norm.maxAdsPerPage;
      void root.AdsOS.init(singleCfg);
    }
  }

  function isConsentGrantedForTracking(raw) {
    if (!raw || typeof raw !== 'object') return false;
    var c = (raw.consent && typeof raw.consent === 'object') ? raw.consent : raw;
    if (!c || typeof c !== 'object') return false;
    if (c.denied === true || c.withdrawn === true || c.doNotSell === true || c.do_not_sell === true) return false;
    var v2 = c.consentModeV2 || c.consent_mode_v2;
    if (v2 && typeof v2 === 'object') {
      if (v2.ad_storage === 'denied' || v2.ad_personalization === 'denied') return false;
      if (v2.ad_storage === 'granted' && c.personalized !== false) return true;
    }
    if (c.decided === true && c.personalized === true) return true;
    if (c.gdprConsent === true && c.personalized !== false) return true;
    if (c.piplConsent === true && c.personalized !== false) return true;
    if (c.granted === true && c.personalized !== false) return true;
    return false;
  }

  function hasDecidedCmpConsent(raw) {
    if (!raw || typeof raw !== 'object') return false;
    var c = (raw.consent && typeof raw.consent === 'object') ? raw.consent : raw;
    if (!c || typeof c !== 'object') return false;
    return c.decided === true || c.denied === true || c.withdrawn === true || Boolean(c.consentModeV2 || c.consent_mode_v2);
  }

  function bootShopifyEmbed(config, scriptEl) {
    var norm = normalizeConfig(config, scriptEl);
    var endpoint = norm.displayOrigin;
    if (!endpoint) return;
    var sdkBase = norm.antiAdblockProxy && norm.proxyBase ? norm.proxyBase : endpoint;
    var scriptBase = norm.antiAdblockProxy && norm.proxyBase ? norm.proxyBase : (norm.sdkOrigin || sdkBase);
    var rtActivated = false;

    function activateRetargeting(consentPayload) {
      if (rtActivated || !isConsentGrantedForTracking(consentPayload)) return;
      rtActivated = true;
      loadScriptWithFallback(scriptBase + '/sdk/adsos-rt.js', sdkBase + '/sdk/adsos-rt.js', function () {
        if (!root.AdsOSRT) return;
        var rtCfg = {
          endpoint: sdkBase,
          autoPageView: true
        };
        if (norm.brandId) rtCfg.brandId = norm.brandId;
        var px = root.AdsOSRT.init(rtCfg);
        if (norm.ctx.sku && (norm.ctx.pageType === 'product' || norm.ctx.productId)) {
          void px.trackProductView(norm.ctx.sku, { currency: norm.ctx.currency });
        }
        if (typeof document !== 'undefined') {
          document.addEventListener('submit', function (ev) {
            var form = ev.target;
            if (!form || !form.getAttribute) return;
            var action = String(form.getAttribute('action') || '');
            if (action.indexOf('/cart/add') !== -1) {
              void px.trackAddToCart(norm.ctx.sku || norm.ctx.productId || 'cart_item', { currency: norm.ctx.currency, beacon: true });
            }
          });
        }
      });
    }

    function onConsentEvent(ev) {
      if (ev && ev.detail) activateRetargeting(ev.detail);
    }
    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      document.addEventListener('adsos:cmp:updated', onConsentEvent);
      document.addEventListener('adsos:consent', onConsentEvent);
    }

    var preCmp = root.AdsOSCMP || root.AdsosCMP;
    var preConsent = (config && config.consent) || (preCmp && typeof preCmp.getConsent === 'function' ? preCmp.getConsent() : null);
    var zonesStarted = false;
    var adsReady = Boolean(root.AdsOS && typeof root.AdsOS.init === 'function');
    var cmpActive = Boolean(norm.cmpEnabled && !isCmpModeOff(norm.cmpMode));
    var needCmpWait = Boolean(!hasDecidedCmpConsent(preConsent) && !preCmp && cmpActive);
    var cmpReady = !needCmpWait;
    var cmpTimer = null;

    function maybeStartZones() {
      if (zonesStarted || !adsReady || !cmpReady) return;
      zonesStarted = true;
      initZones(norm, sdkBase);
    }

    function finishCmpReady() {
      if (cmpTimer) {
        clearTimeout(cmpTimer);
        cmpTimer = null;
      }
      cmpReady = true;
      maybeStartZones();
    }

    if (hasDecidedCmpConsent(preConsent)) {
      activateRetargeting(preConsent);
    } else if (preCmp && cmpActive) {
      if (typeof preCmp.init === 'function') {
        preCmp.init({
          endpoint: sdkBase,
          brandId: norm.brandId,
          siteId: norm.siteId,
          zoneId: norm.zoneId,
          locale: norm.locale,
          autoOpen: norm.cmpMode === 'modal'
        });
      }
      var preCur = typeof preCmp.getConsent === 'function' ? preCmp.getConsent() : null;
      if (hasDecidedCmpConsent(preCur)) activateRetargeting(preCur);
    } else if (needCmpWait) {
      if (typeof setTimeout === 'function') {
        cmpTimer = setTimeout(finishCmpReady, norm.cmpWaitTimeoutMs);
      }
      loadScriptWithFallback(
        scriptBase + '/sdk/adsos-cmp.js',
        sdkBase + '/sdk/adsos-cmp.js',
        function () {
          var cmpApi = root.AdsOSCMP || root.AdsosCMP;
          if (cmpApi && typeof cmpApi.init === 'function') {
            cmpApi.init({
              endpoint: sdkBase,
              brandId: norm.brandId,
              siteId: norm.siteId,
              zoneId: norm.zoneId,
              locale: norm.locale,
              autoOpen: norm.cmpMode === 'modal'
            });
            var cur = typeof cmpApi.getConsent === 'function' ? cmpApi.getConsent() : null;
            if (hasDecidedCmpConsent(cur)) activateRetargeting(cur);
          }
          finishCmpReady();
        },
        finishCmpReady
      );
    }

    if (adsReady) {
      maybeStartZones();
    } else {
      loadScriptWithFallback(scriptBase + '/sdk/adsos.js', sdkBase + '/sdk/adsos.js', function () {
        adsReady = true;
        maybeStartZones();
      });
    }
  }

  var api = {
    ALLOWED_PROXY_PATHS: ALLOWED_PROXY_PATHS,
    boot: bootShopifyEmbed,
    normalizeConfig: normalizeConfig,
    extractShopifyContext: extractShopifyContext
  };
  root.AdsOS4Shopify = api;
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }

  var autoScriptEl = resolveEmbedScriptEl(bootScriptEl);
  var hasDomZones = Boolean(
    autoScriptEl &&
    autoScriptEl.src &&
    typeof document !== 'undefined' &&
    typeof document.querySelector === 'function' &&
    document.querySelector('[data-adsos-zone], ins.adsos-slot, ins[data-revive-zoneid]')
  );
  if (
    root.__ADSOS4_SHOPIFY_CONFIG__ ||
    hasDomZones ||
    (autoScriptEl && autoScriptEl.getAttribute && (
      autoScriptEl.getAttribute('data-zone') ||
      autoScriptEl.getAttribute('data-adsos-zone') ||
      autoScriptEl.getAttribute('data-site') ||
      autoScriptEl.getAttribute('data-adsos-site') ||
      autoScriptEl.getAttribute('data-endpoint') ||
      autoScriptEl.getAttribute('data-origin')
    ))
  ) {
    if (typeof document !== 'undefined' && document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', function () { bootShopifyEmbed(undefined, autoScriptEl); });
    } else {
      bootShopifyEmbed(undefined, autoScriptEl);
    }
  }
})(typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : this);
