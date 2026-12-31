/* AdsOS 4.0 VAST 4.2 / VMAP / OM SDK / SIMID Video Helper — supports in_stream, out_stream, in_banner, rewarded.
 * Supports VAST 4.2 <Wrapper> unrolling (bounded hops + SSRF/URL validation), VMAP break scheduling,
 * <AdVerifications> Open Measurement hooks, SIMID postMessage handshake, and signed /v1/vast/event beacons.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.AdsOSVast = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : this, function () {
  'use strict';

  var PLACEMENTS = ['in_stream', 'out_stream', 'in_banner', 'rewarded'];
  var MAX_WRAPPER_DEPTH = 3;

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

  function buildVastUrl(endpoint, params) {
    var placement = params && params.placement ? params.placement : 'in_stream';
    if (PLACEMENTS.indexOf(placement) < 0) {
      throw new Error('unsupported VAST placement: ' + placement);
    }
    var q = new URLSearchParams();
    if (params && params.brandId) q.set('brand_id', params.brandId);
    q.set('site', params.siteId || '');
    q.set('zone', params.zoneId || '');
    if (params.publisherId) q.set('pub', params.publisherId);
    q.set('placement', placement);
    if (params.userKey) q.set('user', params.userKey);
    if (params.consent && params.consent.region) q.set('consent_region', params.consent.region);
    if (params.consent && params.consent.tcf) q.set('tcf', params.consent.tcf);
    if (params.consent && params.consent.gpp) q.set('gpp', params.consent.gpp);
    if (params.consent && (params.consent.gppSid || params.consent.gpp_sid)) {
      var sid = params.consent.gppSid || params.consent.gpp_sid;
      q.set('gpp_sid', Array.isArray(sid) ? sid.join(',') : String(sid));
    }
    if (params.consent && params.consent.gpc) q.set('gpc', 'true');
    if (params && (params.probeSessionId || params.probe_session_id)) {
      q.set('probe_session_id', String(params.probeSessionId || params.probe_session_id));
    }
    if (params && (params.sealedEvidence || params.sealed_evidence)) {
      q.set('sealed_evidence', String(params.sealedEvidence || params.sealed_evidence));
    }
    return buildEndpointUrl(endpoint, '/v1/vast?' + q.toString());
  }

  function buildVmapUrl(endpoint, params) {
    var p = params || {};
    var q = new URLSearchParams();
    if (p && p.brandId) q.set('brand_id', p.brandId);
    q.set('site', p.siteId || '');
    q.set('zone', p.zoneId || '');
    if (p.publisherId) q.set('pub', p.publisherId);
    if (p.midrollOffsets) q.set('midroll_offsets', String(p.midrollOffsets));
    if (p.consent && p.consent.region) q.set('consent_region', p.consent.region);
    if (p.consent && p.consent.tcf) q.set('tcf', p.consent.tcf);
    if (p.consent && p.consent.gpp) q.set('gpp', p.consent.gpp);
    if (p.consent && (p.consent.gppSid || p.consent.gpp_sid)) {
      var sid = p.consent.gppSid || p.consent.gpp_sid;
      q.set('gpp_sid', Array.isArray(sid) ? sid.join(',') : String(sid));
    }
    if (p.consent && p.consent.gpc) q.set('gpc', 'true');
    if (p.probeSessionId || p.probe_session_id) {
      q.set('probe_session_id', String(p.probeSessionId || p.probe_session_id));
    }
    if (p.sealedEvidence || p.sealed_evidence) {
      q.set('sealed_evidence', String(p.sealedEvidence || p.sealed_evidence));
    }
    return buildEndpointUrl(endpoint, '/v1/vmap?' + q.toString());
  }

  function decodeXmlEntities(s) {
    return String(s || '')
      .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .trim();
  }

  function extractTag(xml, tag) {
    var re = new RegExp('<' + tag + '(?:\\s[^>]*)?>([\\s\\S]*?)<\\/' + tag + '>', 'i');
    var m = String(xml || '').match(re);
    return m ? decodeXmlEntities(m[1]) : '';
  }

  function extractAllTags(xml, tag) {
    var out = [];
    var re = new RegExp('<' + tag + '(?:\\s[^>]*)?>([\\s\\S]*?)<\\/' + tag + '>', 'gi');
    var m;
    while ((m = re.exec(String(xml || ''))) !== null) {
      var val = decodeXmlEntities(m[1]);
      if (val) out.push(val);
    }
    return out;
  }

  function extractTrackingUrls(xml) {
    var out = {};
    var re = /<Tracking\s+event="([^"]+)"[^>]*>([\s\S]*?)<\/Tracking>/gi;
    var m;
    while ((m = re.exec(String(xml || ''))) !== null) {
      out[m[1]] = decodeXmlEntities(m[2]);
    }
    return out;
  }

  function extractAdVerifications(xml) {
    var out = [];
    var vRe = /<Verification\b([^>]*)>([\s\S]*?)<\/Verification>/gi;
    var m;
    while ((m = vRe.exec(String(xml || ''))) !== null) {
      var attrs = m[1] || '';
      var body = m[2] || '';
      var vendorMatch = attrs.match(/vendor="([^"]+)"/i);
      var jsMatch = body.match(/<JavaScriptResource\b([^>]*)>([\s\S]*?)<\/JavaScriptResource>/i);
      var frameworkMatch = jsMatch ? (jsMatch[1] || '').match(/apiFramework="([^"]+)"/i) : null;
      var paramsMatch = body.match(/<VerificationParameters[^>]*>([\s\S]*?)<\/VerificationParameters>/i);
      out.push({
        vendor: vendorMatch ? decodeXmlEntities(vendorMatch[1]) : '',
        apiFramework: frameworkMatch ? decodeXmlEntities(frameworkMatch[1]) : 'omid',
        javaScriptResource: jsMatch ? decodeXmlEntities(jsMatch[2]) : '',
        verificationParameters: paramsMatch ? decodeXmlEntities(paramsMatch[1]) : '',
      });
    }
    return out;
  }

  function parseVastTimeSeconds(raw, totalDurationSec) {
    var s = String(raw || '').trim();
    if (!s) return null;
    if (s.endsWith('%')) {
      var pct = parseFloat(s.slice(0, -1));
      if (!isNaN(pct) && pct >= 0 && totalDurationSec > 0) {
        return Math.round(((pct / 100) * totalDurationSec) * 1000) / 1000;
      }
      return null;
    }
    if (/^\d+(?:\.\d+)?s$/i.test(s)) {
      var secVal = parseFloat(s.slice(0, -1));
      return isNaN(secVal) ? null : secVal;
    }
    if (/^\d+(?:\.\d+)?$/.test(s)) {
      var numVal = parseFloat(s);
      return isNaN(numVal) ? null : numVal;
    }
    var parts = s.split(':');
    if (parts.length === 3) {
      var hms = Number(parts[0]) * 3600 + Number(parts[1]) * 60 + Number(parts[2]);
      return isNaN(hms) ? null : hms;
    }
    if (parts.length === 2) {
      var ms = Number(parts[0]) * 60 + Number(parts[1]);
      return isNaN(ms) ? null : ms;
    }
    return null;
  }

  function sanitizeVastHref(raw) {
    var s = String(raw || '').trim();
    if (!s || /[\u0000-\u001F\u007F]/.test(s)) return '';
    if (s.charAt(0) === '/' && s.charAt(1) !== '/' && s.charAt(1) !== '\\') return s;
    if (/^https?:\/\//i.test(s)) return s;
    return '';
  }

  function extractCompanionAds(xml) {
    var out = [];
    var re = /<Companion\b([^>]*)>([\s\S]*?)<\/Companion>/gi;
    var m;
    while ((m = re.exec(String(xml || ''))) !== null) {
      var attrs = m[1] || '';
      var body = m[2] || '';
      var idM = attrs.match(/\bid="([^"]+)"/i);
      var wM = attrs.match(/\bwidth="(\d+)"/i);
      var hM = attrs.match(/\bheight="(\d+)"/i);
      var staticM = body.match(/<StaticResource\b[^>]*>([\s\S]*?)<\/StaticResource>/i);
      var iframeM = body.match(/<IFrameResource\b[^>]*>([\s\S]*?)<\/IFrameResource>/i);
      var htmlM = body.match(/<HTMLResource\b[^>]*>([\s\S]*?)<\/HTMLResource>/i);
      out.push({
        id: idM ? decodeXmlEntities(idM[1]) : ('comp_' + (out.length + 1)),
        width: wM ? parseInt(wM[1], 10) : 300,
        height: hM ? parseInt(hM[1], 10) : 250,
        staticResource: staticM ? decodeXmlEntities(staticM[1]) : '',
        iframeResource: iframeM ? decodeXmlEntities(iframeM[1]) : '',
        htmlResource: htmlM ? decodeXmlEntities(htmlM[1]) : '',
        clickThrough: extractTag(body, 'CompanionClickThrough'),
        clickTracking: extractAllTags(body, 'CompanionClickTracking'),
        tracking: extractTrackingUrls(body),
      });
    }
    return out;
  }

  function extractMediaFiles(xml) {
    var out = [];
    var re = /<MediaFile\b([^>]*)>([\s\S]*?)<\/MediaFile>/gi;
    var m;
    while ((m = re.exec(String(xml || ''))) !== null) {
      var attrs = m[1] || '';
      var raw = String(m[2] || '').trim();
      var cd = raw.match(/^<!\[CDATA\[([\s\S]*?)\]\]>$/i);
      var url = decodeXmlEntities(cd ? cd[1] : raw);
      if (!url) continue;
      var typeM = attrs.match(/\btype="([^"]+)"/i);
      var delivM = attrs.match(/\bdelivery="([^"]+)"/i);
      var wM = attrs.match(/\bwidth="(\d+)"/i);
      var hM = attrs.match(/\bheight="(\d+)"/i);
      var brM = attrs.match(/\bbitrate="(\d+)"/i);
      out.push({
        url: url,
        type: typeM ? decodeXmlEntities(typeM[1]) : '',
        delivery: delivM ? decodeXmlEntities(delivM[1]) : '',
        width: wM ? Number(wM[1]) : 0,
        height: hM ? Number(hM[1]) : 0,
        bitrate: brM ? Number(brM[1]) : 0,
      });
    }
    return out;
  }

  function formatVastClock(sec) {
    var s = Math.max(0, Math.ceil(Number(sec) || 0));
    var mins = Math.floor(s / 60);
    var rem = s % 60;
    return mins + ':' + (rem < 10 ? '0' : '') + rem;
  }

  function parseVastXml(xml) {
    var text = String(xml || '');
    var impressions = extractAllTags(text, 'Impression');
    var mediaFiles = extractMediaFiles(text);
    var simidMatch = text.match(/<InteractiveCreativeFile\b[^>]*apiFramework="SIMID"[^>]*>([\s\S]*?)<\/InteractiveCreativeFile>/i);
    var linearMatch = text.match(/<Linear\b([^>]*)>/i);
    var skipAttrMatch = linearMatch ? (linearMatch[1] || '').match(/\bskipoffset\s*=\s*"([^"]+)"/i) : null;
    var durationStr = extractTag(text, 'Duration');
    var durationSec = parseVastTimeSeconds(durationStr, 0);
    var skipRaw = skipAttrMatch ? decodeXmlEntities(skipAttrMatch[1]) : '';
    var skipOffsetSec = skipRaw ? parseVastTimeSeconds(skipRaw, durationSec || 0) : null;
    return {
      isWrapper: /<Wrapper\b/i.test(text) && !/<InLine\b/i.test(text),
      wrapperUri: extractTag(text, 'VASTAdTagURI'),
      adTitle: extractTag(text, 'AdTitle'),
      impression: impressions[0] || '',
      impressions: impressions,
      error: extractTag(text, 'Error'),
      duration: durationStr,
      durationSec: durationSec,
      skipOffset: skipRaw,
      skipOffsetSec: skipOffsetSec,
      skippable: skipOffsetSec !== null && skipOffsetSec >= 0,
      mediaUrl: (mediaFiles[0] && mediaFiles[0].url) || extractTag(text, 'MediaFile'),
      mediaFiles: mediaFiles,
      clickThrough: extractTag(text, 'ClickThrough'),
      clickTracking: extractAllTags(text, 'ClickTracking'),
      tracking: extractTrackingUrls(text),
      verifications: extractAdVerifications(text),
      companions: extractCompanionAds(text),
      simidUrl: simidMatch ? decodeXmlEntities(simidMatch[1]) : '',
    };
  }

  function isAllowedVastWrapperUrl(rawUrl, opts) {
    try {
      var u = new URL(String(rawUrl || ''));
      if (u.protocol !== 'https:' && !(opts && opts.allowHttp && u.protocol === 'http:')) {
        return false;
      }
      var host = String(u.hostname || '').toLowerCase();
      if (!host) return false;
      if (!(opts && opts.allowPrivate)) {
        if (host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '0.0.0.0') return false;
        if (/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.)/.test(host)) return false;
        if (host.endsWith('.internal') || host.endsWith('.local')) return false;
      }
      return true;
    } catch (_) {
      return false;
    }
  }

  async function resolveVastXml(xmlOrUrl, opts) {
    var options = opts || {};
    var maxDepth = typeof options.maxDepth === 'number' && options.maxDepth > 0 ? options.maxDepth : MAX_WRAPPER_DEPTH;
    var send = options.fetchImpl || (typeof fetch === 'function' ? fetch : null);
    var visited = {};
    var wrapperImps = [];
    var wrapperErrors = [];
    var wrapperTracking = {};
    var wrapperClickTracking = [];
    var wrapperVerifications = [];

    var currentXml = '';
    var input = String(xmlOrUrl || '').trim();
    if (input.indexOf('<') === 0) {
      currentXml = input;
    } else {
      if (!send) throw new Error('fetch unavailable for VAST URL');
      visited[input] = true;
      var initRes = await send(input, { method: 'GET' });
      if (!initRes || !initRes.ok) throw new Error('VAST fetch failed');
      currentXml = await initRes.text();
    }

    var parsed = parseVastXml(currentXml);
    var depth = 0;
    while (parsed.isWrapper) {
      if (depth >= maxDepth) {
        throw new Error('VAST wrapper max depth exceeded');
      }
      var nextUri = parsed.wrapperUri;
      if (!nextUri || !isAllowedVastWrapperUrl(nextUri, options)) {
        throw new Error('VAST wrapper URI invalid or blocked');
      }
      if (visited[nextUri]) {
        throw new Error('VAST wrapper cycle detected');
      }
      visited[nextUri] = true;
      wrapperImps = wrapperImps.concat(parsed.impressions || []);
      wrapperClickTracking = wrapperClickTracking.concat(parsed.clickTracking || []);
      if (parsed.error) wrapperErrors.push(parsed.error);
      Object.keys(parsed.tracking || {}).forEach(function (k) {
        if (!wrapperTracking[k]) wrapperTracking[k] = [];
        wrapperTracking[k].push(parsed.tracking[k]);
      });
      wrapperVerifications = wrapperVerifications.concat(parsed.verifications || []);

      if (!send) throw new Error('fetch unavailable for VAST wrapper unrolling');
      var wRes = await send(nextUri, { method: 'GET' });
      if (!wRes || !wRes.ok) throw new Error('VAST wrapper fetch failed');
      currentXml = await wRes.text();
      parsed = parseVastXml(currentXml);
      depth++;
    }

    parsed.impressions = wrapperImps.concat(parsed.impressions || []);
    parsed.impression = parsed.impressions[0] || '';
    parsed.clickTracking = wrapperClickTracking.concat(parsed.clickTracking || []);
    parsed.wrapperErrors = wrapperErrors;
    parsed.wrapperDepth = depth;
    parsed.verifications = wrapperVerifications.concat(parsed.verifications || []);
    parsed.wrapperTracking = wrapperTracking;
    return parsed;
  }

  function parseVmapOffsetSeconds(offsetStr, totalDurationSec) {
    var s = String(offsetStr || '').trim().toLowerCase();
    if (!s || s === 'start') return { type: 'preroll', seconds: 0 };
    if (s === 'end') return { type: 'postroll', seconds: Infinity };
    if (s.endsWith('%')) {
      var pct = parseFloat(s.slice(0, -1));
      if (!isNaN(pct) && totalDurationSec > 0) {
        return { type: 'midroll', seconds: (pct / 100) * totalDurationSec };
      }
    }
    var parts = s.split(':');
    if (parts.length === 3) {
      var secs = Number(parts[0]) * 3600 + Number(parts[1]) * 60 + Number(parts[2]);
      if (!isNaN(secs)) return { type: secs <= 0 ? 'preroll' : 'midroll', seconds: secs };
    }
    return { type: 'midroll', seconds: 0 };
  }

  function parseVmapXml(xml) {
    var breaks = [];
    var re = /<(?:vmap:)?AdBreak\b([^>]*)>([\s\S]*?)<\/(?:vmap:)?AdBreak>/gi;
    var m;
    while ((m = re.exec(String(xml || ''))) !== null) {
      var attrs = m[1] || '';
      var body = m[2] || '';
      var offMatch = attrs.match(/timeOffset="([^"]+)"/i);
      var idMatch = attrs.match(/breakId="([^"]+)"/i);
      var typeMatch = attrs.match(/breakType="([^"]+)"/i);
      var tagUri = extractTag(body, '(?:vmap:)?AdTagURI');
      breaks.push({
        breakId: idMatch ? decodeXmlEntities(idMatch[1]) : 'break_' + (breaks.length + 1),
        breakType: typeMatch ? decodeXmlEntities(typeMatch[1]) : 'linear',
        timeOffset: offMatch ? decodeXmlEntities(offMatch[1]) : 'start',
        adTagUri: tagUri,
      });
    }
    return breaks;
  }

  function createVmapScheduler(vmapXml, onBreak, opts) {
    var breaks = parseVmapXml(vmapXml);
    var fired = {};
    function trigger(b) {
      if (fired[b.breakId]) return;
      fired[b.breakId] = true;
      if (typeof onBreak === 'function') onBreak(b);
    }
    return {
      breaks: breaks,
      start: function (durationSec) {
        for (var i = 0; i < breaks.length; i++) {
          var p = parseVmapOffsetSeconds(breaks[i].timeOffset, durationSec || 0);
          if (p.type === 'preroll') trigger(breaks[i]);
        }
      },
      onTimeUpdate: function (currentTimeSec, durationSec) {
        for (var i = 0; i < breaks.length; i++) {
          if (fired[breaks[i].breakId]) continue;
          var p = parseVmapOffsetSeconds(breaks[i].timeOffset, durationSec || 0);
          if (p.type === 'midroll' && currentTimeSec >= p.seconds) {
            trigger(breaks[i]);
          }
        }
      },
      onEnded: function () {
        for (var i = 0; i < breaks.length; i++) {
          var p = parseVmapOffsetSeconds(breaks[i].timeOffset, 0);
          if (p.type === 'postroll') trigger(breaks[i]);
        }
      },
    };
  }

  function createSimidSession(targetWin, opts) {
    var options = opts || {};
    var sessionId = options.sessionId || ('simid_' + Date.now().toString(36));
    var ready = false;
    var expectedOrigin = options.expectedOrigin || '*';

    function post(type, args) {
      if (!targetWin || typeof targetWin.postMessage !== 'function') return;
      targetWin.postMessage({
        sessionId: sessionId,
        type: type,
        args: args || {},
        timestamp: Date.now(),
      }, expectedOrigin);
    }

    function handleMessage(ev) {
      if (!ev || !ev.data || typeof ev.data !== 'object') return;
      if (expectedOrigin !== '*' && ev.origin && ev.origin !== expectedOrigin) return;
      var msg = ev.data;
      if (!msg.type || String(msg.type).indexOf('SIMID:') !== 0) return;
      if (msg.type === 'SIMID:Session:createSession') {
        ready = true;
        post('SIMID:Player:init', { creativeData: options.creativeData || {}, environmentData: options.environmentData || {} });
      } else if (msg.type === 'SIMID:Creative:requestPause' && typeof options.onPause === 'function') {
        options.onPause();
      } else if (msg.type === 'SIMID:Creative:requestResume' && typeof options.onResume === 'function') {
        options.onResume();
      } else if (msg.type === 'SIMID:Creative:reportTracking' && typeof options.onTracking === 'function') {
        options.onTracking(msg.args || {});
      }
    }

    return {
      sessionId: sessionId,
      isReady: function () { return ready; },
      handleMessage: handleMessage,
      post: post,
    };
  }

  var QUARTILE_EVENTS = {
    start: true,
    firstQuartile: true,
    midpoint: true,
    thirdQuartile: true,
    complete: true,
  };

  function appendVastTelemetryParams(rawUrl, telemetry) {
    if (!rawUrl || !telemetry) return rawUrl;
    try {
      var u = new URL(String(rawUrl));
      if (typeof telemetry.elapsed_ms === 'number' && !u.searchParams.has('elapsed_ms')) {
        u.searchParams.set('elapsed_ms', String(Math.max(0, Math.round(telemetry.elapsed_ms))));
      }
      if (typeof telemetry.muted === 'boolean' && !u.searchParams.has('muted')) {
        u.searchParams.set('muted', telemetry.muted ? '1' : '0');
      }
      if (typeof telemetry.volume === 'number' && !u.searchParams.has('volume')) {
        u.searchParams.set('volume', String(Math.max(0, Math.min(1, Math.round(telemetry.volume * 100) / 100))));
      }
      if (typeof telemetry.visible_ratio_bps === 'number' && !u.searchParams.has('visible_ratio_bps')) {
        u.searchParams.set('visible_ratio_bps', String(Math.max(0, Math.min(10000, Math.round(telemetry.visible_ratio_bps)))));
      }
      if (typeof telemetry.continuous_visible_ms === 'number' && !u.searchParams.has('continuous_visible_ms')) {
        u.searchParams.set('continuous_visible_ms', String(Math.max(0, Math.round(telemetry.continuous_visible_ms))));
      }
      if (typeof telemetry.page_visible === 'boolean' && !u.searchParams.has('page_visible')) {
        u.searchParams.set('page_visible', telemetry.page_visible ? '1' : '0');
      }
      var psid = telemetry.probe_session_id || telemetry.probeSessionId || '';
      if (psid && !u.searchParams.has('probe_session_id')) {
        u.searchParams.set('probe_session_id', String(psid));
      }
      var se = telemetry.sealed_evidence || telemetry.sealedEvidence || '';
      if (se && !u.searchParams.has('sealed_evidence')) {
        u.searchParams.set('sealed_evidence', String(se));
      }
      return u.toString();
    } catch (_) {
      return rawUrl;
    }
  }

  function bindVideoPlayer(videoEl, parsedVast, fetchImpl, opts) {
    var send = fetchImpl || (typeof fetch === 'function' ? fetch : null);
    var options = opts || {};
    var zc = (options.zoneControls && typeof options.zoneControls === 'object')
      ? options.zoneControls
      : ((options.decision && options.decision.zoneControls && typeof options.decision.zoneControls === 'object') ? options.decision.zoneControls : {});
    var cpmTrigger = String(options.vastExternalCpmTrigger || zc.vastExternalCpmTrigger || zc.vast_external_cpm_trigger || '').toLowerCase().trim();
    var startMutedOpt = options.videoStartMuted !== undefined
      ? options.videoStartMuted
      : (zc.videoStartMuted !== undefined ? zc.videoStartMuted : zc.video_start_muted);
    if (videoEl && typeof startMutedOpt === 'boolean') {
      videoEl.muted = startMutedOpt;
    }
    var nowFn = typeof options.now === 'function' ? options.now : function () { return Date.now(); };
    var fired = {};
    var interrupted = false;
    var playStartedAt = 0;
    var isPlaying = false;
    var viewabilityThreshold = typeof options.viewabilityThreshold === 'number' ? options.viewabilityThreshold : 0.5;
    var viewabilityMinMs = typeof options.viewabilityMinMs === 'number' && options.viewabilityMinMs > 0 ? options.viewabilityMinMs : 2000;
    var currentVisibleRatio = typeof options.initialVisibleRatio === 'number' ? options.initialVisibleRatio : 0;
    var visibleSinceMs = null;
    var viewabilityTimer = null;
    var viewabilityObserver = null;

    function pageVisible() {
      return typeof document === 'undefined' ? true : document.visibilityState === 'visible';
    }

    function readAudioState() {
      var muted = Boolean(videoEl && videoEl.muted);
      var vol = videoEl && typeof videoEl.volume === 'number' && !isNaN(videoEl.volume)
        ? Math.max(0, Math.min(1, Math.round(videoEl.volume * 100) / 100))
        : (muted ? 0 : 1);
      return { muted: muted, volume: muted ? 0 : vol };
    }

    function readProbeFields(extra) {
      var e = extra || {};
      var psid = e.probe_session_id || e.probeSessionId || options.probeSessionId || options.probe_session_id || '';
      var se = e.sealed_evidence || e.sealedEvidence || options.sealedEvidence || options.sealed_evidence || '';
      var out = {};
      if (psid) out.probe_session_id = String(psid);
      if (se) out.sealed_evidence = String(se);
      return out;
    }

    function readTelemetry(extra) {
      var audio = readAudioState();
      var elapsed = playStartedAt > 0 ? Math.max(0, nowFn() - playStartedAt) : 0;
      var base = {
        elapsed_ms: elapsed,
        muted: audio.muted,
        volume: audio.volume,
        page_visible: pageVisible(),
      };
      if (cpmTrigger) base.cpm_trigger = cpmTrigger;
      return Object.assign(base, readProbeFields(extra), extra || {});
    }

    function dispatchOm(evName, telemetry) {
      var vers = (parsedVast && parsedVast.verifications) || [];
      if (vers.length === 0) return;
      if (typeof options.onOmEvent === 'function') {
        options.onOmEvent(evName, vers, telemetry);
      }
      if (typeof globalThis !== 'undefined' && globalThis.OmidSessionClient && typeof globalThis.OmidSessionClient.recordEvent === 'function') {
        globalThis.OmidSessionClient.recordEvent(evName, vers, telemetry);
      }
    }

    function fire(evName, extraTelemetry) {
      if (fired[evName] || interrupted) return;
      var urls = [];
      if (evName === 'impression') {
        urls = (parsedVast.impressions && parsedVast.impressions.length > 0) ? parsedVast.impressions : (parsedVast.impression ? [parsedVast.impression] : []);
      } else if (evName === 'viewability') {
        if (parsedVast.wrapperTracking && Array.isArray(parsedVast.wrapperTracking.viewability)) {
          urls = urls.concat(parsedVast.wrapperTracking.viewability);
        }
        if (parsedVast.wrapperTracking && Array.isArray(parsedVast.wrapperTracking.viewable)) {
          urls = urls.concat(parsedVast.wrapperTracking.viewable);
        }
        if (parsedVast.tracking && parsedVast.tracking.viewability) {
          urls.push(parsedVast.tracking.viewability);
        }
        if (parsedVast.tracking && parsedVast.tracking.viewable) {
          urls.push(parsedVast.tracking.viewable);
        }
        if (options.viewabilityUrl) {
          urls.push(options.viewabilityUrl);
        }
      } else {
        if (parsedVast.wrapperTracking && Array.isArray(parsedVast.wrapperTracking[evName])) {
          urls = urls.concat(parsedVast.wrapperTracking[evName]);
        }
        if (parsedVast.tracking && parsedVast.tracking[evName]) {
          urls.push(parsedVast.tracking[evName]);
        }
      }
      var probeFields = readProbeFields(extraTelemetry);
      var hasProbeFields = Boolean(probeFields.probe_session_id || probeFields.sealed_evidence);
      var telemetry = (QUARTILE_EVENTS[evName] || evName === 'viewability')
        ? readTelemetry(extraTelemetry)
        : (hasProbeFields ? probeFields : null);
      if (urls.length === 0 && !(evName === 'viewability' && typeof options.onViewable === 'function')) return;
      fired[evName] = true;
      dispatchOm(evName, telemetry);
      if (QUARTILE_EVENTS[evName] && typeof options.onQuartile === 'function') {
        options.onQuartile(evName, telemetry);
      }
      if (evName === 'viewability' && typeof options.onViewable === 'function') {
        options.onViewable(telemetry);
      }
      if (!send) return;
      for (var i = 0; i < urls.length; i++) {
        var targetUrl = (QUARTILE_EVENTS[evName] || evName === 'viewability' || hasProbeFields)
          ? appendVastTelemetryParams(urls[i], telemetry)
          : urls[i];
        void send(targetUrl, { method: 'GET', keepalive: true });
      }
    }

    function clearViewabilityTimer() {
      if (viewabilityTimer) {
        clearTimeout(viewabilityTimer);
        viewabilityTimer = null;
      }
    }

    function evaluateVideoViewability(nowOverride) {
      if (fired.viewability || interrupted) {
        clearViewabilityTimer();
        return;
      }
      var now = typeof nowOverride === 'number' ? nowOverride : nowFn();
      if (typeof options.getVisibleRatio === 'function') {
        var measured = options.getVisibleRatio();
        if (typeof measured === 'number' && !isNaN(measured)) currentVisibleRatio = measured;
      }
      var eligible = isPlaying && pageVisible() && currentVisibleRatio >= viewabilityThreshold;
      if (!eligible) {
        visibleSinceMs = null;
        clearViewabilityTimer();
        return;
      }
      if (visibleSinceMs === null) {
        visibleSinceMs = now;
      }
      var continuousMs = Math.max(0, now - visibleSinceMs);
      if (continuousMs >= viewabilityMinMs) {
        clearViewabilityTimer();
        fire('viewability', {
          visible_ratio_bps: Math.round(currentVisibleRatio * 10000),
          continuous_visible_ms: continuousMs,
        });
        return;
      }
      if (!viewabilityTimer) {
        var rem = Math.max(10, viewabilityMinMs - continuousMs);
        viewabilityTimer = setTimeout(function () {
          viewabilityTimer = null;
          evaluateVideoViewability();
        }, rem);
      }
    }

    function reportVisibility(ratio, nowOverride) {
      if (typeof ratio === 'number' && !isNaN(ratio)) {
        currentVisibleRatio = Math.max(0, Math.min(1, ratio));
      }
      evaluateVideoViewability(nowOverride);
      return Boolean(fired.viewability);
    }

    function handleClick(ev) {
      if (ev && typeof ev.preventDefault === 'function') {
        ev.preventDefault();
      }
      var clickTrackingUrls = (parsedVast && Array.isArray(parsedVast.clickTracking)) ? parsedVast.clickTracking : [];
      if (send) {
        for (var ci = 0; ci < clickTrackingUrls.length; ci++) {
          void send(clickTrackingUrls[ci], { method: 'GET', keepalive: true });
        }
      }
      var safeClickThrough = sanitizeVastHref(parsedVast && parsedVast.clickThrough);
      if (typeof options.onClick === 'function') {
        options.onClick(safeClickThrough, clickTrackingUrls);
      } else if (safeClickThrough && typeof window !== 'undefined' && typeof window.open === 'function') {
        try { window.open(safeClickThrough, '_blank', 'noopener,noreferrer'); } catch (_) {}
      }
      return { clickThrough: safeClickThrough, clickTrackingCount: clickTrackingUrls.length };
    }

    function onPlay() {
      isPlaying = true;
      if (!playStartedAt) playStartedAt = nowFn();
      if (cpmTrigger === 'start') {
        fire('start');
        fire('impression');
      } else {
        fire('impression');
        fire('start');
      }
      evaluateVideoViewability();
    }
    function onPause() {
      isPlaying = false;
      visibleSinceMs = null;
      clearViewabilityTimer();
    }
    function onTimeUpdate() {
      if (!playStartedAt) playStartedAt = nowFn();
      isPlaying = true;
      evaluateVideoViewability();
      if (!videoEl.duration || videoEl.duration <= 0) return;
      var pct = videoEl.currentTime / videoEl.duration;
      if (pct >= 0.25) fire('firstQuartile');
      if (pct >= 0.5) fire('midpoint');
      if (pct >= 0.75) fire('thirdQuartile');
    }
    function onEnded() {
      isPlaying = false;
      clearViewabilityTimer();
      if (!interrupted) fire('complete');
    }
    // MB-AD-07: use server-signed interrupt/error URLs directly without mutating signed query parameters.
    function interrupt() {
      if (interrupted || fired.complete) return;
      interrupted = true;
      isPlaying = false;
      clearViewabilityTimer();
      var interruptUrl = parsedVast && parsedVast.tracking && parsedVast.tracking.interrupt;
      if (send && interruptUrl) {
        fired.interrupt = true;
        void send(interruptUrl, { method: 'GET', keepalive: true });
      }
    }
    function onError() {
      if (interrupted || fired.complete) return;
      interrupted = true;
      isPlaying = false;
      clearViewabilityTimer();
      var errorUrl = (parsedVast && parsedVast.tracking && parsedVast.tracking.error) || (parsedVast && parsedVast.error) || (parsedVast && parsedVast.tracking && parsedVast.tracking.interrupt);
      if (send && errorUrl) {
        fired.error = true;
        void send(errorUrl, { method: 'GET', keepalive: true });
      }
    }

    function skip() {
      if (interrupted || fired.complete) return false;
      interrupted = true;
      isPlaying = false;
      clearViewabilityTimer();
      fire('skip');
      if (typeof options.onSkip === 'function') {
        options.onSkip();
      }
      return true;
    }

    var obsTarget = options.viewabilityElement || videoEl;
    if (obsTarget && typeof IntersectionObserver !== 'undefined') {
      try {
        viewabilityObserver = new IntersectionObserver(function (entries) {
          for (var i = 0; i < entries.length; i++) {
            currentVisibleRatio = entries[i].intersectionRatio;
            evaluateVideoViewability();
          }
        }, { threshold: [0, 0.25, 0.5, 0.75, 1] });
        viewabilityObserver.observe(obsTarget);
      } catch (_) {
        viewabilityObserver = null;
      }
    }
    function onVisChange() {
      evaluateVideoViewability();
    }
    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      document.addEventListener('visibilitychange', onVisChange);
    }

    var ctrlHandle = null;
    if (options.controlsContainer && typeof document !== 'undefined') {
      ctrlHandle = attachVideoControls(options.controlsContainer, videoEl, parsedVast, Object.assign({}, options, {
        onSkip: function () {
          skip();
        },
        onClick: handleClick,
      }));
    }
    var renderedCompanions = [];
    if (options.companionContainer && parsedVast && Array.isArray(parsedVast.companions) && parsedVast.companions.length > 0) {
      renderedCompanions = renderCompanionAds(options.companionContainer, parsedVast, options);
    }

    if (videoEl && typeof videoEl.addEventListener === 'function') {
      videoEl.addEventListener('play', onPlay);
      videoEl.addEventListener('pause', onPause);
      videoEl.addEventListener('timeupdate', onTimeUpdate);
      videoEl.addEventListener('ended', onEnded);
      videoEl.addEventListener('error', onError);
      videoEl.addEventListener('click', handleClick);
    }

    return {
      skip: skip,
      click: handleClick,
      reportVisibility: reportVisibility,
      interrupt: interrupt,
      error: onError,
      companions: renderedCompanions,
      disconnect: function () {
        clearViewabilityTimer();
        if (viewabilityObserver && typeof viewabilityObserver.disconnect === 'function') {
          viewabilityObserver.disconnect();
        }
        if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
          document.removeEventListener('visibilitychange', onVisChange);
        }
        if (ctrlHandle && typeof ctrlHandle.disconnect === 'function') {
          ctrlHandle.disconnect();
        }
        if (videoEl && typeof videoEl.removeEventListener === 'function') {
          videoEl.removeEventListener('play', onPlay);
          videoEl.removeEventListener('pause', onPause);
          videoEl.removeEventListener('timeupdate', onTimeUpdate);
          videoEl.removeEventListener('ended', onEnded);
          videoEl.removeEventListener('error', onError);
          videoEl.removeEventListener('click', handleClick);
        }
      },
    };
  }

  function renderCompanionAds(container, parsedVast, opts) {
    if (!container || typeof document === 'undefined' || typeof document.createElement !== 'function') {
      return [];
    }
    var companions = (parsedVast && Array.isArray(parsedVast.companions)) ? parsedVast.companions : [];
    if (companions.length === 0) return [];
    var options = opts || {};
    var send = options.fetchImpl || (typeof fetch === 'function' ? fetch : null);
    var mounted = [];
    for (var i = 0; i < companions.length; i++) {
      var comp = companions[i];
      if (!comp) continue;
      var cw = comp.width > 0 ? comp.width : 300;
      var ch = comp.height > 0 ? comp.height : 250;
      var wrap = document.createElement('div');
      wrap.setAttribute('data-adsos-vast-companion', '1');
      wrap.setAttribute('data-companion-id', String(comp.id || ('comp_' + (i + 1))));
      wrap.style.cssText = 'position:relative;display:inline-block;width:' + cw + 'px;height:' + ch + 'px;max-width:100%;overflow:hidden;border-radius:8px;border:1px solid rgba(148,163,184,0.28);background:#0f172a;box-sizing:border-box;';
      var safeStatic = sanitizeVastHref(comp.staticResource);
      var safeIframe = sanitizeVastHref(comp.iframeResource);
      var safeClick = sanitizeVastHref(comp.clickThrough || (parsedVast && parsedVast.clickThrough));
      if (safeStatic) {
        var img = document.createElement('img');
        img.src = safeStatic;
        img.width = cw;
        img.height = ch;
        img.setAttribute('alt', (parsedVast && parsedVast.adTitle) || 'Sponsored companion');
        img.style.cssText = 'display:block;width:100%;height:100%;object-fit:cover;border:0;';
        if (safeClick) {
          var a = document.createElement('a');
          a.href = safeClick;
          a.target = '_blank';
          a.rel = 'noopener noreferrer';
          a.style.cssText = 'display:block;width:100%;height:100%;text-decoration:none;';
          a.onclick = function () {
            if (send && Array.isArray(comp.clickTracking)) {
              for (var ci = 0; ci < comp.clickTracking.length; ci++) {
                void send(comp.clickTracking[ci], { method: 'GET', keepalive: true });
              }
            }
          };
          a.appendChild(img);
          wrap.appendChild(a);
        } else {
          wrap.appendChild(img);
        }
      } else if (safeIframe) {
        var ifr = document.createElement('iframe');
        ifr.src = safeIframe;
        ifr.width = String(cw);
        ifr.height = String(ch);
        ifr.setAttribute('sandbox', 'allow-scripts allow-popups allow-popups-to-escape-sandbox');
        ifr.setAttribute('referrerpolicy', 'no-referrer');
        ifr.setAttribute('loading', 'eager');
        ifr.style.cssText = 'border:0;display:block;width:100%;height:100%;';
        wrap.appendChild(ifr);
      } else if (comp.htmlResource) {
        var hIfr = document.createElement('iframe');
        hIfr.width = String(cw);
        hIfr.height = String(ch);
        hIfr.setAttribute('sandbox', 'allow-popups allow-popups-to-escape-sandbox');
        hIfr.setAttribute('referrerpolicy', 'no-referrer');
        hIfr.style.cssText = 'border:0;display:block;width:100%;height:100%;';
        hIfr.srcdoc = '<!DOCTYPE html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; img-src https: data:; base-uri \'none\'; form-action \'none\'"><style>html,body{margin:0;padding:0;overflow:hidden}</style></head><body>' + String(comp.htmlResource) + '</body></html>';
        wrap.appendChild(hIfr);
      } else {
        continue;
      }
      var compPill = document.createElement('span');
      compPill.style.cssText = 'position:absolute;top:4px;right:4px;z-index:5;background:rgba(15,23,42,0.72);backdrop-filter:blur(6px);color:#f8fafc;border-radius:999px;padding:1px 7px;font:600 10px/1.3 system-ui,-apple-system,sans-serif;pointer-events:none;';
      compPill.textContent = (options.i18n && options.i18n.ad_label) || 'Ad';
      wrap.appendChild(compPill);
      container.appendChild(wrap);
      mounted.push(wrap);
      if (send && comp.tracking && comp.tracking.creativeView) {
        void send(comp.tracking.creativeView, { method: 'GET', keepalive: true });
      }
    }
    return mounted;
  }

  function attachVideoControls(container, videoEl, parsedVast, opts) {
    if (!container || typeof document === 'undefined' || typeof document.createElement !== 'function') {
      return { disconnect: function () {} };
    }
    var options = opts || {};
    var send = options.fetchImpl || (typeof fetch === 'function' ? fetch : null);
    var optSkip = typeof options.skipOffsetSec === 'number' && options.skipOffsetSec >= 0
      ? options.skipOffsetSec
      : (options.decision && typeof options.decision.skipOffsetSec === 'number' && options.decision.skipOffsetSec >= 0
          ? options.decision.skipOffsetSec
          : null);
    var skipSec = parsedVast && typeof parsedVast.skipOffsetSec === 'number' && parsedVast.skipOffsetSec >= 0
      ? parsedVast.skipOffsetSec
      : (optSkip !== null ? optSkip : (typeof options.minSkipSec === 'number' ? options.minSkipSec : null));

    if (container.style) {
      if (!container.style.position) container.style.position = 'relative';
      container.style.isolation = 'isolate';
    }

    // Google-IMA-grade full-frame overlay mounted directly on top of the player container.
    var bar = document.createElement('div');
    bar.setAttribute('data-adsos-vast-controls', '1');
    bar.style.cssText = 'position:absolute;inset:0;z-index:2147483647;display:flex;flex-direction:column;justify-content:space-between;pointer-events:none;box-sizing:border-box;font:12px/1.3 system-ui,-apple-system,sans-serif;color:#f8fafc;';

    var topRow = document.createElement('div');
    topRow.style.cssText = 'pointer-events:auto;display:flex;align-items:center;justify-content:space-between;gap:8px;padding:10px 12px;background:linear-gradient(180deg,rgba(15,23,42,0.76),rgba(15,23,42,0));';

    var left = document.createElement('span');
    left.style.cssText = 'display:inline-flex;align-items:center;gap:8px;flex-wrap:wrap;';
    var adLabelText = (options.i18n && options.i18n.ad_label) || 'Ad';
    var adLabel = document.createElement('span');
    adLabel.setAttribute('data-adsos-vast-countdown', '1');
    adLabel.style.cssText = 'display:inline-flex;align-items:center;gap:5px;padding:4px 10px;border-radius:999px;background:rgba(15,23,42,0.78);backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px);border:1px solid rgba(255,255,255,0.16);color:#f8fafc;font-size:11px;font-weight:600;letter-spacing:0.01em;box-shadow:0 2px 8px rgba(0,0,0,0.28);';
    var initDur = (videoEl && typeof videoEl.duration === 'number' && isFinite(videoEl.duration) && videoEl.duration > 0)
      ? videoEl.duration
      : (parsedVast && typeof parsedVast.durationSec === 'number' && parsedVast.durationSec > 0 ? parsedVast.durationSec : 0);
    adLabel.textContent = initDur > 0 ? (adLabelText + ' · ' + formatVastClock(initDur)) : adLabelText;
    left.appendChild(adLabel);

    var safeClickThrough = sanitizeVastHref(parsedVast && parsedVast.clickThrough);
    if (safeClickThrough) {
      var cta = document.createElement('a');
      cta.href = safeClickThrough;
      cta.target = '_blank';
      cta.rel = 'noopener noreferrer';
      cta.setAttribute('data-adsos-vast-click', '1');
      cta.textContent = ((options.i18n && options.i18n.learn_more) || 'Learn More') + ' ↗';
      cta.style.cssText = 'display:inline-flex;align-items:center;padding:4px 12px;border-radius:999px;background:rgba(255,255,255,0.18);backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px);border:1px solid rgba(255,255,255,0.28);color:#ffffff;font-size:11px;font-weight:600;text-decoration:none;min-height:26px;box-shadow:0 2px 8px rgba(0,0,0,0.24);';
      cta.onclick = function (ev) {
        if (typeof options.onClick === 'function') {
          options.onClick(ev);
        } else if (send && parsedVast && Array.isArray(parsedVast.clickTracking)) {
          for (var ci = 0; ci < parsedVast.clickTracking.length; ci++) {
            void send(parsedVast.clickTracking[ci], { method: 'GET', keepalive: true });
          }
        }
      };
      left.appendChild(cta);
    }

    var safeWhy = sanitizeVastHref(options.whyThisAdUrl);
    if (safeWhy) {
      var why = document.createElement('a');
      why.href = safeWhy;
      why.target = '_blank';
      why.rel = 'noopener noreferrer';
      why.textContent = (options.i18n && options.i18n.why_this_ad) || 'Why this ad';
      why.style.cssText = 'color:#93c5fd;text-decoration:none;font-size:11px;font-weight:500;min-height:24px;display:inline-flex;align-items:center;';
      left.appendChild(why);
    }

    var right = document.createElement('span');
    right.style.cssText = 'display:inline-flex;align-items:center;gap:6px;';

    function makeSvgIcon(svgPaths, sizePx) {
      if (typeof document === 'undefined' || typeof document.createElementNS !== 'function') return null;
      var ns = 'http://www.w3.org/2000/svg';
      var svg = document.createElementNS(ns, 'svg');
      svg.setAttribute('width', String(sizePx || 14));
      svg.setAttribute('height', String(sizePx || 14));
      svg.setAttribute('viewBox', '0 0 16 16');
      svg.setAttribute('aria-hidden', 'true');
      svg.style.cssText = 'display:block;pointer-events:none;';
      for (var i = 0; i < svgPaths.length; i++) {
        var spec = svgPaths[i];
        var el = document.createElementNS(ns, spec.tag);
        var keys = Object.keys(spec.attrs || {});
        for (var k = 0; k < keys.length; k++) {
          el.setAttribute(keys[k], String(spec.attrs[keys[k]]));
        }
        svg.appendChild(el);
      }
      return svg;
    }

    var muteBtn = document.createElement('button');
    muteBtn.type = 'button';
    muteBtn.setAttribute('data-adsos-vast-mute', '1');
    muteBtn.setAttribute('aria-label', 'Toggle audio mute');
    muteBtn.style.cssText = 'display:inline-flex;align-items:center;justify-content:center;width:30px;height:30px;min-width:30px;min-height:30px;border-radius:999px;background:rgba(15,23,42,0.76);backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px);border:1px solid rgba(255,255,255,0.22);color:#ffffff;cursor:pointer;font-size:13px;padding:0;box-shadow:0 2px 8px rgba(0,0,0,0.28);';
    function syncMuteIcon() {
      var isMuted = Boolean(videoEl && videoEl.muted);
      var icon = makeSvgIcon(isMuted ? [
        { tag: 'path', attrs: { d: 'M2.5 6.2h2.6l3.4-2.8v9.2L5.1 9.8H2.5z', fill: 'currentColor' } },
        { tag: 'line', attrs: { x1: '10.6', y1: '5.5', x2: '14.2', y2: '10.5', stroke: '#f87171', 'stroke-width': '1.6', 'stroke-linecap': 'round' } },
        { tag: 'line', attrs: { x1: '14.2', y1: '5.5', x2: '10.6', y2: '10.5', stroke: '#f87171', 'stroke-width': '1.6', 'stroke-linecap': 'round' } },
      ] : [
        { tag: 'path', attrs: { d: 'M2.5 6.2h2.6l3.4-2.8v9.2L5.1 9.8H2.5z', fill: 'currentColor' } },
        { tag: 'path', attrs: { d: 'M10.8 5.4a3.6 3.6 0 0 1 0 5.2', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.5', 'stroke-linecap': 'round' } },
        { tag: 'path', attrs: { d: 'M12.7 3.6a6 6 0 0 1 0 8.8', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.4', 'stroke-linecap': 'round' } },
      ], 15);
      muteBtn.textContent = '';
      if (icon) {
        muteBtn.appendChild(icon);
      } else {
        muteBtn.textContent = isMuted ? 'M' : 'V';
      }
      muteBtn.setAttribute('aria-pressed', isMuted ? 'true' : 'false');
    }
    syncMuteIcon();
    muteBtn.onclick = function (ev) {
      if (ev && typeof ev.stopPropagation === 'function') ev.stopPropagation();
      if (videoEl) {
        videoEl.muted = !videoEl.muted;
        if (!videoEl.muted && typeof videoEl.volume === 'number' && videoEl.volume === 0) {
          videoEl.volume = 0.8;
        }
      }
      syncMuteIcon();
    };
    right.appendChild(muteBtn);

    var reportBtn = document.createElement('button');
    reportBtn.type = 'button';
    reportBtn.setAttribute('data-adsos-vast-feedback', '1');
    reportBtn.setAttribute('aria-label', (options.i18n && options.i18n.report_ad) || 'Report or mute ad');
    var vastInfoSvg = makeSvgIcon([
      { tag: 'circle', attrs: { cx: '8', cy: '8', r: '6.5', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.4' } },
      { tag: 'line', attrs: { x1: '8', y1: '7.2', x2: '8', y2: '11.4', stroke: 'currentColor', 'stroke-width': '1.5', 'stroke-linecap': 'round' } },
      { tag: 'circle', attrs: { cx: '8', cy: '4.7', r: '0.95', fill: 'currentColor' } },
    ], 14);
    if (vastInfoSvg) {
      vastInfoSvg.setAttribute('data-adsos-info-svg', '1');
      reportBtn.appendChild(vastInfoSvg);
    } else {
      reportBtn.textContent = 'i';
    }
    reportBtn.style.cssText = 'display:inline-flex;align-items:center;justify-content:center;width:30px;height:30px;min-width:30px;min-height:30px;border-radius:999px;background:rgba(15,23,42,0.76);backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px);border:1px solid rgba(255,255,255,0.22);color:#e2e8f0;cursor:pointer;font-size:12px;font-weight:700;padding:0;box-shadow:0 2px 8px rgba(0,0,0,0.28);';
    reportBtn.onclick = function (ev) {
      if (ev && typeof ev.stopPropagation === 'function') ev.stopPropagation();
      var ep = String(options.endpoint || '').trim();
      var brandId = options.brandId || options.brand_id || '';
      var payload = {
        request_id: options.requestId || '',
        campaign_id: options.campaignId || '',
        creative_id: options.creativeId || '',
        zone_id: options.zoneId || '',
        site_id: options.siteId || '',
        reason_code: 'repetitive',
        action: 'mute',
      };
      if (brandId) payload.brand_id = brandId;
      var headers = { 'Content-Type': 'application/json' };
      if (brandId) headers['X-AdsOS-Brand-ID'] = brandId;
      if (send && ep) {
        try {
          void send(buildEndpointUrl(ep, '/v1/public/ad-feedback'), { method: 'POST', headers: headers, keepalive: true, body: JSON.stringify(payload) });
        } catch (_) {}
      }
      if (videoEl && typeof videoEl.pause === 'function') videoEl.pause();
      if (typeof options.onFeedback === 'function') options.onFeedback(payload);
      container.innerHTML = '';
      var badge = document.createElement('div');
      badge.setAttribute('data-adsos-feedback-confirmed', '1');
      badge.style.cssText = 'display:flex;align-items:center;justify-content:center;width:100%;height:100%;min-height:120px;background:rgba(15,23,42,0.9);color:#e2e8f0;font:500 13px/1.4 system-ui,sans-serif;border-radius:8px;padding:12px;box-sizing:border-box;';
      badge.textContent = (options.i18n && options.i18n.feedback_submitted) || 'Ad closed · Feedback received ✓';
      container.appendChild(badge);
    };
    right.appendChild(reportBtn);

    topRow.appendChild(left);
    topRow.appendChild(right);
    bar.appendChild(topRow);

    var bottomZone = document.createElement('div');
    bottomZone.style.cssText = 'pointer-events:auto;display:flex;flex-direction:column;gap:8px;background:linear-gradient(0deg,rgba(15,23,42,0.78),rgba(15,23,42,0));padding-top:16px;';

    var skipRow = document.createElement('div');
    skipRow.style.cssText = 'display:flex;align-items:center;justify-content:flex-end;padding:0 12px;';

    var skipBtn = null;
    var progressTrack = document.createElement('div');
    progressTrack.style.cssText = 'width:100%;height:4px;background:rgba(255,255,255,0.22);overflow:hidden;';
    var progressFill = document.createElement('div');
    progressFill.setAttribute('data-adsos-vast-progress', '1');
    progressFill.style.cssText = 'height:100%;width:0%;background:linear-gradient(90deg,#38bdf8,#2563eb);transition:width 0.2s linear;';
    progressTrack.appendChild(progressFill);

    function updateProgressAndClock() {
      var cur = videoEl && typeof videoEl.currentTime === 'number' && isFinite(videoEl.currentTime) ? videoEl.currentTime : 0;
      var dur = (videoEl && typeof videoEl.duration === 'number' && isFinite(videoEl.duration) && videoEl.duration > 0)
        ? videoEl.duration
        : (parsedVast && typeof parsedVast.durationSec === 'number' && parsedVast.durationSec > 0 ? parsedVast.durationSec : 0);
      if (dur > 0) {
        var remTime = Math.max(0, dur - cur);
        adLabel.textContent = adLabelText + ' · ' + formatVastClock(remTime);
        var pct = Math.max(0, Math.min(100, (cur / dur) * 100));
        if (progressFill.style) progressFill.style.width = pct.toFixed(1) + '%';
      }
      syncMuteIcon();
    }

    function updateSkipState() {
      updateProgressAndClock();
      if (!skipBtn || skipSec === null) return;
      var cur = videoEl && typeof videoEl.currentTime === 'number' ? videoEl.currentTime : 0;
      var rem = Math.max(0, Math.ceil(skipSec - cur));
      var baseLabel = (options.i18n && options.i18n.skip_ad) || 'Skip Ad';
      if (rem <= 0) {
        skipBtn.disabled = false;
        skipBtn.textContent = baseLabel + ' ⏭';
        if (skipBtn.style) {
          skipBtn.style.background = '#f8fafc';
          skipBtn.style.color = '#0f172a';
          skipBtn.style.cursor = 'pointer';
          skipBtn.style.borderColor = '#ffffff';
        }
      } else {
        skipBtn.disabled = true;
        skipBtn.textContent = baseLabel + ' in ' + rem + 's';
        if (skipBtn.style) {
          skipBtn.style.background = 'rgba(15,23,42,0.86)';
          skipBtn.style.color = '#e2e8f0';
          skipBtn.style.cursor = 'default';
          skipBtn.style.borderColor = 'rgba(255,255,255,0.28)';
        }
      }
    }

    if (skipSec !== null) {
      skipBtn = document.createElement('button');
      skipBtn.type = 'button';
      skipBtn.setAttribute('data-adsos-vast-skip', '1');
      skipBtn.style.cssText = 'background:rgba(15,23,42,0.86);color:#e2e8f0;border:1px solid rgba(255,255,255,0.28);backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px);border-radius:999px;padding:7px 14px;cursor:pointer;font-size:12px;font-weight:700;min-width:24px;min-height:32px;box-shadow:0 4px 14px rgba(0,0,0,0.34);transition:background 0.15s ease,color 0.15s ease;';
      updateSkipState();
      skipBtn.onclick = function (ev) {
        if (ev && typeof ev.stopPropagation === 'function') ev.stopPropagation();
        if (skipBtn.disabled) return;
        if (send && parsedVast) {
          var skipUrls = [];
          if (parsedVast.wrapperTracking && Array.isArray(parsedVast.wrapperTracking.skip)) {
            skipUrls = skipUrls.concat(parsedVast.wrapperTracking.skip);
          }
          if (parsedVast.tracking && parsedVast.tracking.skip) {
            skipUrls.push(parsedVast.tracking.skip);
          }
          for (var i = 0; i < skipUrls.length; i++) {
            void send(skipUrls[i], { method: 'GET', keepalive: true });
          }
        }
        if (videoEl && typeof videoEl.pause === 'function') videoEl.pause();
        if (typeof options.onSkip === 'function') options.onSkip();
        container.innerHTML = '';
        if (container.style) container.style.display = 'none';
      };
      skipRow.appendChild(skipBtn);
    }

    if (videoEl && typeof videoEl.addEventListener === 'function') {
      videoEl.addEventListener('timeupdate', updateSkipState);
      videoEl.addEventListener('volumechange', syncMuteIcon);
      videoEl.addEventListener('loadedmetadata', updateSkipState);
    }

    bottomZone.appendChild(skipRow);
    bottomZone.appendChild(progressTrack);
    bar.appendChild(bottomZone);
    container.appendChild(bar);

    return {
      bar: bar,
      skipButton: skipBtn,
      reportButton: reportBtn,
      muteButton: muteBtn,
      progressBar: progressFill,
      countdownEl: adLabel,
      updateSkipState: updateSkipState,
      disconnect: function () {
        if (videoEl && typeof videoEl.removeEventListener === 'function') {
          videoEl.removeEventListener('timeupdate', updateSkipState);
          videoEl.removeEventListener('volumechange', syncMuteIcon);
          videoEl.removeEventListener('loadedmetadata', updateSkipState);
        }
      },
    };
  }

  return {
    PLACEMENTS: PLACEMENTS,
    MAX_WRAPPER_DEPTH: MAX_WRAPPER_DEPTH,
    buildVastUrl: buildVastUrl,
    buildVmapUrl: buildVmapUrl,
    buildEndpointUrl: buildEndpointUrl,
    parseVastTimeSeconds: parseVastTimeSeconds,
    parseVastXml: parseVastXml,
    resolveVastXml: resolveVastXml,
    isAllowedVastWrapperUrl: isAllowedVastWrapperUrl,
    parseVmapXml: parseVmapXml,
    createVmapScheduler: createVmapScheduler,
    createSimidSession: createSimidSession,
    appendVastTelemetryParams: appendVastTelemetryParams,
    bindVideoPlayer: bindVideoPlayer,
    attachVideoControls: attachVideoControls,
    renderCompanionAds: renderCompanionAds,
  };
});
