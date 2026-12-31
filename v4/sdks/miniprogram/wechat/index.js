/* AdsOS 4.0 WeChat Mini-Program Native SDK (wx.request) — MIT License */
'use strict';

var COMPLIANCE_I18N_LABELS = {
  'zh-CN': { adLabel: '广告', whyThisAd: '为什么看到此广告', doNotSell: '请勿出售个人信息', aiLabel: '由AI生成', reportOrMute: '举报 / 屏蔽', reportAd: '举报广告', muteAd: '屏蔽此广告', feedbackSubmitted: '已提交反馈', closeAd: '关闭' },
  'zh-TW': { adLabel: '廣告', whyThisAd: '為什麼看到此廣告', doNotSell: '請勿出售個人資訊', aiLabel: '由AI生成', reportOrMute: '檢舉 / 屏蔽', reportAd: '檢舉廣告', muteAd: '屏蔽此廣告', feedbackSubmitted: '已提交回饋', closeAd: '關閉' },
  'en': { adLabel: 'Sponsored', whyThisAd: 'Why this ad', doNotSell: 'Do Not Sell My Info', aiLabel: 'AI-generated', reportOrMute: 'Report / Mute', reportAd: 'Report ad', muteAd: 'Mute this ad', feedbackSubmitted: 'Feedback submitted', closeAd: 'Close' },
  'ja': { adLabel: '広告', whyThisAd: 'この広告について', doNotSell: '個人情報の販売を拒否', aiLabel: 'AI生成', reportOrMute: '報告 / 非表示', reportAd: '広告を報告', muteAd: 'この広告を非表示', feedbackSubmitted: '送信しました', closeAd: '閉じる' },
  'ko': { adLabel: '광고', whyThisAd: '이 광고 정보', doNotSell: '개인정보 판매 거부', aiLabel: 'AI 생성', reportOrMute: '신고 / 숨기기', reportAd: '광고 신고', muteAd: '이 광고 숨기기', feedbackSubmitted: '제출됨', closeAd: '닫기' },
  'es': { adLabel: 'Publicidad', whyThisAd: 'Por qué este anuncio', doNotSell: 'No vender mi información', aiLabel: 'Generado por IA', reportOrMute: 'Reportar / Silenciar', reportAd: 'Reportar anuncio', muteAd: 'Silenciar anuncio', feedbackSubmitted: 'Enviado', closeAd: 'Cerrar' },
  'pt': { adLabel: 'Publicidade', whyThisAd: 'Por que este anúncio', doNotSell: 'Não vender minhas informações', aiLabel: 'Gerado por IA', reportOrMute: 'Denunciar / Silenciar', reportAd: 'Denunciar anúncio', muteAd: 'Silenciar anúncio', feedbackSubmitted: 'Enviado', closeAd: 'Fechar' },
  'ru': { adLabel: 'Реклама', whyThisAd: 'Почему эта реклама', doNotSell: 'Не продавать данные', aiLabel: 'Создано ИИ', reportOrMute: 'Пожаловаться / Скрыть', reportAd: 'Пожаловаться', muteAd: 'Скрыть рекламу', feedbackSubmitted: 'Отправлено', closeAd: 'Закрыть' },
  'de': { adLabel: 'Anzeige', whyThisAd: 'Warum diese Anzeige', doNotSell: 'Daten nicht verkaufen', aiLabel: 'KI-generiert', reportOrMute: 'Melden / Stummschalten', reportAd: 'Anzeige melden', muteAd: 'Anzeige ausblenden', feedbackSubmitted: 'Gesendet', closeAd: 'Schließen' },
  'fr': { adLabel: 'Publicité', whyThisAd: 'Pourquoi cette publicité', doNotSell: 'Ne pas vendre mes infos', aiLabel: 'Généré par IA', reportOrMute: 'Signaler / Masquer', reportAd: 'Signaler', muteAd: 'Masquer cette pub', feedbackSubmitted: 'Envoyé', closeAd: 'Fermer' }
};

