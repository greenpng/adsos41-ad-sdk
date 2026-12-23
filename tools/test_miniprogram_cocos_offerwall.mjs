#!/usr/bin/env node
/**
 * AdsOS 4.1 Mini-Program (WeChat / Alipay / Douyin) + Cocos / Cocos-Creator +
 * Offerwall + All-10-SDK Offline Smoke Verification Harness.
 * Zero external npm dependencies; runs on Node 22+ across Linux/macOS/Windows.
 */
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const execFileAsync = promisify(execFile);
const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const sdksRoot = path.join(repoRoot, 'v4', 'sdks');

async function runNodeCmd(label, args) {
  const { stdout, stderr } = await execFileAsync(process.execPath, args, {
    cwd: repoRoot,
    maxBuffer: 10 * 1024 * 1024,
  });
  console.log(`[PASS] ${label}`);
  if (stdout && stdout.trim()) {
    const lines = stdout.trim().split('\n');
    console.log('  ' + lines[lines.length - 1]);
  }
  if (stderr && stderr.trim() && !stderr.includes('ExperimentalWarning')) {
    console.error('  stderr:', stderr.trim());
  }
}

function startLocalWireServer() {
  const calls = [];
  const srv = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
    });
    req.on('end', () => {
      const urlPath = (req.url || '').split('?')[0];
      const body = raw ? JSON.parse(raw) : {};
      calls.push({ method: req.method, path: urlPath, headers: req.headers, body });
      const base = `http://127.0.0.1:${srv.address().port}`;
      if (urlPath === '/v1/ad/request') {
        const rid = body.requestId || 'mp_req_1';
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          ok: true,
          requestId: rid,
          decision: {
            requestId: rid,
            auctionId: 'auc_mp_1',
            campaignId: 'cmp_mp_1',
            creativeId: 'cre_mp_1',
            billingModel: 'CPM',
            format: '300x250',
            width: 300,
            height: 250,
            kind: 'image',
            imageUrl: 'https://cdn.adsos.invalid/banner.png',
            landingUrl: 'https://advertiser.adsos.invalid/offer',
            clickId: `clk_${rid}`,
            viewAnchorToken: `vas_${rid}`,
            compliance: {
              matched_packs: ['CN_PIPL_AD_ICP', 'GLOBAL_SANCTIONS_AML_TAX'],
              privacy_mode: 'contextual_only',
              ad_label_required: true,
              ad_label_text: '广告',
              one_click_close_required: true,
            },
            trackers: {
              impression: `${base}/v1/imp?rid=${rid}&exp=1999999999&sig=sigimp`,
              viewability: `${base}/v1/view?rid=${rid}&exp=1999999999&sig=sigview`,
              click: `${base}/v1/click?rid=${rid}&exp=1999999999&sig=sigclk`,
            },
          },
        }));
        return;
      }
      if (urlPath === '/v1/events/batch') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          ok: true,
          results: (body.events || []).map((ev) => ({
            ok: true,
            event_type: ev.event_type,
            request_id: ev.request_id,
            view_anchor_sig: ev.view_anchor_sig || 'vas_srv',
            first_viewable_at: new Date().toISOString(),
          })),
        }));
        return;
      }
      if (urlPath === '/v1/offerwall/callback') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, task_id: body.task_id, rewarded: true }));
        return;
      }
      if (
        urlPath === '/v1/reservations/release' ||
        urlPath === '/v1/public/ad-feedback' ||
        urlPath === '/v1/public/cmp/receipt' ||
        urlPath === '/v1/attestation/challenge' ||
        urlPath === '/v1/attestation/verify'
      ) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, nonce_id: 'att_nonce_1', verified: true }));
        return;
      }
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end('{"ok":false,"error":"not_found"}');
    });
  });
  return new Promise((resolve) => {
    srv.listen(0, '127.0.0.1', () => resolve({ srv, calls, endpoint: `http://127.0.0.1:${srv.address().port}` }));
  });
}

