/* AdsOS 4.0 Universal 1-Line Drop-In Snippet — MIT License
 * Usage:
 *   <script async src="https://{display_origin}/sdk/adsos4-universal.js"
 *     data-site="s1" data-zone="z1"
 *     data-cmp="auto" data-locale="auto"></script>
 */
(function (root) {
  'use strict';

  function inferOrigin(srcUrl) {
    try {
      if (srcUrl) return new URL(srcUrl, typeof location !== 'undefined' ? location.href : 'https://localhost').origin;
    } catch (_) {}
    return typeof location !== 'undefined' ? location.origin : '';
  }

  function inferEndpoint(srcUrl) {
    var locOrigin = (typeof location !== 'undefined' && location.origin && location.origin !== 'null') ? location.origin : '';
    if (!srcUrl) return locOrigin;
    var raw = String(srcUrl).trim();
    if (!raw) return locOrigin;
    var isAbs = /^https?:\/\//i.test(raw);
    var originPart = '';
    var pathPart = '';
    var queryPart = '';
    try {
      if (isAbs) {
        var absUrl = new URL(raw);
        originPart = absUrl.origin;
        pathPart = absUrl.pathname || '';
        queryPart = absUrl.search ? absUrl.search.slice(1) : '';
      } else if (typeof location !== 'undefined' && location.href && locOrigin) {
        var relUrl = new URL(raw, location.href);
        originPart = relUrl.origin;
        pathPart = relUrl.pathname || '';
        queryPart = relUrl.search ? relUrl.search.slice(1) : '';
      } else {
        var hashIdx = raw.indexOf('#');
        var noHash = hashIdx >= 0 ? raw.slice(0, hashIdx) : raw;
        var qIdx = noHash.indexOf('?');
        pathPart = qIdx >= 0 ? noHash.slice(0, qIdx) : noHash;
        queryPart = qIdx >= 0 ? noHash.slice(qIdx + 1) : '';
      }
    } catch (_) {
      return locOrigin;
    }
    if (queryPart && /(?:^|&)path(?:=|$|&)/.test(queryPart)) {
      var parts = queryPart.split('&').filter(function (p) {
        return p && p !== 'path' && p.indexOf('path=') !== 0;
      });
      parts.push('path=');
      return originPart + pathPart + '?' + parts.join('&');
    }
    var prefix = pathPart;
    var sdkIdx = prefix.lastIndexOf('/sdk/');
    if (sdkIdx >= 0) {
      prefix = prefix.slice(0, sdkIdx);
    } else if (prefix.slice(-('/adsos4-universal.js'.length)) === '/adsos4-universal.js') {
      prefix = prefix.slice(0, prefix.length - '/adsos4-universal.js'.length);
    }
    return (originPart + prefix).replace(/\/+$/, '');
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

  function parseQueryParams(srcUrl) {
    var out = {};
    try {
      if (!srcUrl) return out;
      var u = new URL(srcUrl, typeof location !== 'undefined' ? location.href : 'https://localhost');
      u.searchParams.forEach(function (v, k) {
        out[k] = v;
      });
    } catch (_) {}
    return out;
  }

  function loadScript(src, cb, sri) {
    if (typeof document === 'undefined') return cb && cb();
    var s = document.createElement('script');
    s.async = true;
    s.src = src;
    if (sri) {
      s.integrity = String(sri);
      s.crossOrigin = 'anonymous';
    }
    s.onload = function () { cb && cb(); };
    s.onerror = function () { cb && cb(new Error('Failed to load ' + src)); };
    (document.head || document.documentElement).appendChild(s);
  }

  function loadScriptWithFallback(primarySrc, fallbackSrc, cb, primarySri) {
    loadScript(primarySrc, function (err) {
      if (err && fallbackSrc && fallbackSrc !== primarySrc) {
        loadScript(fallbackSrc, cb);
        return;
      }
      if (cb) cb(err);
    }, primarySri);
  }

  function isCmpDisabled(mode) {
    var m = String(mode || '').toLowerCase().trim();
    return m === 'off' || m === 'none' || m === 'false' || m === '0' || m === 'disabled';
  }

  function mountConfig(cfg) {
    var rawEndpoint = cfg.endpoint || inferEndpoint(cfg.src) || '';
    var origin = rawEndpoint.indexOf('?') >= 0 ? String(rawEndpoint).trim() : String(rawEndpoint).replace(/\/+$/, '');
    var rawSdkEndpoint = cfg.sdkOrigin || cfg.sdk_origin || (cfg.src ? inferEndpoint(cfg.src) : '') || origin;
    var sdkOrigin = rawSdkEndpoint.indexOf('?') >= 0 ? String(rawSdkEndpoint).trim() : String(rawSdkEndpoint).replace(/\/+$/, '');
    var explicitSdkUrl = String(cfg.sdkUrl || cfg.sdk_url || '').trim();
    var explicitSdkSri = String(cfg.sdkSri || cfg.sdk_sri || '').trim();
    var eventsOrigin = String(cfg.eventsOrigin || cfg.events_origin || '').trim();
    var probeScriptUrl = String(cfg.probeScriptUrl || cfg.probe_script || '').trim();
    var brandId = cfg.brandId || '';
    var siteId = cfg.siteId || '';
    var zoneId = cfg.zoneId || '';
    var companionGroup = String(cfg.companionGroup || cfg.companion_group || '').trim();
    var presentation = String(cfg.presentation || '').trim();
    var cmpMode = cfg.cmp || 'auto';
    var locale = cfg.locale || 'auto';

    function isNodeInHead(node) {
      if (!node) return false;
      var parent = node.parentNode;
      var parentTag = parent && parent.tagName ? String(parent.tagName).toUpperCase() : '';
      if (parentTag === 'HEAD' || parentTag === 'HTML') return true;
      if (typeof document !== 'undefined' && document.head) {
        if (node === document.head || parent === document.head) return true;
        if (typeof document.head.contains === 'function' && document.head.contains(node)) return true;
      }
      var cur = parent;
      while (cur) {
        if (typeof document !== 'undefined' && document.head && cur === document.head) return true;
        if (cur.tagName && String(cur.tagName).toUpperCase() === 'HEAD') return true;
        cur = cur.parentNode;
      }
      return false;
    }

    function createFallbackSlot() {
      var slot = document.createElement('div');
      slot.className = 'adsos4-universal-slot';
      slot.setAttribute('data-adsos-zone', zoneId);
      if (eventsOrigin) slot.setAttribute('data-adsos-events-origin', eventsOrigin);
      if (probeScriptUrl) slot.setAttribute('data-probe-script', probeScriptUrl);
      if (presentation) slot.setAttribute('data-adsos-presentation', presentation);
      return slot;
    }

    var waitingDomReady = false;
    function startSDK() {
      var adsosApi = root.AdsOS || (root.AdsOSSdk && root.AdsOSSdk.AdsOS);
      if (!adsosApi || typeof adsosApi.init !== 'function') return;
      if (typeof document === 'undefined') return;

      var scriptInHead = isNodeInHead(cfg.scriptEl);
      var hasInlineAutoSlotZone = Boolean(zoneId && !cfg.container && cfg.scriptEl && cfg.scriptEl.parentNode && !scriptInHead);

      if (scriptInHead && !cfg.container && !document.body && document.readyState === 'loading' && typeof document.addEventListener === 'function') {
        if (!waitingDomReady) {
          waitingDomReady = true;
          document.addEventListener('DOMContentLoaded', function onDomReady() {
            if (typeof document.removeEventListener === 'function') {
              document.removeEventListener('DOMContentLoaded', onDomReady);
            }
            startSDK();
          });
        }
        return [];
      }

      var cmpRef = root.AdsOSCMP || root.AdsosCMP;
      var consent = cmpRef && typeof cmpRef.getConsent === 'function' ? cmpRef.getConsent() : cfg.consent;
      var targets = [];
      var seenEls = [];
      var hasAnyVisibleBodyZoneSlot = false;
      function pushTarget(el, z, s, b, loc, evOrigin, pScript, pres) {
        if (!el || !z) return;
        for (var k = 0; k < seenEls.length; k++) {
          if (seenEls[k] === el) return;
        }
        seenEls.push(el);
        targets.push({
          el: el,
          zone: z,
          site: s || siteId,
          brand: b || brandId,
          locale: loc || locale,
          eventsOrigin: evOrigin || eventsOrigin,
          probeScriptUrl: pScript || probeScriptUrl,
          presentation: pres || presentation,
          sizeMode: el.getAttribute ? (el.getAttribute('data-adsos-size-mode') || el.getAttribute('data-size-mode') || cfg.sizeMode || '') : (cfg.sizeMode || ''),
          allowedSizes: el.getAttribute ? (el.getAttribute('data-adsos-allowed-sizes') || el.getAttribute('data-allowed-sizes') || cfg.allowedSizes || '') : (cfg.allowedSizes || ''),
          lazyLoadMarginPx: el.getAttribute && el.getAttribute('data-adsos-lazy-margin') ? parseInt(el.getAttribute('data-adsos-lazy-margin'), 10) || 0 : (cfg.lazyLoadMarginPx || 0),
          maxAdsPerPage: el.getAttribute && el.getAttribute('data-adsos-max-ads-per-page') ? parseInt(el.getAttribute('data-adsos-max-ads-per-page'), 10) || 0 : (cfg.maxAdsPerPage || 0),
          companionGroup: (el.getAttribute && (el.getAttribute('data-adsos-companion-group') || el.getAttribute('data-companion-group'))) || cfg.companionGroup || '',
          stylePreset: (el.getAttribute && el.getAttribute('data-adsos-style-preset')) || cfg.stylePreset || ''
        });
      }

      function scanExplicitZoneElements() {
        if (typeof document.querySelectorAll !== 'function') return;
        // Two-step priority slot resolution: [data-adsos-slot] first, then unclaimed :not(script)[data-adsos-zone].
        var orderedNodes = [];
        var slotFirst = document.querySelectorAll('[data-adsos-slot]');
        for (var sf = 0; sf < slotFirst.length; sf++) orderedNodes.push(slotFirst[sf]);
        var autoEls = document.querySelectorAll('[data-adsos-zone]');
        for (var ae = 0; ae < autoEls.length; ae++) orderedNodes.push(autoEls[ae]);
        for (var i = 0; i < orderedNodes.length; i++) {
          var node = orderedNodes[i];
          if (!node || isNodeInHead(node)) continue;
          var upperTag = node.tagName ? String(node.tagName).toUpperCase() : '';
          if (upperTag === 'SCRIPT') continue;
          // P1-20: <ins> slots are exclusively batched via AdsOS.scanSlots() Auto-SPC (never double-mounted via AdsOS.init!).
          if (upperTag === 'INS' && typeof adsosApi.scanSlots === 'function') continue;
          var nodeZone = node.getAttribute && (node.getAttribute('data-adsos-zone') || node.getAttribute('data-zone'));
          if (!nodeZone) continue;
          hasAnyVisibleBodyZoneSlot = true;
          var mState = String((node.getAttribute && node.getAttribute('data-adsos-mount-state')) || '').toLowerCase();
          if (node.getAttribute && node.getAttribute('data-adsos-mounted') === '1' && mState !== 'retryable_error') continue;
          if (mState === 'loading') continue;
          if (node.getAttribute && node.getAttribute('data-adsos-universal-mounted') === '1' && mState !== 'retryable_error') continue;
          pushTarget(
            node,
            nodeZone,
            node.getAttribute('data-adsos-site') || node.getAttribute('data-site') || siteId,
            node.getAttribute('data-adsos-brand') || node.getAttribute('data-brand') || brandId,
            node.getAttribute('data-adsos-locale') || locale,
            node.getAttribute('data-adsos-events-origin') || node.getAttribute('data-events-origin') || eventsOrigin,
            node.getAttribute('data-adsos-probe') || node.getAttribute('data-adsos-probe-script') || node.getAttribute('data-probe-script') || probeScriptUrl,
            node.getAttribute('data-adsos-presentation') || node.getAttribute('data-presentation') || node.getAttribute('data-adsos-format') || node.getAttribute('data-format') || presentation
          );
        }
      }

      if (cfg.container) {
        var el = typeof cfg.container === 'string' ? document.querySelector(cfg.container) : cfg.container;
        if (el && zoneId) pushTarget(el, zoneId, siteId, brandId, locale, eventsOrigin, probeScriptUrl, presentation);
      }
      if (!hasInlineAutoSlotZone) {
        scanExplicitZoneElements();
      }
      var insSlots = (!hasInlineAutoSlotZone && typeof document.querySelectorAll === 'function' && typeof adsosApi.scanSlots === 'function')
        ? document.querySelectorAll('ins.adsos-slot, ins[data-adsos-zone], ins[data-revive-zoneid]')
        : null;
      var hasVisibleInsSlots = false;
      if (insSlots && insSlots.length > 0) {
        for (var ii = 0; ii < insSlots.length; ii++) {
          if (insSlots[ii] && !isNodeInHead(insSlots[ii])) {
            hasVisibleInsSlots = true;
            break;
          }
        }
      }
      if (targets.length === 0 && hasInlineAutoSlotZone) {
        var prevEl = cfg.scriptEl.previousElementSibling;
        if (
          prevEl &&
          !isNodeInHead(prevEl) &&
          prevEl.getAttribute &&
          prevEl.getAttribute('data-adsos-zone') === zoneId &&
          prevEl.getAttribute('data-adsos-universal-mounted') !== '1' &&
          prevEl.getAttribute('data-adsos-mounted') !== '1'
        ) {
          pushTarget(
            prevEl,
            prevEl.getAttribute('data-adsos-zone'),
            prevEl.getAttribute('data-adsos-site') || siteId,
            prevEl.getAttribute('data-adsos-brand') || brandId,
            prevEl.getAttribute('data-adsos-locale') || locale,
            prevEl.getAttribute('data-adsos-events-origin') || prevEl.getAttribute('data-events-origin') || eventsOrigin,
            prevEl.getAttribute('data-adsos-probe-script') || prevEl.getAttribute('data-probe-script') || probeScriptUrl,
            prevEl.getAttribute('data-adsos-presentation') || prevEl.getAttribute('data-presentation') || prevEl.getAttribute('data-adsos-format') || prevEl.getAttribute('data-format') || presentation
          );
        } else {
          var slot = createFallbackSlot();
          cfg.scriptEl.parentNode.insertBefore(slot, cfg.scriptEl.nextSibling);
          pushTarget(slot, zoneId, siteId, brandId, locale, eventsOrigin, probeScriptUrl, presentation);
        }
      }
      if (targets.length === 0 && !hasAnyVisibleBodyZoneSlot && !hasVisibleInsSlots && scriptInHead && zoneId) {
        if (document.body && typeof document.body.appendChild === 'function') {
          var bodySlot = createFallbackSlot();
          document.body.appendChild(bodySlot);
          pushTarget(bodySlot, zoneId, siteId, brandId, locale, eventsOrigin, probeScriptUrl, presentation);
        } else if (!document.body && typeof document.addEventListener === 'function' && !waitingDomReady) {
          waitingDomReady = true;
          document.addEventListener('DOMContentLoaded', function onBodyReady() {
            if (typeof document.removeEventListener === 'function') {
              document.removeEventListener('DOMContentLoaded', onBodyReady);
            }
            startSDK();
          });
          return [];
        }
      }
      if (targets.length === 0) {
        scanExplicitZoneElements();
      }

      var promises = [];
      if (hasVisibleInsSlots) {
        var scanOpts = { endpoint: origin, siteId: siteId, brandId: brandId, locale: locale, consent: consent };
        if (eventsOrigin) scanOpts.eventsOrigin = eventsOrigin;
        if (probeScriptUrl) scanOpts.probeScriptUrl = probeScriptUrl;
        promises.push(adsosApi.scanSlots(scanOpts));
        if (typeof adsosApi.observeInsSlots === 'function') {
          adsosApi.observeInsSlots(scanOpts);
        }
      }
      targets.forEach(function (t) {
        var curState = String((t.el && t.el.getAttribute && t.el.getAttribute('data-adsos-mount-state')) || '').toLowerCase();
        if (t.el && t.el.getAttribute && (t.el.getAttribute('data-adsos-mounted') === '1' || curState === 'loading' || curState === 'mounted')) return;
        if (t.el && typeof t.el.setAttribute === 'function') {
          t.el.setAttribute('data-adsos-universal-mounted', '1');
        }
        var initCfg = {
          endpoint: origin,
          siteId: t.site,
          zoneId: t.zone,
          companionGroup: t.companionGroup || undefined,
          stylePreset: t.stylePreset || undefined,
          locale: t.locale,
          consent: consent,
          slot: t.el
        };
        if (t.brand) initCfg.brandId = t.brand;
        if (t.eventsOrigin) initCfg.eventsOrigin = t.eventsOrigin;
        if (t.probeScriptUrl) initCfg.probeScriptUrl = t.probeScriptUrl;
        if (t.presentation) initCfg.presentation = t.presentation;
        if (t.sizeMode) initCfg.sizeMode = t.sizeMode;
        if (t.allowedSizes) {
          initCfg.allowedSizes = String(t.allowedSizes).split(',').map(function (s) { return s.trim(); }).filter(Boolean);
        }
        if (t.lazyLoadMarginPx > 0) initCfg.lazyLoadMarginPx = t.lazyLoadMarginPx;
        if (t.maxAdsPerPage > 0) initCfg.maxAdsPerPage = t.maxAdsPerPage;
        if (cfg.sdkConfig && typeof cfg.sdkConfig === 'object') initCfg.sdkConfig = cfg.sdkConfig;
        promises.push(adsosApi.init(initCfg));
      });
      return promises;
    }

    function ensureCMPAndStart() {
      var cmpRef = root.AdsOSCMP || root.AdsosCMP;
      var cmpInitOpts = { endpoint: origin, brandId: brandId, siteId: siteId, zoneId: zoneId, locale: locale, autoOpen: cmpMode === 'modal' };
      if (!isCmpDisabled(cmpMode) && !cmpRef && (sdkOrigin || origin)) {
        loadScriptWithFallback(
          buildEndpointUrl(sdkOrigin || origin, '/sdk/adsos-cmp.js'),
          origin && sdkOrigin !== origin ? buildEndpointUrl(origin, '/sdk/adsos-cmp.js') : '',
          function () {
            var loadedCmp = root.AdsOSCMP || root.AdsosCMP;
            if (loadedCmp && typeof loadedCmp.init === 'function') {
              loadedCmp.init(cmpInitOpts);
            }
            startSDK();
          }
        );
        return;
      }
      if (!isCmpDisabled(cmpMode) && cmpRef && typeof cmpRef.init === 'function') {
        cmpRef.init(cmpInitOpts);
      }
      startSDK();
    }

    var hasAdsOS = Boolean(root.AdsOS || (root.AdsOSSdk && root.AdsOSSdk.AdsOS));
    if (!hasAdsOS && (explicitSdkUrl || sdkOrigin || origin)) {
      var primarySdkSrc = explicitSdkUrl || buildEndpointUrl(sdkOrigin || origin, '/sdk/adsos.js');
      var fallbackSdkSrc = origin && primarySdkSrc !== buildEndpointUrl(origin, '/sdk/adsos.js')
        ? buildEndpointUrl(origin, '/sdk/adsos.js')
        : '';
      loadScriptWithFallback(
        primarySdkSrc,
        fallbackSdkSrc,
        ensureCMPAndStart,
        explicitSdkUrl ? explicitSdkSri : ''
      );
    } else {
      ensureCMPAndStart();
    }
  }

  // STY-04: Capture document.currentScript SYNCHRONOUSLY while executing (not inside DOMContentLoaded),
  // so multiple universal <script> tags on one page each render their own zone cleanly.
  var capturedCurrentScript = (typeof document !== 'undefined' && document.currentScript) ? document.currentScript : null;

  function bootFromScript(scriptEl) {
    if (typeof document === 'undefined') return;
    var el = scriptEl || capturedCurrentScript || document.currentScript;
    if (!el) {
      var list = document.querySelectorAll('script[src*="adsos4-universal.js"]');
      el = list.length ? list[list.length - 1] : null;
    }
    if (!el) return;
    var src = el.getAttribute('src') || el.src || '';
    var qp = parseQueryParams(src);
    mountConfig({
      scriptEl: el,
      src: src,
      endpoint: el.getAttribute('data-adsos-endpoint') || el.getAttribute('data-endpoint') || el.getAttribute('data-origin') || qp.endpoint || '',
      sdkOrigin: el.getAttribute('data-adsos-sdk-origin') || el.getAttribute('data-sdk-origin') || qp.sdk_origin || qp.sdkOrigin || '',
      sdkUrl: el.getAttribute('data-adsos-sdk-url') || el.getAttribute('data-sdk-url') || qp.sdk_url || qp.sdkUrl || '',
      sdkSri: el.getAttribute('data-adsos-sdk-sri') || el.getAttribute('data-sdk-sri') || qp.sdk_sri || qp.sdkSri || '',
      eventsOrigin: el.getAttribute('data-adsos-events-origin') || el.getAttribute('data-events-origin') || qp.events_origin || qp.eventsOrigin || '',
      probeScriptUrl: el.getAttribute('data-adsos-probe') || el.getAttribute('data-adsos-probe-script') || el.getAttribute('data-probe-script') || qp.probe_script || qp.probeScriptUrl || '',
      brandId: el.getAttribute('data-adsos-brand') || el.getAttribute('data-brand') || el.getAttribute('data-brand-id') || qp.brand || qp.brand_id || '',
      siteId: el.getAttribute('data-adsos-site') || el.getAttribute('data-site') || el.getAttribute('data-site-id') || qp.site || qp.site_id || '',
      zoneId: el.getAttribute('data-adsos-zone') || el.getAttribute('data-zone') || el.getAttribute('data-zone-id') || qp.zone || qp.zone_id || '',
      companionGroup: el.getAttribute('data-adsos-companion-group') || el.getAttribute('data-companion-group') || qp.companion_group || '',
      presentation: el.getAttribute('data-adsos-presentation') || el.getAttribute('data-presentation') || el.getAttribute('data-adsos-format') || el.getAttribute('data-format') || qp.presentation || qp.format || '',
      sizeMode: el.getAttribute('data-adsos-size-mode') || el.getAttribute('data-size-mode') || qp.size_mode || '',
      allowedSizes: el.getAttribute('data-adsos-allowed-sizes') || el.getAttribute('data-allowed-sizes') || qp.allowed_sizes || '',
      cmp: el.getAttribute('data-cmp') || qp.cmp || 'auto',
      locale: el.getAttribute('data-adsos-locale') || el.getAttribute('data-locale') || qp.locale || 'auto',
      container: el.getAttribute('data-container') || '',
      lazyLoadMarginPx: parseInt(el.getAttribute('data-adsos-lazy-margin') || qp.lazy_margin || '0', 10) || 0,
      maxAdsPerPage: parseInt(el.getAttribute('data-adsos-max-ads-per-page') || qp.max_ads_per_page || '0', 10) || 0
    });
  }

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', function () {
        bootFromScript(capturedCurrentScript);
      });
    } else {
      bootFromScript(capturedCurrentScript);
    }
  }

  var universal = { mountConfig: mountConfig, inferOrigin: inferOrigin, inferEndpoint: inferEndpoint, buildEndpointUrl: buildEndpointUrl };
  if (typeof root !== 'undefined') root.AdsosUniversal = universal;
  if (typeof module !== 'undefined' && module.exports) module.exports = universal;
})(typeof window !== 'undefined' ? window : globalThis);
