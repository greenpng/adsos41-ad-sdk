/* AdsOS 4.0 Prebid.js Multi-Format Bid Adapter — supports banner, native, video + GPP/CCPA/GPC + schain + currency. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    var api = factory();
    root.adsosPrebidAdapter = api.adsosBidAdapter;
    if (root.pbjs && typeof root.pbjs.registerBidAdapter === 'function') {
      root.pbjs.registerBidAdapter(api.adsosBidAdapter, 'adsos');
    } else if (root.pbjs && Array.isArray(root.pbjs.que)) {
      root.pbjs.que.push(function () {
        if (root.pbjs && typeof root.pbjs.registerBidAdapter === 'function') {
          root.pbjs.registerBidAdapter(api.adsosBidAdapter, 'adsos');
        }
      });
    }
  }
})(typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : this, function () {
  'use strict';

  function isSecurePlatformEndpoint(ep) {
    if (typeof ep !== 'string') return false;
    var s = ep.trim();
    if (s.indexOf('https://') === 0) return true;
    if (s.indexOf('http://') === 0) {
      try {
        var u = new URL(s);
        var host = String(u.hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
        return host === 'localhost' || host === '127.0.0.1' || host === '::1';
      } catch (_) {
        return false;
      }
    }
    return false;
  }

  function isBidRequestValid(bid) {
    var p = bid && bid.params;
    var siteId = p && (p.siteId || p.site_id);
    var zoneId = p && (p.zoneId || p.zone_id);
    return Boolean(
      p &&
        isSecurePlatformEndpoint(p.endpoint) &&
        typeof siteId === 'string' &&
        siteId !== '' &&
        typeof zoneId === 'string' &&
        zoneId !== ''
    );
  }

  function extractSizes(bid) {
    if (bid.mediaTypes && bid.mediaTypes.banner && Array.isArray(bid.mediaTypes.banner.sizes)) {
      return bid.mediaTypes.banner.sizes;
    }
    if (bid.mediaTypes && bid.mediaTypes.video && Array.isArray(bid.mediaTypes.video.playerSize)) {
      var ps = bid.mediaTypes.video.playerSize;
      return Array.isArray(ps[0]) ? ps : [ps];
    }
    if (Array.isArray(bid.sizes)) {
      return bid.sizes;
    }
    return [];
  }

  function detectMediaType(bid) {
    if (bid.mediaTypes) {
      if (bid.mediaTypes.video) return 'video';
      if (bid.mediaTypes.native) return 'native';
      if (bid.mediaTypes.banner) return 'banner';
    }
    return 'banner';
  }

  function buildRequests(validBidRequests, bidderRequest) {
    if (!Array.isArray(validBidRequests) || validBidRequests.length === 0) return null;
    var first = validBidRequests[0].params;
    var base = String(first.endpoint).replace(/\/$/, '');
    var url = base.indexOf('/v1/prebid/bid') >= 0 ? base : base + '/v1/prebid/bid';
    var br = bidderRequest || {};
    var ortb2 = br.ortb2 || {};
    var currency =
      first.currency ||
      (Array.isArray(ortb2.cur) && ortb2.cur[0]) ||
      'USD';
    var schain =
      validBidRequests[0].schain ||
      (ortb2.source && ortb2.source.ext && ortb2.source.ext.schain) ||
      undefined;
    var navGpc = typeof navigator !== 'undefined' && navigator.globalPrivacyControl === true;
    var ortbGpc = Boolean(ortb2.regs && ortb2.regs.ext && Number(ortb2.regs.ext.gpc) === 1);
    var brandId = String(first.brandId || first.brand_id || '').trim();
    var siteId = String(first.siteId || first.site_id || '').trim();
    var probeSessionId = String(first.probeSessionId || first.probe_session_id || br.probeSessionId || br.probe_session_id || (first.probe && (first.probe.probe_session_id || first.probe.probeSessionId)) || '').trim();
    var sealedEvidence = String(first.sealedEvidence || first.sealed_evidence || br.sealedEvidence || br.sealed_evidence || (first.probe && (first.probe.sealed_evidence || first.probe.sealedEvidence)) || '').trim();
    var coppa = Boolean(
      (ortb2.regs && (Number(ortb2.regs.coppa) === 1 || ortb2.regs.coppa === true)) ||
      first.coppa === true ||
      first.coppaChildDirected === true ||
      first.coppa_child_directed === true
    );
    var cmpGlobal = typeof globalThis !== 'undefined' ? (globalThis.AdsOSCMP || globalThis.AdsosCMP || null) : null;
    var cmpConsent = cmpGlobal && typeof cmpGlobal.getConsent === 'function' ? cmpGlobal.getConsent() : null;

    var payload = {
      siteId: siteId,
      site_id: siteId,
      publisherId: first.publisherId || first.publisher_id || '',
      pageUrl: (br.refererInfo && br.refererInfo.page) || (typeof location !== 'undefined' ? location.href : ''),
      currency: String(currency).toUpperCase(),
      bids: validBidRequests.map(function (b) {
        var mt = detectMediaType(b);
        var zId = String(b.params.zoneId || b.params.zone_id || '').trim();
        return {
          bidId: b.bidId,
          zoneId: zId,
          zone_id: zId,
          sizes: extractSizes(b),
          bidFloor: typeof b.params.bidFloor === 'number' ? b.params.bidFloor : 0,
          bidFloorCurrency: (b.params.bidFloorCurrency || currency || 'USD').toUpperCase(),
          mediaType: mt,
          mediaTypes: b.mediaTypes || undefined,
        };
      }),
    };
    if (brandId) {
      payload.brand_id = brandId;
    }
    if (probeSessionId) {
      payload.probe_session_id = probeSessionId;
    }
    if (sealedEvidence) {
      payload.sealed_evidence = sealedEvidence;
    }
    if (br.gdprConsent && (br.gdprConsent.gdprApplies === true || br.gdprConsent.consentString)) {
      payload.gdprConsent = {
        gdprApplies: Boolean(br.gdprConsent.gdprApplies),
        consentString: br.gdprConsent.consentString || '',
      };
    } else if (cmpConsent && (cmpConsent.region === 'GDPR' || cmpConsent.tcf)) {
      payload.gdprConsent = {
        gdprApplies: cmpConsent.region === 'GDPR',
        consentString: cmpConsent.tcf || '',
      };
    }
    if (br.uspConsent) {
      payload.uspConsent = String(br.uspConsent);
    } else if (cmpConsent && cmpConsent.ccpa) {
      payload.uspConsent = String(cmpConsent.ccpa);
    }
    if (br.gppConsent && (br.gppConsent.gppString || Array.isArray(br.gppConsent.applicableSections))) {
      payload.gppString = br.gppConsent.gppString || '';
      if (Array.isArray(br.gppConsent.applicableSections)) {
        payload.gppSid = br.gppConsent.applicableSections.slice();
      }
    } else if (cmpConsent && (cmpConsent.gpp || cmpConsent.gppSid)) {
      payload.gppString = cmpConsent.gpp || '';
      if (cmpConsent.gppSid) {
        payload.gppSid = String(cmpConsent.gppSid).split(',').map(Number).filter(function (n) { return !isNaN(n); });
      }
    }
    if (navGpc || ortbGpc || (cmpConsent && cmpConsent.gpc)) {
      payload.gpc = true;
    }
    if (coppa) {
      payload.coppaChildDirected = true;
    }
    if (typeof first.visitorAge === 'number' && first.visitorAge > 0) {
      payload.visitorAge = Math.floor(first.visitorAge);
    }
    if (first.piplConsent !== undefined || (cmpConsent && cmpConsent.piplConsent !== undefined)) {
      payload.piplConsent = first.piplConsent !== undefined ? Boolean(first.piplConsent) : Boolean(cmpConsent.piplConsent);
    }
    if (first.piplCrossBorderConsent !== undefined || (cmpConsent && cmpConsent.piplCrossBorderConsent !== undefined)) {
      payload.piplCrossBorderConsent = first.piplCrossBorderConsent !== undefined ? Boolean(first.piplCrossBorderConsent) : Boolean(cmpConsent.piplCrossBorderConsent);
    }
    if (first.consentModeV2 || (cmpConsent && cmpConsent.consentModeV2)) {
      payload.consentModeV2 = first.consentModeV2 || cmpConsent.consentModeV2;
    }
    if (schain) {
      payload.schain = schain;
    }
    if (Array.isArray(ortb2.bcat) && ortb2.bcat.length > 0) {
      payload.bcat = ortb2.bcat.slice();
    } else if (Array.isArray(first.bcat) && first.bcat.length > 0) {
      payload.bcat = first.bcat.slice();
    }
    if (Array.isArray(ortb2.badv) && ortb2.badv.length > 0) {
      payload.badv = ortb2.badv.slice();
    } else if (Array.isArray(first.badv) && first.badv.length > 0) {
      payload.badv = first.badv.slice();
    }
    if (Array.isArray(ortb2.bapp) && ortb2.bapp.length > 0) {
      payload.bapp = ortb2.bapp.slice();
    } else if (Array.isArray(first.bapp) && first.bapp.length > 0) {
      payload.bapp = first.bapp.slice();
    }
    if (ortb2.site && Array.isArray(ortb2.site.cat) && ortb2.site.cat.length > 0) {
      payload.siteCategories = ortb2.site.cat.slice();
    }
    if (typeof document !== 'undefined' && document.title) {
      payload.pageTitle = String(document.title).slice(0, 256);
    }
    var reqOptions = { contentType: 'application/json', withCredentials: false };
    var customHeaders = {};
    if (brandId) {
      customHeaders['X-AdsOS-Brand-ID'] = brandId;
    }
    if (probeSessionId) {
      customHeaders['X-Adsos-Probe-Session'] = probeSessionId;
    }
    if (sealedEvidence) {
      customHeaders['X-Adsos-Sealed-Evidence'] = sealedEvidence;
    }
    if (Object.keys(customHeaders).length > 0) {
      reqOptions.customHeaders = customHeaders;
    }
    return {
      method: 'POST',
      url: url,
      data: JSON.stringify(payload),
      options: reqOptions,
    };
  }

  function interpretResponse(serverResponse) {
    var body = serverResponse && serverResponse.body;
    if (!body || !Array.isArray(body.bids)) return [];
    return body.bids.map(function (b) {
      var mt = (b.meta && b.meta.mediaType) || (b.vastXml ? 'video' : b.native ? 'native' : 'banner');
      var item = {
        requestId: b.requestId,
        cpm: b.cpm,
        currency: b.currency || 'USD',
        width: b.width || 0,
        height: b.height || 0,
        ad: b.ad || '',
        ttl: b.ttl || 60,
        netRevenue: b.netRevenue !== false,
        creativeId: b.creativeId || '',
        mediaType: mt,
        meta: b.meta || {},
      };
      if (b.vastXml) item.vastXml = b.vastXml;
      if (b.native) item.native = b.native;
      if (b.nurl) item.nurl = b.nurl;
      if (b.burl) item.burl = b.burl;
      if (b.trackers) item.trackers = b.trackers;
      if (b.probeSessionId || b.probe_session_id) item.meta.probe_session_id = b.probeSessionId || b.probe_session_id;
      if (b.sealedEvidence || b.sealed_evidence) item.meta.sealed_evidence = b.sealedEvidence || b.sealed_evidence;
      return item;
    });
  }

  function hasSyncConsent(gdprConsent, uspConsent, gppConsent) {
    if (typeof navigator !== 'undefined' && navigator.globalPrivacyControl === true) {
      return false;
    }
    if (gdprConsent && gdprConsent.gdprApplies === true) {
      if (!gdprConsent.consentString) return false;
      var pc = gdprConsent.vendorData && gdprConsent.vendorData.purpose && gdprConsent.vendorData.purpose.consents;
      if (pc && pc[1] === false) return false;
    }
    if (uspConsent && typeof uspConsent === 'string' && uspConsent.length >= 3 && uspConsent[2].toUpperCase() === 'Y') {
      return false;
    }
    if (gppConsent && gppConsent.gppString && Array.isArray(gppConsent.applicableSections) && gppConsent.applicableSections.length === 0) {
      return false;
    }
    return true;
  }

  function getUserSyncs(syncOptions, serverResponses, gdprConsent, uspConsent, gppConsent) {
    if (!hasSyncConsent(gdprConsent, uspConsent, gppConsent)) {
      return [];
    }
    var syncs = [];
    if (Array.isArray(serverResponses)) {
      for (var i = 0; i < serverResponses.length; i++) {
        var body = serverResponses[i] && serverResponses[i].body;
        if (body && Array.isArray(body.userSyncs)) {
          for (var j = 0; j < body.userSyncs.length; j++) {
            var s = body.userSyncs[j];
            if (!s || !s.url) continue;
            if (s.type === 'iframe' && syncOptions && syncOptions.iframeEnabled) {
              syncs.push({ type: 'iframe', url: s.url });
            } else if ((!s.type || s.type === 'image') && syncOptions && syncOptions.pixelEnabled) {
              syncs.push({ type: 'image', url: s.url });
            }
          }
        }
      }
    }
    return syncs;
  }

  function isImpGetUrl(rawUrl) {
    try {
      var u = new URL(String(rawUrl || ''), 'https://adsos.invalid');
      var pathParam = (u.searchParams.get('path') || '').split('?')[0];
      return /\/v1\/imp$/.test(u.pathname || '') || pathParam === '/v1/imp';
    } catch (_) {
      return /\/v1\/imp(?:\?|$)/.test(String(rawUrl || ''));
    }
  }

  function ensureRenderedParam(rawUrl) {
    if (!isImpGetUrl(rawUrl)) return rawUrl;
    try {
      var u = new URL(String(rawUrl));
      if (!u.searchParams.has('rendered')) {
        u.searchParams.set('rendered', '1');
      }
      return u.toString();
    } catch (_) {
      return rawUrl;
    }
  }

  function fireBeacon(url, body) {
    if (!url || typeof url !== 'string') return false;
    try {
      // [P0-RTB-03]: /v1/imp billing win beacons use GET (prefer fetch keepalive / Image)
      // to avoid 404/405 when sendBeacon forces POST on GET-only /v1/imp endpoints;
      // falls back to POST /v1/imp via sendBeacon when fetch/Image are unavailable.
      if (!body && isImpGetUrl(url)) {
        var impUrl = ensureRenderedParam(url);
        if (typeof fetch === 'function') {
          fetch(impUrl, { method: 'GET', keepalive: true }).catch(function () {});
          return true;
        }
        if (typeof Image !== 'undefined') {
          var impImg = new Image();
          impImg.src = impUrl;
          return true;
        }
        if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
          return navigator.sendBeacon(impUrl, '');
        }
        return false;
      }
      if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
        return navigator.sendBeacon(url, body ? JSON.stringify(body) : '');
      }
      if (typeof fetch === 'function') {
        var opts = body
          ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), keepalive: true }
          : { method: 'GET', keepalive: true };
        fetch(url, opts).catch(function () {});
        return true;
      }
      if (!body && typeof Image !== 'undefined') {
        var img = new Image();
        img.src = url;
        return true;
      }
    } catch (_) {
      return false;
    }
    return false;
  }

  function onBidWon(bid) {
    if (!bid) return;
    // R5: Fire only non-billable nurl / winNoticeUrl on auction win; never fire billable render /v1/imp here.
    var winUrl = bid.nurl || (bid.meta && bid.meta.winNoticeUrl) || '';
    if (winUrl && !isImpGetUrl(winUrl)) {
      fireBeacon(winUrl);
    }
  }

  function onTimeout(timeoutData) {
    if (!timeoutData) return;
    var first = Array.isArray(timeoutData) ? timeoutData[0] : timeoutData;
    var telemetryUrl = first && first.params && first.params.telemetryUrl;
    if (telemetryUrl) {
      fireBeacon(telemetryUrl, { event: 'timeout', bidder: 'adsos', timeoutData: timeoutData });
    }
  }

  function onBidderError(errorData) {
    if (!errorData) return;
    var br = errorData.bidderRequest;
    var first = br && Array.isArray(br.bids) && br.bids[0];
    var telemetryUrl = (first && first.params && first.params.telemetryUrl) || (errorData.params && errorData.params.telemetryUrl);
    if (telemetryUrl) {
      fireBeacon(telemetryUrl, { event: 'bidder_error', bidder: 'adsos', status: errorData.error && errorData.error.status });
    }
  }

  var adsosBidAdapter = {
    code: 'adsos',
    gvlid: 755,
    supportedMediaTypes: ['banner', 'native', 'video'],
    isBidRequestValid: isBidRequestValid,
    buildRequests: buildRequests,
    interpretResponse: interpretResponse,
    getUserSyncs: getUserSyncs,
    onBidWon: onBidWon,
    onTimeout: onTimeout,
    onBidderError: onBidderError,
  };

  return { adsosBidAdapter: adsosBidAdapter };
});