async function testMiniProgramWrapperTransports(endpoint, calls) {
  const { AdsosWeChatClient } = require(path.join(sdksRoot, 'wechat', 'index.js'));
  const { AdsosAlipayClient } = require(path.join(sdksRoot, 'alipay', 'index.js'));
  const { AdsosDouyinClient } = require(path.join(sdksRoot, 'douyin', 'index.js'));

  const makeBridgeTransport = (statusField) => (opts) => {
    fetch(opts.url, {
      method: opts.method || 'POST',
      headers: opts.header || opts.headers || { 'Content-Type': 'application/json' },
      body: opts.method === 'GET' ? undefined : JSON.stringify(opts.data),
    })
      .then(async (resp) => {
        const data = resp.status === 204 ? null : await resp.json().catch(() => null);
        opts.success({ [statusField]: resp.status, data });
      })
      .catch((err) => opts.fail && opts.fail(err));
  };

  // WeChat wx.request transport
  globalThis.wx = { request: makeBridgeTransport('statusCode') };
  const wxCli = new AdsosWeChatClient(endpoint);
  const wxRes = await wxCli.requestAd({ siteId: 's_wx', zoneId: 'z_wx', openId: 'o_wx_1' });
  assert.equal(wxRes.status, 200);
  assert.equal(wxRes.body.decision.campaignId, 'cmp_mp_1');
  const wxImp = await wxCli.trackImpression(wxRes.body.decision, 'wx_app_1', true);
  assert.equal(wxImp.status, 200);
  const wxFb = await wxCli.reportAd({ requestId: wxRes.body.decision.requestId, reasonCode: 'misleading', action: 'report' });
  assert.equal(wxFb.status, 200);
  const wxCmp = await wxCli.submitCmpReceipt({ siteId: 's_wx', consentMode: 'contextual_only', region: 'CN' });
  assert.equal(wxCmp.status, 200);
  delete globalThis.wx;

  // Alipay my.request transport
  globalThis.my = { request: makeBridgeTransport('status') };
  const myCli = new AdsosAlipayClient(endpoint);
  const myRes = await myCli.requestAd({ siteId: 's_my', zoneId: 'z_my', openId: 'o_my_1' });
  assert.equal(myRes.status, 200);
  const myImp = await myCli.trackImpression(myRes.body.decision, 'my_app_1', true);
  assert.equal(myImp.status, 200);
  delete globalThis.my;

  // Douyin tt.request transport
  globalThis.tt = { request: makeBridgeTransport('statusCode') };
  const ttCli = new AdsosDouyinClient(endpoint);
  const ttRes = await ttCli.requestAd({ siteId: 's_tt', zoneId: 'z_tt', openId: 'o_tt_1' });
  assert.equal(ttRes.status, 200);
  const ttImp = await ttCli.trackImpression(ttRes.body.decision, 'tt_app_1', true);
  assert.equal(ttImp.status, 200);
  delete globalThis.tt;

  assert.ok(calls.some((c) => c.path === '/v1/ad/request' && c.body.siteId === 's_wx'));
  assert.ok(calls.some((c) => c.path === '/v1/ad/request' && c.body.siteId === 's_my'));
  assert.ok(calls.some((c) => c.path === '/v1/ad/request' && c.body.siteId === 's_tt'));
  console.log('[PASS] WeChat (wx.request), Alipay (my.request), Douyin (tt.request) wrapper round-trips');
}