function sanitizePassbackHtml(html) {
  var out = String(html || '');
  for (var i = 0; i < 8; i++) {
    var next = out
      .replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, '')
      .replace(/<\/?script\b[^>]*>/gi, '')
      .replace(/(?:[\s/]+)on[a-z0-9_-]*\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
      .replace(/(["'])on[a-z0-9_-]*\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '$1')
      .replace(/(?:javascript|vbscript|data)\s*:/gi, 'about:blank#');
    if (next === out) break;
    out = next;
  }
  return out;
}

function parseQueryParams(rawUrl) {
  var s = String(rawUrl || '');
  var hashIdx = s.indexOf('#');
  if (hashIdx >= 0) s = s.slice(0, hashIdx);
  var qIdx = s.indexOf('?');
  if (qIdx < 0) return {};
  var qs = s.slice(qIdx + 1);
  var out = {};
  if (!qs) return out;
  var parts = qs.split('&');
  for (var i = 0; i < parts.length; i++) {
    var pair = parts[i];
    if (!pair) continue;
    var eq = pair.indexOf('=');
    var rawKey = eq >= 0 ? pair.slice(0, eq) : pair;
    var rawVal = eq >= 0 ? pair.slice(eq + 1) : '';
    var key = rawKey;
    var val = rawVal;
    try { key = decodeURIComponent(rawKey.replace(/\+/g, ' ')); } catch (_) {}
    try { val = decodeURIComponent(rawVal.replace(/\+/g, ' ')); } catch (_) {}
    if (key && out[key] === undefined) out[key] = val;
  }
  return out;
}

function buildQueryString(params) {
  if (!params || typeof params !== 'object') return '';
  var keys = Object.keys(params);
  var pairs = [];
  for (var i = 0; i < keys.length; i++) {
    var k = keys[i];
    var v = params[k];
    if (v === undefined || v === null) continue;
    pairs.push(encodeURIComponent(k) + '=' + encodeURIComponent(String(v)));
  }
  return pairs.join('&');
}

function resolveBrandId(cfg, input) {
  var b = (input && input.brandId !== undefined ? input.brandId : (cfg && cfg.brandId));
  return String(b || '').trim();
}

function buildHeaders(cfg, input, extra) {
  var hdr = Object.assign({ 'Content-Type': 'application/json' }, extra || {});
  var brand = resolveBrandId(cfg, input);
  if (brand) hdr['X-AdsOS-Brand-ID'] = brand;
  return hdr;
}

function normalizeEventsBatchTarget(raw, fallbackEndpoint) {
  var val = String(raw || '').trim();
  if (!val || /[\u0000-\u001F\u007F]/.test(val)) return '';
  var base = String(fallbackEndpoint || '').replace(/\/+$/, '');
  if (val.charAt(0) === '/') {
    if (val.charAt(1) === '/' || val.charAt(1) === '\\') return '';
    if (/\/v1\/events\/batch(?:[/?#]|$)/i.test(val)) return base + val;
    return base + val.replace(/\/+$/, '') + '/v1/events/batch';
  }
  if (!/^https?:\/\//i.test(val)) return '';
  var noHash = val.split('#')[0];
  var pathPart = noHash.split('?')[0].replace(/\/+$/, '');
  if (/\/v1\/events\/batch$/i.test(pathPart)) return noHash;
  return pathPart + '/v1/events/batch';
}

function resolveEventsBatchUrl(cfg, sdkConfig, opts) {
  var c = cfg || {};
  var o = opts || {};
  var ep = String(c.endpoint || '').replace(/\/+$/, '');
  var explicit = o.eventsBatchUrl || o.events_batch_url || o.eventsOrigin || o.events_origin ||
    c.eventsBatchUrl || c.events_batch_url || c.eventsOrigin || c.events_origin || '';
  if (explicit) {
    var normExplicit = normalizeEventsBatchTarget(explicit, ep);
    if (normExplicit) return normExplicit;
  }
  var sc = sdkConfig || o.sdkConfig || c.sdkConfig || null;
  if (sc && typeof sc === 'object') {
    var epMap = sc.endpoints && typeof sc.endpoints === 'object' ? sc.endpoints : null;
    var fromCfg = (epMap && (epMap.events_batch || epMap.eventsBatch)) || sc.events_origin || sc.eventsOrigin || '';
    if (fromCfg) {
      var normCfg = normalizeEventsBatchTarget(fromCfg, ep);
      if (normCfg) return normCfg;
    }
  }
  return ep + '/v1/events/batch';
}

async function fetchSdkConfig(cfg) {
  var reqFn = cfg.request || wxTransport;
  var base = String(cfg.endpoint || '').replace(/\/+$/, '');
  var resp = await reqFn({
    url: base + '/v1/sdk/config',
    method: 'GET',
    headers: buildHeaders(cfg)
  });
  var body = typeof resp.body === 'string'
    ? (function () { try { return JSON.parse(resp.body); } catch (_) { return null; } })()
    : resp.body;
  if (resp.status >= 200 && resp.status < 300 && body && typeof body === 'object') {
    cfg.sdkConfig = body;
  }
  return { status: resp.status, body: body };
}

function wxTransport(opts) {
  return new Promise(function (resolve, reject) {
    if (typeof wx !== 'undefined' && typeof wx.request === 'function') {
      wx.request({
        url: opts.url,
        method: opts.method || 'GET',
        header: opts.headers || {},
        data: opts.body,
        timeout: 5000,
        success: function (res) { resolve({ status: res.statusCode, body: res.data }); },
        fail: reject
      });
      return;
    }
    if (typeof fetch === 'function') {
      fetch(opts.url, {
        method: opts.method || 'GET',
        headers: opts.headers || {},
        body: opts.method === 'GET' ? undefined : JSON.stringify(opts.body)
      }).then(async function (res) {
        var text = await res.text();
        resolve({ status: res.status, body: text });
      }).catch(reject);
      return;
    }
    reject(new Error('wx.request unavailable; provide cfg.request'));
  });
}

function parseProof(trackerUrl) {
  var q = parseQueryParams(trackerUrl);
  return {
    rid: q.rid || '',
    exp: q.exp || '',
    sig: q.sig || ''
  };
}

function normalizeConsent(raw) {
  var c = raw || { region: 'NONE' };
  var out = {
    region: c.region || 'NONE',
    tcf: c.tcf || undefined,
    gpp: c.gpp || undefined,
    gppSid: Array.isArray(c.gppSid) ? c.gppSid.join(',') : (c.gppSid || undefined),
    ccpa: c.ccpa || undefined,
    gpc: Boolean(c.gpc),
    withdrawn: Boolean(c.withdrawn),
    denied: Boolean(c.denied)
  };
  if (Array.isArray(c.purposeConsents)) out.purposeConsents = c.purposeConsents.slice();
  if (c.consentModeV2) out.consentModeV2 = c.consentModeV2;
  if (c.piplConsent !== undefined) out.piplConsent = (out.denied || out.withdrawn) ? false : Boolean(c.piplConsent);
  if (c.piplCrossBorderConsent !== undefined) out.piplCrossBorderConsent = (out.denied || out.withdrawn) ? false : Boolean(c.piplCrossBorderConsent);
  if (c.coppaChildDirected !== undefined) out.coppaChildDirected = Boolean(c.coppaChildDirected);
  if (typeof c.visitorAge === 'number' && c.visitorAge > 0) out.visitorAge = Math.floor(c.visitorAge);
  return out;
}

var viewAnchorCache = {};

function captureAnchorFromResp(requestId, resp) {
  if (!requestId || !resp) return;
  var body = typeof resp.body === 'string' ? (function () { try { return JSON.parse(resp.body); } catch (_) { return null; } })() : resp.body;
  if (!body || typeof body !== 'object') return;
  var first = Array.isArray(body.results) && body.results[0] ? body.results[0] : body;
  if (first && first.view_anchor_sig) {
    viewAnchorCache[requestId] = {
      viewAnchorSig: String(first.view_anchor_sig),
      firstViewableAt: String(first.first_viewable_at || '')
    };
  }
}

function getViewAnchor(requestId) {
  return viewAnchorCache[requestId] || null;
}

function injectClickIdQuery(rawUrl, clickId) {
  var cid = String(clickId || '').trim();
  if (!rawUrl || !cid) return rawUrl;
  if (/[?&]cid=/.test(rawUrl)) return rawUrl;
  var sep = rawUrl.indexOf('?') >= 0 ? '&' : '?';
  return rawUrl + sep + 'cid=' + encodeURIComponent(cid);
}

function resolveSafeLanding(decision) {
  var cand = String(
    (decision && (
      decision.resolvedDeepLinkUrl ||
      decision.resolved_deep_link_url ||
      decision.deepLinkUrl ||
      decision.resolvedLandingUrl ||
      decision.resolved_landing_url ||
      decision.landingUrl
    )) || ''
  ).trim();
  var low = cand.toLowerCase();
  if (low.indexOf('javascript:') === 0 || low.indexOf('data:') === 0 || low.indexOf('vbscript:') === 0 || low.indexOf('//') === 0) {
    var fb = String((decision && (decision.resolvedLandingUrl || decision.resolved_landing_url || decision.landingUrl)) || '').trim();
    return fb.indexOf('https://') === 0 || fb.indexOf('http://') === 0 ? fb : null;
  }
  return cand || null;
}

function resolveDualTrackClick(decision) {
  if (!decision) return null;
  var mode = String(decision.clickNavigationMode || decision.click_navigation_mode || '').trim().toLowerCase();
  var clickId = String(decision.clickId || decision.click_id || '').trim();
  var deepLink = String(decision.resolvedDeepLinkUrl || decision.resolved_deep_link_url || decision.deepLinkUrl || '').trim();
  var landing = String(decision.resolvedLandingUrl || decision.resolved_landing_url || decision.landingUrl || '').trim();
  var redirectUrl = String(decision.clickRedirectUrl || decision.click_redirect_url || '').trim();
  var isHttpLanding = landing.indexOf('https://') === 0 || landing.indexOf('http://') === 0;
  if (mode === 'redirect' || (!mode && !deepLink && redirectUrl && isHttpLanding && !landing.startsWith('/'))) {
    if (redirectUrl.indexOf('https://') === 0 || redirectUrl.indexOf('http://') === 0) {
      return { mode: 'redirect', url: redirectUrl, shouldPostAsyncClick: false, clickId: clickId };
    }
  }
  var safeTarget = resolveSafeLanding(decision);
  if (!safeTarget) return null;
  return {
    mode: 'direct_async',
    url: injectClickIdQuery(safeTarget, clickId),
    shouldPostAsyncClick: true,
    clickId: clickId
  };
}

function collectMiniAppSession(cfg, input) {
  var c = cfg || {};
  var inp = input || {};
  var api = inp.runtimeApi || c.runtimeApi || (typeof wx !== 'undefined' ? wx : null);
  var deviceInfo = {};
  var appBaseInfo = {};
  var sysInfo = {};
  var launchOpts = {};
  if (api && typeof api === 'object') {
    try { if (typeof api.getDeviceInfo === 'function') deviceInfo = api.getDeviceInfo() || {}; } catch (_) {}
    try { if (typeof api.getAppBaseInfo === 'function') appBaseInfo = api.getAppBaseInfo() || {}; } catch (_) {}
    try { if (typeof api.getSystemInfoSync === 'function') sysInfo = api.getSystemInfoSync() || {}; } catch (_) {}
    try { if (typeof api.getLaunchOptionsSync === 'function') launchOpts = api.getLaunchOptionsSync() || {}; } catch (_) {}
  }
  var rawPlatform = String(deviceInfo.platform || sysInfo.platform || '').trim();
  var normPlatform = rawPlatform.toLowerCase();
  var isDevtools = normPlatform === 'devtools' || normPlatform === 'ide' || normPlatform === 'simulator';
  var rawBench = deviceInfo.benchmarkLevel !== undefined ? deviceInfo.benchmarkLevel : sysInfo.benchmarkLevel;
  var benchNum = rawBench !== undefined && rawBench !== null && rawBench !== '' ? Number(rawBench) : NaN;
  var sdkVersion = String(appBaseInfo.SDKVersion || sysInfo.SDKVersion || '').trim();
  var rawScene = launchOpts.scene !== undefined ? launchOpts.scene : (inp.scene !== undefined ? inp.scene : undefined);
  var sceneNum = rawScene !== undefined && rawScene !== null && rawScene !== '' ? Number(rawScene) : NaN;
  var appId = String(inp.appId || c.appId || (appBaseInfo.host && appBaseInfo.host.appId) || '').trim();
  var openId = String(inp.openId || inp.userKey || '').trim();
  var session = {
    platform: 'wechat',
    is_devtools: isDevtools
  };
  if (appId) session.app_id = appId;
  if (openId) session.openid_present = true;
  if (rawPlatform) session.runtime_platform = rawPlatform;
  if (isFinite(benchNum)) session.benchmark_level = Math.trunc(benchNum);
  if (isFinite(sceneNum)) session.scene = Math.trunc(sceneNum);
  if (sdkVersion) session.sdk_version = sdkVersion;
  return session;
}

function mergeHonestMiniAppSession(runtimeSession, callerSession) {
  var rt = runtimeSession || { platform: 'wechat', is_devtools: false };
  var cs = callerSession && typeof callerSession === 'object' ? callerSession : {};
  var merged = Object.assign({}, cs, {
    platform: 'wechat',
    is_devtools: Boolean(rt.is_devtools || cs.is_devtools)
  });
  if (rt.runtime_platform) {
    if (rt.is_devtools || !merged.runtime_platform) {
      merged.runtime_platform = rt.runtime_platform;
    }
  }
  if (rt.app_id && !merged.app_id) merged.app_id = rt.app_id;
  if (rt.openid_present && merged.openid_present === undefined) merged.openid_present = true;
  if (rt.benchmark_level !== undefined && merged.benchmark_level === undefined) merged.benchmark_level = rt.benchmark_level;
  if (rt.scene !== undefined && merged.scene === undefined) merged.scene = rt.scene;
  if (rt.sdk_version && !merged.sdk_version) merged.sdk_version = rt.sdk_version;
  return merged;
}

async function requestAd(cfg, input) {
  var reqFn = cfg.request || wxTransport;
  var base = String(cfg.endpoint).replace(/\/$/, '');
  var brand = resolveBrandId(cfg, input);
  var now = (cfg.now || Date.now)();
  var requestId = (input && input.requestId) || ('wx_' + Number(now).toString(36) + '_' + Math.random().toString(36).slice(2, 10));
  var miniappSession = mergeHonestMiniAppSession(
    collectMiniAppSession(cfg, input),
    input && (input.miniappSession || input.miniapp_session)
  );
  var dev = {
    type: 'mobile',
    os: 'wechat_miniprogram',
    language: (input && input.language) || 'zh-CN'
  };
  if (input && (input.code2session || (input.attestation && input.attestation.token))) {
    dev.attestation = {
      kind: 'wechat_session',
      token: input.code2session || input.attestation.token,
      app_id: input.appId || cfg.appId || ''
    };
  }
  var body = {
    requestId: requestId,
    siteId: input.siteId,
    zoneId: input.zoneId,
    publisherId: input.publisherId || '',
    userKey: input.openId || input.userKey || '',
    device: dev,
    miniapp_session: miniappSession,
    geo: { country: input.country || 'CN' },
    consent: normalizeConsent(input.consent)
  };
  if (input && input.presentation) body.presentation = String(input.presentation);
  if (brand) body.brand_id = brand;
  var resp = await reqFn({
    url: base + '/v1/ad/request',
    method: 'POST',
    headers: buildHeaders(cfg, input),
    body: body
  });
  if (resp.status === 204) return { filled: false };
  if (resp.status !== 200) throw new Error('wechat requestAd HTTP ' + resp.status);
  var parsed = typeof resp.body === 'string' ? JSON.parse(resp.body) : resp.body;
  var dec = parsed && parsed.decision;
  var rawPb = (parsed && parsed.passback_html) || (dec && (dec.passbackHtml || dec.passback_html)) || '';
  if ((parsed && parsed.passback) || (dec && dec.passback) || (parsed && parsed.fill === false && rawPb)) {
    return {
      filled: false,
      passback: true,
      passbackHtml: sanitizePassbackHtml(rawPb),
      reason: (parsed && parsed.reason) || (dec && dec.reason) || 'no_fill',
      decision: dec
    };
  }
  return { filled: true, decision: dec };
}

async function trackEvent(cfg, decision, eventType, opts) {
  if (!decision || decision.passback) return { status: 204, body: null };
  var reqFn = cfg.request || wxTransport;
  var base = String(cfg.endpoint).replace(/\/$/, '');
  var o = opts || {};
  var url = eventType === 'click'
    ? (decision.trackers && decision.trackers.click)
    : (eventType === 'viewability'
      ? (decision.trackers && decision.trackers.viewability)
      : (decision.trackers && decision.trackers.impression));
  var proof = parseProof(url || '');
  var reqId = decision.requestId || proof.rid;
  var seedToken = decision.viewAnchorToken || decision.view_anchor_token || '';
  if (seedToken && reqId && !viewAnchorCache[reqId]) {
    viewAnchorCache[reqId] = { viewAnchorSig: String(seedToken), firstViewableAt: '' };
  }
  var ev = {
    request_id: proof.rid,
    event_type: eventType,
    exp: proof.exp,
    sig: proof.sig,
    publisher_type: o.publisherType || 'mini_app'
  };
  if (eventType === 'impression') ev.rendered = o.rendered !== false;
  if (eventType === 'viewability') {
    var saved = viewAnchorCache[reqId] || {};
    var anchorSig = o.viewAnchorSig || o.view_anchor_sig || saved.viewAnchorSig || seedToken || '';
    var firstAt = o.firstViewableAt || o.first_viewable_at || saved.firstViewableAt || '';
    ev.visible_ratio_bps = typeof o.visibleRatioBps === 'number' ? o.visibleRatioBps : 10000;
    ev.continuous_visible_ms = typeof o.continuousVisibleMs === 'number' ? o.continuousVisibleMs : 1000;
    ev.page_visible = o.pageVisible !== false;
    ev.occluded = false;
    if (anchorSig) ev.view_anchor_sig = String(anchorSig);
    if (firstAt) ev.first_viewable_at = String(firstAt);
  }
  if (eventType === 'click') {
    var clickId = String(decision.clickId || decision.click_id || o.clickId || '').trim();
    if (clickId) ev.event_id = clickId;
    if (typeof o.timeToClickMs === 'number') ev.time_to_click_ms = o.timeToClickMs;
    if (typeof o.visibleRatioBps === 'number') ev.visible_ratio_bps = o.visibleRatioBps;
    ev.page_visible = o.pageVisible !== false;
  }
  var runtimeSession = collectMiniAppSession(cfg, o);
  var mergedTypeSignals = Object.assign({}, o.typeSignals || {});
  mergedTypeSignals.miniapp_session = mergeHonestMiniAppSession(
    runtimeSession,
    (o.typeSignals && o.typeSignals.miniapp_session) || o.miniappSession || o.miniapp_session
  );
  ev.type_signals = mergedTypeSignals;
  var resp = await reqFn({
    url: resolveEventsBatchUrl(cfg, o.sdkConfig, o),
    method: 'POST',
    headers: buildHeaders(cfg),
    body: { events: [ev] }
  });
  captureAnchorFromResp(reqId, resp);
  return resp;
}

async function reportAd(cfg, input) {
  var reqFn = cfg.request || wxTransport;
  var base = String(cfg.endpoint).replace(/\/$/, '');
  var inp = input || {};
  var d = inp.decision || {};
  var brand = resolveBrandId(cfg, inp);
  var body = {
    request_id: d.requestId || inp.requestId || '',
    campaign_id: d.campaignId || inp.campaignId || '',
    creative_id: d.creativeId || inp.creativeId || '',
    site_id: inp.siteId || '',
    zone_id: inp.zoneId || '',
    publisher_id: inp.publisherId || '',
    reason_code: inp.reasonCode || 'misleading',
    action: inp.action || 'report',
    comment: inp.comment || '',
    page_url: inp.pageUrl || '',
    user_key: inp.userKey || ''
  };
  if (brand) body.brand_id = brand;
  return reqFn({
    url: base + '/v1/public/ad-feedback',
    method: 'POST',
    headers: buildHeaders(cfg, inp),
    body: body
  });
}

async function submitCmpReceipt(cfg, input) {
  var reqFn = cfg.request || wxTransport;
  var base = String(cfg.endpoint).replace(/\/$/, '');
  var inp = input || {};
  var brand = resolveBrandId(cfg, inp);
  var body = {
    receipt_id: inp.receiptId || '',
    site_id: inp.siteId || '',
    zone_id: inp.zoneId || '',
    user_key: inp.userKey || '',
    cmp_vendor: inp.cmpVendor || 'wechat_mp',
    consent_mode: inp.consentMode || 'contextual_only',
    region: inp.region || 'PIPL',
    gdpr_applies: Boolean(inp.gdprApplies),
    tcf_string: inp.tcfString || '',
    us_privacy: inp.usPrivacy || '',
    gpp_string: inp.gppString || '',
    purposes: inp.purposes || {}
  };
  if (brand) body.brand_id = brand;
  return reqFn({
    url: base + '/v1/public/cmp/receipt',
    method: 'POST',
    headers: buildHeaders(cfg, inp),
    body: body
  });
}

async function verifyMiniAppSession(cfg, publisherId, appId, codeOrToken) {
  var reqFn = cfg.request || wxTransport;
  var base = String(cfg.endpoint).replace(/\/$/, '');
  var ch = await reqFn({
    url: base + '/v1/attestation/challenge',
    method: 'POST',
    headers: buildHeaders(cfg),
    body: { platform: 'wechat', publisher_id: publisherId, app_id: appId }
  });
  var chBody = typeof ch.body === 'string' ? JSON.parse(ch.body || '{}') : (ch.body || {});
  var verifyRes = await reqFn({
    url: base + '/v1/attestation/verify',
    method: 'POST',
    headers: buildHeaders(cfg),
    body: {
      platform: 'wechat',
      publisher_id: publisherId,
      app_id: appId,
      nonce_id: chBody.nonce_id || '',
      token: codeOrToken
    }
  });
  return Object.assign({}, verifyRes, {
    nonceId: chBody.nonce_id || '',
    attestation: { kind: 'wechat_session', token: codeOrToken, app_id: appId || '' }
  });
}

async function requestVast(cfg, input) {
  var reqFn = cfg.request || wxTransport;
  var base = String(cfg.endpoint).replace(/\/$/, '');
  var brand = resolveBrandId(cfg, input);
  var qParams = {
    site: (input && input.siteId) || '',
    zone: (input && input.zoneId) || '',
    placement: (input && input.placement) || 'in_stream'
  };
  if (brand) qParams.brand_id = brand;
  return reqFn({
    url: base + '/v1/vast?' + buildQueryString(qParams),
    method: 'GET',
    headers: buildHeaders(cfg, input, { 'Accept': 'application/xml' })
  });
}

async function releaseReservation(cfg, decision, reason) {
  if (!decision || decision.passback) return { status: 204 };
  var reqFn = cfg.request || wxTransport;
  var base = String(cfg.endpoint).replace(/\/$/, '');
  var proof = parseProof(decision && decision.trackers ? decision.trackers.impression : '');
  return reqFn({
    url: base + '/v1/reservations/release',
    method: 'POST',
    headers: buildHeaders(cfg),
    body: {
      request_id: proof.rid,
      exp: proof.exp,
      sig: proof.sig,
      reason: reason || 'no_render'
    }
  });
}

var SAFE_STYLE_TOKEN_RE = /^[A-Za-z0-9#(),.% _:/'"-]{1,128}$/;

function sanitizeStyleTokenValue(raw) {
  var val = String(raw == null ? '' : raw).trim();
  if (!val || val.length > 128) return '';
  var low = val.toLowerCase();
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

function resolveZoneControls(source) {
  var raw = source && typeof source === 'object'
    ? (source.zoneControls || source.zone_controls || source)
    : null;
  if (!raw || typeof raw !== 'object') return {};
  var themeRaw = String(raw.themeMode || raw.theme_mode || '').toLowerCase().trim();
  var themeMode = (themeRaw === 'light' || themeRaw === 'dark' || themeRaw === 'custom' || themeRaw === 'auto_host') ? themeRaw : '';
  var radiusPx = Number(raw.borderRadiusPx != null ? raw.borderRadiusPx : raw.border_radius_px);
  var closeDelay = Number(raw.closeDelaySec != null ? raw.closeDelaySec : raw.close_delay_sec);
  var vMuted = raw.videoStartMuted != null ? raw.videoStartMuted : raw.video_start_muted;
  var req1px = raw.appNativeRequireViewport1px != null ? raw.appNativeRequireViewport1px : raw.app_native_require_viewport_1px;
  return {
    themeMode: themeMode,
    bgColor: sanitizeStyleTokenValue(raw.bgColor || raw.bg_color),
    textColor: sanitizeStyleTokenValue(raw.textColor || raw.text_color),
    accentColor: sanitizeStyleTokenValue(raw.accentColor || raw.accent_color),
    borderRadiusPx: isFinite(radiusPx) && radiusPx >= 0 ? Math.min(64, Math.floor(radiusPx)) : null,
    fontFamily: sanitizeStyleTokenValue(raw.fontFamily || raw.font_family),
    closeable: typeof raw.closeable === 'boolean' ? raw.closeable : null,
    closeDelaySec: isFinite(closeDelay) && closeDelay >= 0 ? Math.min(5, Math.floor(closeDelay)) : null,
    videoStartMuted: typeof vMuted === 'boolean' ? vMuted : null,
    appNativeRequireViewport1px: typeof req1px === 'boolean' ? req1px : null
  };
}

function resolveRewardDisplay(decision, locale) {
  var isZh = String(locale || 'zh-CN').indexOf('zh') === 0;
  var rp = decision && (decision.rewardPolicy || decision.reward_policy);
  var amount = rp ? Number(rp.rewardAmount != null ? rp.rewardAmount : rp.reward_amount) : 0;
  var item = rp ? String(rp.rewardItem || rp.reward_item || '').trim() : '';
  var hasPolicy = Boolean(rp && ((isFinite(amount) && amount > 0) || item));
  var rewardLabel = hasPolicy
    ? ('+' + (isFinite(amount) && amount > 0 ? Math.round(amount) : '') + (item ? ((isFinite(amount) && amount > 0 ? ' ' : '') + item) : '')).trim()
    : '';
  return {
    hasPolicy: hasPolicy,
    rewardAmount: isFinite(amount) && amount > 0 ? Math.round(amount) : 0,
    rewardItem: item,
    rewardLabel: rewardLabel,
    formatWatching: function (rem) {
      if (hasPolicy && rewardLabel) {
        return isZh ? ('观看 ' + rem + 's 领 ' + rewardLabel) : ('Watch ' + rem + 's for ' + rewardLabel);
      }
      return isZh ? ('观看 ' + rem + 's 解锁奖励') : ('Reward in ' + rem + 's');
    },
    formatUnlocked: function () {
      if (hasPolicy && rewardLabel) {
        return isZh ? (rewardLabel + ' 已解锁 ✓') : (rewardLabel + ' Unlocked ✓');
      }
      return isZh ? '已解锁奖励 ✓' : 'Reward Unlocked ✓';
    }
  };
}

var hiddenCreativeExpiry = {};

function creativeHideKey(decision) {
  if (!decision || typeof decision !== 'object') return '';
  return String(decision.campaignId || decision.campaign_id || decision.creativeId || decision.creative_id || decision.requestId || '').trim();
}

function recordCreativeClickHide(decision, nowMs) {
  var sec = Number(decision && (decision.hideAfterClickSec != null ? decision.hideAfterClickSec : decision.hide_after_click_sec));
  var key = creativeHideKey(decision);
  if (!key || !isFinite(sec) || sec <= 0) return false;
  hiddenCreativeExpiry[key] = (typeof nowMs === 'number' ? nowMs : Date.now()) + Math.floor(sec) * 1000;
  return true;
}

function isCreativeHidden(decision, nowMs) {
  var key = creativeHideKey(decision);
  if (!key) return false;
  var now = typeof nowMs === 'number' ? nowMs : Date.now();
  var until = hiddenCreativeExpiry[key] || 0;
  if (until > now) return true;
  if (until > 0) delete hiddenCreativeExpiry[key];
  return false;
}

function clearHiddenCreatives() {
  hiddenCreativeExpiry = {};
}

function resolveStyleTokens(style, opts) {
  var raw = style && typeof style === 'object'
    ? (style.tokens && typeof style.tokens === 'object' ? style.tokens : style)
    : {};
  var clean = {};
  var keys = Object.keys(raw);
  for (var i = 0; i < keys.length; i++) {
    var nk = String(keys[i] || '').toLowerCase().trim();
    if (!nk || nk === 'layout' || nk === 'tokens') continue;
    var nv = sanitizeStyleTokenValue(raw[keys[i]]);
    if (nv) clean[nk] = nv;
  }
  function parseLum(rawColor) {
    var s = String(rawColor || '').trim().toLowerCase();
    var r = 0, g = 0, b = 0;
    var hx = s.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/);
    var rg = s.match(/^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/);
    if (hx) {
      var h = hx[1];
      if (h.length === 3) { r = parseInt(h[0] + h[0], 16); g = parseInt(h[1] + h[1], 16); b = parseInt(h[2] + h[2], 16); }
      else { r = parseInt(h.slice(0, 2), 16); g = parseInt(h.slice(2, 4), 16); b = parseInt(h.slice(4, 6), 16); }
    } else if (rg) { r = Number(rg[1]); g = Number(rg[2]); b = Number(rg[3]); }
    else return null;
    function lin(v) { var c = v / 255; return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); }
    return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
  }
  function contrastFor(bg, fb) {
    var lum = parseLum(bg);
    if (lum === null) return fb;
    return (lum + 0.05) / (0.00881 + 0.05) >= 1.05 / (lum + 0.05) ? '#0f172a' : '#ffffff';
  }
  var zc = resolveZoneControls(opts && (opts.zoneControls || opts.zone_controls));
  var customBgHint = zc.bgColor || clean.bg_color || clean.bg || clean.background || clean.surface_color || '';
  var customBgLum = customBgHint ? parseLum(customBgHint) : null;
  var themeHint = (zc.themeMode === 'dark' || zc.themeMode === 'light')
    ? zc.themeMode
    : ((opts && opts.theme) || clean.theme || clean.mode || (customBgLum !== null && customBgLum < 0.22 ? 'dark' : 'light'));
  var theme = String(themeHint).toLowerCase() === 'dark' ? 'dark' : 'light';
  var isDark = theme === 'dark';
  var ctaBg = zc.accentColor || clean.cta_bg || clean.ctabg || clean.accent_color || clean.accent || (isDark ? '#2563eb' : '#1d4ed8');
  var rewardBg = clean.reward_bg || '#fbbf24';
  return {
    theme: theme,
    bgColor: zc.bgColor || clean.bg_color || clean.bg || clean.background || (isDark ? '#0f172a' : '#ffffff'),
    surfaceColor: zc.bgColor || clean.surface_color || clean.card_bg || (isDark ? '#1e293b' : '#ffffff'),
    textColor: zc.textColor || clean.text_color || clean.text || clean.color || (isDark ? '#f8fafc' : '#0f172a'),
    mutedColor: clean.muted_color || clean.muted || (isDark ? '#cbd5e1' : '#475569'),
    borderColor: clean.border_color || clean.border || (isDark ? '#334155' : '#e2e8f0'),
    borderRadius: (zc.borderRadiusPx != null ? (zc.borderRadiusPx + 'px') : '') || clean.border_radius || clean.radius || '12px',
    ctaBg: ctaBg,
    ctaText: clean.cta_text || clean.cta_color || clean.ctatext || contrastFor(ctaBg, '#ffffff'),
    badgeBg: clean.badge_bg || 'rgba(15, 23, 42, 0.82)',
    badgeText: clean.badge_text || clean.badge_color || '#f8fafc',
    rewardBg: rewardBg,
    rewardText: clean.reward_text || contrastFor(rewardBg, '#0f172a'),
    fontFamily: zc.fontFamily || clean.font_family || ''
  };
}

function buildStyleVarString(style, opts) {
  var t = resolveStyleTokens(style, opts);
  var parts = [
    '--adsos-bg:' + t.bgColor,
    '--adsos-surface:' + t.surfaceColor,
    '--adsos-text:' + t.textColor,
    '--adsos-muted:' + t.mutedColor,
    '--adsos-border:' + t.borderColor,
    '--adsos-radius:' + t.borderRadius,
    '--adsos-cta-bg:' + t.ctaBg,
    '--adsos-cta-text:' + t.ctaText,
    '--adsos-badge-bg:' + t.badgeBg,
    '--adsos-badge-text:' + t.badgeText,
    '--adsos-reward-bg:' + t.rewardBg,
    '--adsos-reward-text:' + t.rewardText
  ];
  if (t.fontFamily) parts.push('--adsos-font:' + t.fontFamily);
  return parts.join(';') + ';';
}

function resolvePresentation(decision, explicit) {
  var raw = String(explicit || (decision && (decision.presentation || decision.format)) || 'banner').toLowerCase().trim();
  if (raw.indexOf('reward') >= 0) return 'rewarded';
  if (raw.indexOf('interstitial') >= 0 || raw.indexOf('modal') >= 0 || raw.indexOf('splash') >= 0 || raw.indexOf('app_open') >= 0 || raw.indexOf('appopen') >= 0) return 'interstitial';
  if (raw.indexOf('dpa') >= 0 || raw.indexOf('carousel') >= 0 || raw.indexOf('catalog') >= 0 || raw.indexOf('product') >= 0) return 'dpa';
  if (decision && Array.isArray(decision.products) && decision.products.length > 0 && raw.indexOf('banner') < 0) return 'dpa';
  if (raw.indexOf('native') >= 0 || raw.indexOf('feed') >= 0 || raw.indexOf('card') >= 0) return 'native';
  return 'banner';
}

var claimedRewardRequests = Object.create(null);
var rewardClaimInFlight = Object.create(null);

function parseRewardClaimResult(resp, decision) {
  var status = resp && typeof resp.status === 'number' ? resp.status : 0;
  var body = resp && typeof resp.body === 'string'
    ? (function () { try { return JSON.parse(resp.body); } catch (_) { return null; } })()
    : (resp && resp.body && typeof resp.body === 'object' ? resp.body : null);
  var first = body && Array.isArray(body.results) && body.results[0] && typeof body.results[0] === 'object'
    ? body.results[0]
    : body;
  var rewardStatus = String((first && first.reward_status) || (body && body.reward_status) || '').trim().toLowerCase();
  var rewardId = String((first && first.reward_id) || (body && body.reward_id) || '').trim();
  var explicitClaim = first && typeof first.reward_claimed === 'boolean'
    ? first.reward_claimed
    : (body && typeof body.reward_claimed === 'boolean' ? body.reward_claimed : undefined);
  var reasons = first && Array.isArray(first.reasons) ? first.reasons.map(function (r) { return String(r).toLowerCase(); }) : [];
  var isRewardReplay = rewardStatus === 'replay';
  var isBillingReplay = Boolean((first && first.replay === true) || reasons.indexOf('duplicate_completion') >= 0);
  var httpOk = status >= 200 && status < 300;
  var rejected = !httpOk || explicitClaim === false || rewardStatus === 'rejected' || rewardStatus === 'denied' || rewardStatus === 'invalid' || rewardStatus === 'failed' || (first && first.ok === false) || (body && body.ok === false);
  var rp = decision && (decision.rewardPolicy || decision.reward_policy);
  var strictVerify = Boolean(rp && String(rp.verifyMode || rp.verify_mode || '').toLowerCase() === 'server_strict');
  var freshRewardClaim = explicitClaim === true || rewardStatus === 'claimed';
  var rewardClaimed = !rejected && !isRewardReplay && (
    freshRewardClaim ||
    (!isBillingReplay && !strictVerify && explicitClaim === undefined && httpOk)
  );
  var effectiveStatus = rewardStatus || (isRewardReplay || (isBillingReplay && !freshRewardClaim) ? 'replay' : '');
  return { status: status, rewardClaimed: rewardClaimed, rewardStatus: effectiveStatus, rewardId: rewardId, body: body };
}

async function trackVastComplete(cfg, decision, completionPctBps, eventType) {
  if (!decision || decision.passback) return { status: 204, body: null, rewardClaimed: false, rewardStatus: 'passback', rewardId: '' };
  var reqFn = cfg.request || wxTransport;
  var url = (decision.trackers && (decision.trackers.complete || decision.trackers.progress || decision.trackers.viewability || decision.trackers.impression)) || '';
  var proof = parseProof(url);
  var reqId = String(decision.requestId || proof.rid || '').trim();
  var reqKey = reqId ? (String((cfg && cfg.endpoint) || '').replace(/\/+$/, '') + '|' + reqId) : '';
  if (reqKey && claimedRewardRequests[reqKey]) {
    return { status: 200, body: null, rewardClaimed: false, rewardStatus: 'replay', rewardId: '' };
  }
  if (reqKey && rewardClaimInFlight[reqKey]) {
    var shared = await rewardClaimInFlight[reqKey];
    return Object.assign({}, shared, {
      rewardClaimed: false,
      rewardStatus: shared.rewardClaimed ? 'replay' : shared.rewardStatus
    });
  }
  var runClaim = (async function () {
    var runtimeSession = collectMiniAppSession(cfg, {});
    var resp = await reqFn({
      url: resolveEventsBatchUrl(cfg),
      method: 'POST',
      headers: buildHeaders(cfg),
      body: {
        events: [{
          request_id: proof.rid,
          event_type: eventType || (decision.videoUrl ? 'vast_complete' : 'reward_complete'),
          exp: proof.exp,
          sig: proof.sig,
          publisher_type: 'mini_app',
          completion_pct_bps: typeof completionPctBps === 'number' ? completionPctBps : 10000,
          visible_ratio_bps: 10000,
          page_visible: true,
          type_signals: { miniapp_session: runtimeSession }
        }]
      }
    });
    var parsed = Object.assign({}, resp, parseRewardClaimResult(resp, decision));
    if (reqKey && parsed.rewardClaimed) {
      claimedRewardRequests[reqKey] = true;
    }
    return parsed;
  })();
  if (reqKey) rewardClaimInFlight[reqKey] = runClaim;
  try {
    return await runClaim;
  } finally {
    if (reqKey && rewardClaimInFlight[reqKey] === runClaim) {
      delete rewardClaimInFlight[reqKey];
    }
  }
}

module.exports = {
  license: 'MIT',
  platform: 'wechat',
  COMPLIANCE_I18N_LABELS: COMPLIANCE_I18N_LABELS,
  sanitizePassbackHtml: sanitizePassbackHtml,
  sanitizeStyleTokenValue: sanitizeStyleTokenValue,
  resolveZoneControls: resolveZoneControls,
  resolveRewardDisplay: resolveRewardDisplay,
  recordCreativeClickHide: recordCreativeClickHide,
  isCreativeHidden: isCreativeHidden,
  clearHiddenCreatives: clearHiddenCreatives,
  resolveStyleTokens: resolveStyleTokens,
  buildStyleVarString: buildStyleVarString,
  resolvePresentation: resolvePresentation,
  normalizeConsent: normalizeConsent,
  collectMiniAppSession: collectMiniAppSession,
  parseProof: parseProof,
  getViewAnchor: getViewAnchor,
  injectClickIdQuery: injectClickIdQuery,
  resolveSafeLanding: resolveSafeLanding,
  resolveDualTrackClick: resolveDualTrackClick,
  resolveEventsBatchUrl: resolveEventsBatchUrl,
  fetchSdkConfig: fetchSdkConfig,
  requestAd: requestAd,
  trackEvent: trackEvent,
  trackVastComplete: trackVastComplete,
  reportAd: reportAd,
  reportAdFeedback: reportAd,
  submitCmpReceipt: submitCmpReceipt,
  verifyMiniAppSession: verifyMiniAppSession,
  requestVast: requestVast,
  releaseReservation: releaseReservation
};
