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

  // 5. Run All-10-Host-SDK offline smoke harness
  await runNodeCmd('All-10-Host-SDK smoke harness (--offline)', [path.join(sdksRoot, 'smoke', 'run_sdk_smoke.mjs'), '--offline']);

  console.log('ALL MINI-PROGRAM / COCOS / OFFERWALL / 10-SDK SMOKE CHECKS PASSED');
}

main().catch((err) => {
  console.error('FAIL:', err);
  process.exit(1);
});