async function testOfferwallSdk(endpoint, calls) {
  const { AdsosOfferwallClient } = require(path.join(sdksRoot, 'offerwall', 'index.js'));
  const ow = new AdsosOfferwallClient(endpoint, 'br_ow');
  const offerRes = await ow.requestOffer({
    siteId: 's_ow',
    zoneId: 'z_ow',
    publisherId: 'p_ow',
    userId: 'u_ow_1',
  });
  assert.equal(offerRes.status, 200);
  assert.equal(offerRes.body.decision.campaignId, 'cmp_mp_1');

  const cbRes = await ow.submitTaskCallback({
    publisherId: 'p_ow',
    siteId: 's_ow',
    zoneId: 'z_ow',
    campaignId: 'cmp_mp_1',
    taskId: 'task_42',
    userId: 'u_ow_1',
    nonce: 'n_42',
    payoutMicros: 500000,
    currency: 'USD',
    signature: 'sig_test_42',
  });
  assert.equal(cbRes.status, 200);
  assert.equal(cbRes.body.rewarded, true);

  const fbRes = await ow.reportAd({ requestId: offerRes.body.decision.requestId, reasonCode: 'irrelevant', action: 'mute' });
  assert.equal(fbRes.status, 200);

  const cmpRes = await ow.submitCmpReceipt({ siteId: 's_ow', consentMode: 'contextual_only', region: 'US' });
  assert.equal(cmpRes.status, 200);

  const cbCall = calls.find((c) => c.path === '/v1/offerwall/callback');
  assert.ok(cbCall && cbCall.headers['x-adsos-brand-id'] === 'br_ow' && cbCall.body.task_id === 'task_42');
  console.log('[PASS] Offerwall SDK requestOffer + submitTaskCallback + reportAd + submitCmpReceipt');
}

async function testCocosAdapter(endpoint) {
  const modPath = path.join(sdksRoot, 'cocos', 'src', 'AdsosCocosAdapter.ts');
  const code = `
    import assert from 'node:assert/strict';
    import { AdsosCocosAdapter } from ${JSON.stringify(modPath)};
    const adapter = new AdsosCocosAdapter(${JSON.stringify(endpoint)}, 'br_cocos');
    const r = await adapter.requestRewardedAd({ siteId: 's_cc', zoneId: 'z_cc', publisherId: 'p_cc', userKey: 'u_cc' });
    assert.equal(r.status, 200);
    assert.equal(r.body.decision.campaignId, 'cmp_mp_1');
    const hb = await adapter.sendGameHeartbeat(r.body.decision.requestId, '1999999999', 'sigview');
    assert.equal(hb.status, 200);
    const fb = await adapter.reportAd({ requestId: r.body.decision.requestId, reasonCode: 'misleading', action: 'report' });
    assert.equal(fb.status, 200);
    const rel = await adapter.releaseOnNoRender(r.body.decision.requestId, '1999999999', 'sigimp', 'scene_unloaded');
    assert.equal(rel, 200);
    console.log('cocos-adapter ok');
  `;
  await runNodeCmd('Cocos Adapter (AdsosCocosAdapter.ts)', ['--experimental-strip-types', '--input-type=module', '-e', code]);
}

async function testTwoBrandEventsOriginRouting() {
  const websdk = require(path.join(repoRoot, 'v4', 'websdk', 'assets', 'adsos.js'));
  const { AdsosWeChatClient } = require(path.join(sdksRoot, 'wechat', 'index.js'));
  const uni = require(path.join(sdksRoot, 'uni-app', 'src', 'adsos.js'));

  const seen = [];
  const makeDecision = (rid) => ({
    requestId: rid,
    trackers: {
      impression: `https://display.example.com/v1/imp?rid=${rid}&exp=1999999999&sig=sigimp`,
      viewability: `https://display.example.com/v1/view?rid=${rid}&exp=1999999999&sig=sigview`,
      click: `https://display.example.com/v1/click?rid=${rid}&exp=1999999999&sig=sigclk`,
    },
  });
  const mockFetch = async (url, init) => {
    const body = init && init.body ? JSON.parse(init.body) : null;
    seen.push({ url, method: (init && init.method) || 'GET' });
    if (String(url).endsWith('/v1/sdk/config')) {
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({
          events_origin: 'https://events-cfg.example.com',
          endpoints: { events_batch: 'https://events-cfg.example.com/v1/events/batch' },
        }),
      };
    }
    if (String(url).endsWith('/v1/ad/request')) {
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ ok: true, decision: makeDecision((body && body.requestId) || 'req_p26') }),
      };
    }
    return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true, results: [{ ok: true }] }) };
  };

  // WebSDK Brand A vs Brand B vs default fallback vs sdkConfig auto-routing
  const brandA = websdk.createPublisherSdk({
    endpoint: 'https://display.example.com',
    eventsOrigin: 'https://events-a.example.com',
    brandId: 'br_a',
    siteId: 's_a',
    zoneId: 'z_a',
    fetchImpl: mockFetch,
  });
  const brandB = websdk.createPublisherSdk({
    endpoint: 'https://display.example.com',
    eventsOrigin: 'https://events-b.example.com',
    brandId: 'br_b',
    siteId: 's_b',
    zoneId: 'z_b',
    fetchImpl: mockFetch,
  });
  const brandDef = websdk.createPublisherSdk({
    endpoint: 'https://display.example.com',
    siteId: 's_d',
    zoneId: 'z_d',
    fetchImpl: mockFetch,
  });
  const brandAutoCfg = websdk.createPublisherSdk({
    endpoint: 'https://display.example.com',
    siteId: 's_c',
    zoneId: 'z_c',
    fetchImpl: mockFetch,
  });

  await brandA.requestAd({ requestId: 'req_a' });
  await brandA.trackImpression({ rendered: true });
  await brandB.requestAd({ requestId: 'req_b' });
  await brandB.trackImpression({ rendered: true });
  await brandDef.requestAd({ requestId: 'req_d' });
  await brandDef.trackImpression({ rendered: true });
  await brandAutoCfg.fetchConfig();
  await brandAutoCfg.requestAd({ requestId: 'req_c' });
  await brandAutoCfg.trackImpression({ rendered: true });

  assert.deepEqual(seen.map((s) => s.url), [
    'https://display.example.com/v1/ad/request',
    'https://events-a.example.com/v1/events/batch',
    'https://display.example.com/v1/ad/request',
    'https://events-b.example.com/v1/events/batch',
    'https://display.example.com/v1/ad/request',
    'https://display.example.com/v1/events/batch',
    'https://display.example.com/v1/sdk/config',
    'https://display.example.com/v1/ad/request',
    'https://events-cfg.example.com/v1/events/batch',
  ]);

  // WeChat & uni-app two-brand routing verification
  const wxUrls = [];
  const wxTransport = (opts) => {
    wxUrls.push(opts.url);
    if (opts.url.endsWith('/v1/ad/request')) {
      opts.success({ statusCode: 200, data: { ok: true, decision: makeDecision('req_wx_p26') } });
      return;
    }
    opts.success({ statusCode: 200, data: { ok: true } });
  };
  const wxA = new AdsosWeChatClient({ endpoint: 'https://display.example.com', eventsOrigin: 'https://events-a.example.com', brandId: 'br_a', transport: wxTransport });
  const wxB = new AdsosWeChatClient({ endpoint: 'https://display.example.com', eventsOrigin: 'https://events-b.example.com', brandId: 'br_b', transport: wxTransport });
  const wxD = new AdsosWeChatClient('https://display.example.com', wxTransport);
  const resWxA = await wxA.requestAd({ siteId: 's_a', zoneId: 'z_a' });
  await wxA.trackImpression(resWxA.body.decision, 'app_a', true);
  const resWxB = await wxB.requestAd({ siteId: 's_b', zoneId: 'z_b' });
  await wxB.trackImpression(resWxB.body.decision, 'app_b', true);
  const resWxD = await wxD.requestAd({ siteId: 's_d', zoneId: 'z_d' });
  await wxD.trackImpression(resWxD.body.decision, 'app_d', true);
  assert.deepEqual(wxUrls, [
    'https://display.example.com/v1/ad/request',
    'https://events-a.example.com/v1/events/batch',
    'https://display.example.com/v1/ad/request',
    'https://events-b.example.com/v1/events/batch',
    'https://display.example.com/v1/ad/request',
    'https://display.example.com/v1/events/batch',
  ]);

  assert.equal(uni.resolveEventsBatchUrl({ endpoint: 'https://display.example.com', eventsOrigin: 'https://events-a.example.com' }), 'https://events-a.example.com/v1/events/batch');
  assert.equal(uni.resolveEventsBatchUrl({ endpoint: 'https://display.example.com', eventsOrigin: 'https://events-b.example.com' }), 'https://events-b.example.com/v1/events/batch');
  assert.equal(uni.resolveEventsBatchUrl({ endpoint: 'https://display.example.com' }), 'https://display.example.com/v1/events/batch');

  console.log('[PASS] P2-6 two-brand eventsOrigin + sdkConfig + fallback routing (WebSDK, WeChat, uni-app)');
}

async function testWebPushServiceWorkerSafety() {
  const swPath = path.join(repoRoot, 'v4', 'websdk', 'assets', 'adsos-sw.js');
  const prevSelf = globalThis.self;
  const prevFetch = globalThis.fetch;
  const prevWarn = console.warn;
  const prevError = console.error;
  const warnings = [];
  const errors = [];
  const fetched = [];
  const listeners = {};
  const notifications = [];

  try {
    console.warn = (...args) => warnings.push(args.map(String).join(' '));
    console.error = (...args) => errors.push(args.map(String).join(' '));
    globalThis.self = {
      location: { origin: 'https://pub.example.com' },
      addEventListener(name, fn) { listeners[name] = fn; },
      registration: {
        showNotification: async (title, opts) => { notifications.push({ title, opts }); },
      },
      clients: {
        openWindow: async () => ({}),
      },
    };
    globalThis.fetch = async (url, init) => {
      fetched.push({ url, init });
      if (url.includes('/fail-500')) return { ok: false, status: 503 };
      if (url.includes('/net-err')) throw new Error('simulated_network_drop');
      return { ok: true, status: 200 };
    };

    delete require.cache[require.resolve(swPath)];
    const sw = require(swPath);
    assert.equal(typeof sw.resolveSafeApiBase, 'function', 'adsos-sw.js must export resolveSafeApiBase');
    assert.equal(typeof sw.sendPushEventBeacon, 'function', 'adsos-sw.js must export sendPushEventBeacon');

    // 1. Valid same-origin & explicit HTTPS allowlisted api_base
    assert.equal(sw.resolveSafeApiBase('https://pub.example.com/edge/'), 'https://pub.example.com/edge');
    assert.equal(
      sw.resolveSafeApiBase('https://api.trusted-ads.example/push', ['https://api.trusted-ads.example']),
      'https://api.trusted-ads.example/push',
    );
    // 2. Untrusted origins, insecure http, credentials, and javascript: MUST fail closed
    assert.equal(sw.resolveSafeApiBase('https://evil.example'), '');
    assert.equal(sw.resolveSafeApiBase('http://evil.invalid'), '');
    assert.equal(sw.resolveSafeApiBase('javascript:alert(1)'), '');
    assert.equal(sw.resolveSafeApiBase('https://user:pass@pub.example.com'), '');

    // 3. sendPushEventBeacon MUST block untrusted api_base without calling fetch & log warning
    const blockedRes = await sw.sendPushEventBeacon('https://evil.example', 'br_a', 'del_blocked', 'clicked');
    assert.equal(blockedRes.ok, false);
    assert.equal(blockedRes.reason, 'untrusted_api_base');
    assert.equal(fetched.length, 0, 'untrusted api_base must never trigger fetch');
    assert.ok(warnings.some((w) => w.includes('untrusted api_base')), 'blocked api_base must log warning');

    // 4. Valid same-origin beacon succeeds
    const okRes = await sw.sendPushEventBeacon('https://pub.example.com', 'br_a', 'del_ok', 'clicked');
    assert.equal(okRes.ok, true);
    assert.equal(okRes.status, 200);
    assert.equal(fetched.length, 1);
    assert.equal(fetched[0].url, 'https://pub.example.com/v1/push/event');
    assert.equal(fetched[0].init.headers['X-AdsOS-Brand-ID'], 'br_a');

    // 5. Explicit allowlisted HTTPS origin succeeds
    const allowedRes = await sw.sendPushEventBeacon('https://api.trusted-ads.example', 'br_b', 'del_allow', 'shown', {
      allowedOrigins: ['https://api.trusted-ads.example'],
    });
    assert.equal(allowedRes.ok, true);
    assert.equal(fetched[1].url, 'https://api.trusted-ads.example/v1/push/event');

    // 6. HTTP error & network error surface structured error + console logs (no silent swallow)
    const httpErrRes = await sw.sendPushEventBeacon('https://pub.example.com/fail-500', 'br_a', 'del_500', 'clicked');
    assert.equal(httpErrRes.ok, false);
    assert.equal(httpErrRes.reason, 'http_error');
    assert.equal(httpErrRes.status, 503);
    assert.ok(warnings.some((w) => w.includes('non-ok response')), 'non-ok beacon response must log warning');

    const netErrRes = await sw.sendPushEventBeacon('https://pub.example.com/net-err', 'br_a', 'del_net', 'clicked');
    assert.equal(netErrRes.ok, false);
    assert.equal(netErrRes.reason, 'network_error');
    assert.ok(String(netErrRes.error).includes('simulated_network_drop'));
    assert.ok(errors.some((e) => e.includes('delivery failed')), 'network error must log console.error');

    // 7. Push event listener sanitizes untrusted api_base in stored notification data
    assert.equal(typeof listeners.push, 'function', 'push event listener must be registered');
    let waitPromise = null;
    listeners.push({
      data: {
        json: () => ({
          title: 'Promo',
          delivery_id: 'del_push_evil',
          brand_id: 'br_a',
          api_base: 'https://evil.example',
          click_url: 'javascript:alert(1)',
        }),
      },
      waitUntil(p) { waitPromise = p; },
    });
    await waitPromise;
    assert.equal(notifications.length, 1);
    assert.equal(notifications[0].opts.data.api_base, '', 'push handler must sanitize untrusted api_base');
    assert.ok(!fetched.some((f) => f.url.includes('evil.example')), 'push handler must never exfiltrate to evil.example');
  } finally {
    globalThis.self = prevSelf;
    globalThis.fetch = prevFetch;
    console.warn = prevWarn;
    console.error = prevError;
  }
  console.log('[PASS] DEEP-SDK-01 adsos-sw.js api_base origin validation & error surfacing');
}

async function testCmpMidSessionRevocationE2E() {
  const cmpPath = path.join(repoRoot, 'v4', 'websdk', 'assets', 'adsos-cmp.js');
  const webSdkPath = path.join(repoRoot, 'v4', 'websdk', 'assets', 'adsos.js');

  const prevLocalStorage = globalThis.localStorage;
  const prevDocument = globalThis.document;
  const prevCustomEvent = globalThis.CustomEvent;
  const prevAdsOSCMP = globalThis.AdsOSCMP;
  const prevAdsosCMP = globalThis.AdsosCMP;
  const prevTcf = globalThis.__tcfapi;
  const prevGpp = globalThis.__gpp;
  const prevRtVid = globalThis.__adsosRtVid;
  const prevDataLayer = globalThis.dataLayer;

  const store = new Map();
  const docListeners = new Map();
  const dispatchedEvents = [];
  const receiptPosts = [];
  const adReqPayloads = [];

  try {
    globalThis.localStorage = {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k),
    };
    globalThis.CustomEvent = class CustomEvent {
      constructor(type, init) {
        this.type = type;
        this.detail = init ? init.detail : undefined;
      }
    };
    globalThis.document = {
      addEventListener: (type, fn) => {
        if (!docListeners.has(type)) docListeners.set(type, new Set());
        docListeners.get(type).add(fn);
      },
      removeEventListener: (type, fn) => {
        if (docListeners.has(type)) docListeners.get(type).delete(fn);
      },
      dispatchEvent: (ev) => {
        dispatchedEvents.push(ev);
        const set = docListeners.get(ev.type);
        if (set) {
          for (const fn of set) fn(ev);
        }
        return true;
      },
    };
    globalThis.dataLayer = [];
    globalThis.__adsosRtVid = 'vis_personalized_session_42';
    delete globalThis.__tcfapi;
    delete globalThis.__gpp;

    delete require.cache[require.resolve(cmpPath)];
    delete require.cache[require.resolve(webSdkPath)];
    const cmp = require(cmpPath);
    const websdk = require(webSdkPath);

    const mockCmpFetch = async (url, init) => {
      const parsed = init && init.body ? JSON.parse(init.body) : {};
      receiptPosts.push({ url, body: parsed });
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({
          receipt_id: `rcpt_${receiptPosts.length}`,
          receipt_token: `rtok_${receiptPosts.length}`,
          consent_mode: parsed.consent_mode,
        }),
      };
    };

    const mockAdFetch = async (url, init) => {
      const parsed = init && init.body ? JSON.parse(init.body) : {};
      adReqPayloads.push({ url, body: parsed });
      const respObj = {
        ok: true,
        requestId: parsed.requestId || 'req_cmp_e2e',
        decision: {
          requestId: parsed.requestId || 'req_cmp_e2e',
          campaignId: 'cmp_1',
          creativeId: 'cre_1',
          format: '300x250',
          width: 300,
          height: 250,
          kind: 'image',
        },
      };
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify(respObj),
        json: async () => respObj,
      };
    };

    // Step 1: Initialize CMP + Publisher SDK + TCF listener
    cmp.init({
      region: 'GDPR',
      endpoint: 'https://display.example.com',
      brandId: 'br_cmp_e2e',
      siteId: 'site_cmp_1',
      zoneId: 'zone_cmp_1',
      autoOpen: false,
      fetchImpl: mockCmpFetch,
    });

    const tcfSnapshots = [];
    globalThis.__tcfapi('addEventListener', 2, (tcData, ok) => {
      if (ok) tcfSnapshots.push(tcData);
    });

    const client = websdk.createPublisherSdk({
      endpoint: 'https://display.example.com',
      brandId: 'br_cmp_e2e',
      siteId: 'site_cmp_1',
      zoneId: 'zone_cmp_1',
      fetchImpl: mockAdFetch,
    });

    // Step 2: User grants full consent -> personalized tracking & visitorId enabled
    const grantedSig = cmp.acceptAll();
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(grantedSig.consentModeV2.ad_personalization, 'granted');
    assert.equal(grantedSig.consentModeV2.ad_user_data, 'granted');
    assert.equal(grantedSig.ccpa, '1YNN');
    assert.equal(cmp.getConsentPayload().consent_mode, 'personalized');
    assert.equal(tcfSnapshots[tcfSnapshots.length - 1].purpose.consents[1], true);

    await client.requestAd({ requestId: 'req_before_revoke' });
    assert.equal(adReqPayloads.length, 1);
    assert.equal(
      adReqPayloads[0].body.visitorId || adReqPayloads[0].body.visitor_id,
      'vis_personalized_session_42',
      'before revocation, personalized visitorId should be sent',
    );

    // Step 3: Mid-session consent revocation (rejectAll -> withdrawn)
    const revokedSig = cmp.rejectAll();
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(revokedSig.consentModeV2.ad_personalization, 'denied');
    assert.equal(revokedSig.consentModeV2.ad_user_data, 'denied');
    assert.equal(revokedSig.consentModeV2.ad_storage, 'denied');
    assert.equal(revokedSig.ccpa, '1YYN');
    assert.equal(cmp.getConsentPayload().consent_mode, 'withdrawn', 'revoking prior personalized consent must emit withdrawn');
    assert.equal(tcfSnapshots[tcfSnapshots.length - 1].purpose.consents[1], false, 'TCF purpose 1 consent must flip false on revocation');
    assert.equal(tcfSnapshots[tcfSnapshots.length - 1].purpose.consents[3], false, 'TCF purpose 3 consent must flip false on revocation');
    assert.ok(receiptPosts.some((p) => p.body.consent_mode === 'withdrawn'), 'CMP receipt API must record withdrawn receipt');
    assert.ok(
      globalThis.dataLayer.some((entry) => entry && entry.adsos_consent && entry.adsos_consent.ad_personalization === 'denied'),
      'dataLayer must reflect denied consent after mid-session revocation',
    );
    assert.ok(dispatchedEvents.some((ev) => ev.type === 'adsos:cmp:updated' && ev.detail && ev.detail.consent_mode === 'withdrawn'));

    // Step 4: Subsequent ad request in the SAME session MUST block personalized visitorId!
    await client.requestAd({ requestId: 'req_after_revoke' });
    assert.equal(adReqPayloads.length, 2);
    const postRevokeBody = adReqPayloads[1].body;
    assert.ok(!postRevokeBody.visitorId && !postRevokeBody.visitor_id, 'personalized visitorId MUST be stripped after mid-session revocation');
    assert.equal(postRevokeBody.consent.consentModeV2.ad_personalization, 'denied');
    assert.equal(postRevokeBody.consent.ccpa, '1YYN');

    // Step 5: Mid-session savePreferences toggle back to granted then revoke via savePreferences({ personalized: false })
    cmp.acceptAll();
    const partialRevoke = cmp.savePreferences({ personalized: false, piplConsent: false, doNotSell: true });
    assert.equal(partialRevoke.consentModeV2.ad_personalization, 'denied');
    assert.equal(cmp.getConsentPayload().consent_mode, 'withdrawn');
    await client.requestAd({ requestId: 'req_after_save_revoke' });
    assert.ok(!adReqPayloads[2].body.visitorId && !adReqPayloads[2].body.visitor_id, 'savePreferences revocation must also block personalized tracking');
  } finally {
    globalThis.localStorage = prevLocalStorage;
    globalThis.document = prevDocument;
    globalThis.CustomEvent = prevCustomEvent;
    globalThis.AdsOSCMP = prevAdsOSCMP;
    globalThis.AdsosCMP = prevAdsosCMP;
    globalThis.__tcfapi = prevTcf;
    globalThis.__gpp = prevGpp;
    globalThis.__adsosRtVid = prevRtVid;
    globalThis.dataLayer = prevDataLayer;
  }
  console.log('[PASS] DEEP-GAP-04 adsos-cmp.js mid-session consent revocation E2E (consent -> revoke -> personalized tracking blocked)');
}

async function main() {
  // 1. Run built-in Mini-Program & uni-app unit suites
  await runNodeCmd('Mini-Program WeChat unit tests', ['--test', path.join(sdksRoot, 'miniprogram', 'wechat', 'test', 'wechat.test.js')]);
  await runNodeCmd('Mini-Program Alipay unit tests', ['--test', path.join(sdksRoot, 'miniprogram', 'alipay', 'test', 'alipay.test.js')]);
  await runNodeCmd('Mini-Program Douyin unit tests', ['--test', path.join(sdksRoot, 'miniprogram', 'douyin', 'test', 'douyin.test.js')]);
  await runNodeCmd('uni-app JS unit tests', ['--test', path.join(sdksRoot, 'uni-app', 'test', 'adsos.test.js')]);

  // 2. Run Cocos-Creator TypeScript unit suite
  await runNodeCmd('Cocos-Creator TypeScript unit tests', ['--experimental-strip-types', '--test', path.join(sdksRoot, 'cocos-creator', 'test', 'client.test.ts')]);

  // 3. Run wrapper transport + Cocos adapter + Offerwall wire round-trips
  const { srv, calls, endpoint } = await startLocalWireServer();
  try {
    await testMiniProgramWrapperTransports(endpoint, calls);
    await testOfferwallSdk(endpoint, calls);
    await testCocosAdapter(endpoint);
  } finally {
    await new Promise((resolve) => srv.close(resolve));
  }

  // 4. Two-brand eventsOrigin / sdkConfig / fallback routing check (P2-6)
  await testTwoBrandEventsOriginRouting();

  // 5. DEEP-SDK-01 Web Push Service Worker safety & DEEP-GAP-04 CMP mid-session consent revocation E2E
  await testWebPushServiceWorkerSafety();
  await testCmpMidSessionRevocationE2E();

  // 6. Run All-10-Host-SDK offline smoke harness
  await runNodeCmd('All-10-Host-SDK smoke harness (--offline)', [path.join(sdksRoot, 'smoke', 'run_sdk_smoke.mjs'), '--offline']);

  console.log('ALL MINI-PROGRAM / COCOS / OFFERWALL / 10-SDK SMOKE CHECKS PASSED');
}

main().catch((err) => {
  console.error('FAIL:', err);
  process.exit(1);
});
