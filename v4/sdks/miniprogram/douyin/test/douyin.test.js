'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const dySdk = require('../index.js');

test('Douyin Mini-Program SDK sends X-AdsOS-Brand-ID, douyin_session attestation, and PIPL consent', async () => {
  const seen = [];
  const srv = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      const body = raw ? JSON.parse(raw) : {};
      seen.push({ url: req.url, brand: req.headers['x-adsos-brand-id'], body });
      if (req.url === '/v1/ad/request') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          ok: true,
          decision: {
            requestId: body.requestId,
            compliance: { matched_packs: ['CN_PIPL_AD_ICP'], privacy_mode: 'contextual_only', ad_label_required: true, ad_label_text: '广告' },
            trackers: {
              impression: `https://ads.example/v1/imp?rid=${body.requestId}&exp=1999999999&sig=i`,
              viewability: `https://ads.example/v1/view?rid=${body.requestId}&exp=1999999999&sig=v`,
              click: `https://ads.example/v1/click?rid=${body.requestId}&exp=1999999999&sig=c`
            }
          }
        }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{"ok":true}');
    });
  });

  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  try {
    const port = srv.address().port;
    const reqAdapter = async (opts) => {
      const r = await fetch(opts.url, { method: opts.method, headers: opts.headers, body: JSON.stringify(opts.body) });
      return { status: r.status, body: await r.text() };
    };
    const res = await dySdk.requestAd(
      { endpoint: `http://127.0.0.1:${port}`, brandId: 'br_dy', request: reqAdapter },
      { siteId: 's_dy', zoneId: 'z_dy', ttSession: 'dy_sess_777', consent: { region: 'PIPL', piplConsent: true, piplCrossBorderConsent: false, purposeConsents: ['ads'] } }
    );
    assert.equal(res.filled, true);
    assert.equal(seen[0].brand, 'br_dy');
    assert.equal(seen[0].body.device.attestation.kind, 'douyin_session');
    assert.equal(seen[0].body.consent.piplCrossBorderConsent, false);
    assert.deepEqual(seen[0].body.consent.purposeConsents, ['ads']);
    assert.deepEqual(res.decision.compliance.matched_packs, ['CN_PIPL_AD_ICP']);
    const vast = await dySdk.requestVast({ endpoint: `http://127.0.0.1:${port}`, brandId: 'br_dy', request: reqAdapter }, { siteId: 's_dy', zoneId: 'z_dy' });
    assert.equal(vast.status, 200);
    assert.ok(seen.some((s) => s.url.startsWith('/v1/vast?')));
    const rel = await dySdk.releaseReservation({ endpoint: `http://127.0.0.1:${port}`, brandId: 'br_dy', request: reqAdapter }, res.decision, 'no_render');
    assert.equal(rel.status, 200);
    assert.ok(seen.some((s) => s.url === '/v1/reservations/release' && s.body.reason === 'no_render'));

    const lenBefore = seen.length;
    await dySdk.requestAd({ endpoint: `http://127.0.0.1:${port}`, request: reqAdapter }, { siteId: 's_dy', zoneId: 'z_dy' });
    assert.equal(seen[lenBefore].brand, undefined);
    assert.equal(seen[lenBefore].body.brand_id, undefined);
    assert.equal(seen[lenBefore].body.consent.region, 'NONE');

    const fb = await dySdk.reportAd({ endpoint: `http://127.0.0.1:${port}`, request: reqAdapter }, { decision: res.decision, reasonCode: 'misleading', action: 'report' });
    assert.equal(fb.status, 200);
    assert.ok(seen.some((s) => s.url === '/v1/public/ad-feedback'));

    const cmp = await dySdk.submitCmpReceipt({ endpoint: `http://127.0.0.1:${port}`, request: reqAdapter }, { siteId: 's_dy', consentMode: 'pipl' });
    assert.equal(cmp.status, 200);
    assert.ok(seen.some((s) => s.url === '/v1/public/cmp/receipt'));
  } finally {
    srv.close();
  }
});

test('Douyin Mini-Program Wave 16 3A: dual-track click_id, two-phase view_anchor_sig, and /v1/attestation/*', async () => {
  const seen = [];
  const srv = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      const body = raw ? JSON.parse(raw) : {};
      seen.push({ url: req.url, body });
      if (req.url === '/v1/attestation/challenge') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, nonce_id: 'n_dy' }));
        return;
      }
      if (req.url === '/v1/attestation/verify') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, verified: true }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, view_anchor_sig: 'vsig_dy_1' }));
    });
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  try {
    const port = srv.address().port;
    const reqAdapter = async (opts) => {
      const r = await fetch(opts.url, { method: opts.method, headers: opts.headers, body: JSON.stringify(opts.body) });
      return { status: r.status, body: await r.text() };
    };
    const cfg = { endpoint: `http://127.0.0.1:${port}`, request: reqAdapter };
    const ver = await dySdk.verifyMiniAppSession(cfg, 'p_dy', 'dy_app_1', 'att_dy_tok');
    assert.equal(ver.nonceId, 'n_dy');
    assert.equal(ver.attestation.token, 'att_dy_tok');

    const dec = {
      requestId: 'r_dy_3a',
      clickId: 'clk_dy_3a',
      clickNavigationMode: 'direct_async',
      clickRedirectUrl: 'https://ads.example/v1/click?rid=r_dy_3a',
      resolvedLandingUrl: 'https://adv.example/dy?cid=clk_dy_3a',
      resolvedDeepLinkUrl: 'snssdk1128://aweme/detail?cid=clk_dy_3a',
      viewAnchorToken: 'dummy_anchor_dy',
      trackers: {
        impression: 'https://ads.example/v1/imp?rid=r_dy_3a&exp=1999999999&sig=i',
        viewability: 'https://ads.example/v1/view?rid=r_dy_3a&exp=1999999999&sig=v',
        click: 'https://ads.example/v1/click?rid=r_dy_3a&exp=1999999999&sig=c',
      },
    };
    const plan = dySdk.resolveDualTrackClick(dec);
    assert.equal(plan.mode, 'direct_async');
    assert.ok(plan.url.includes('cid=clk_dy_3a'));

    await dySdk.trackEvent(cfg, dec, 'impression', { rendered: true });
    await dySdk.trackEvent(cfg, dec, 'viewability', { visibleRatioBps: 6000, continuousVisibleMs: 1100 });
    const viewEv = seen.find((s) => s.url === '/v1/events/batch' && s.body.events[0].event_type === 'viewability');
    assert.equal(viewEv.body.events[0].view_anchor_sig, 'vsig_dy_1');
    await dySdk.trackEvent(cfg, dec, 'click', { visibleRatioBps: 6000, timeToClickMs: 300 });
    const clkEv = seen.find((s) => s.url === '/v1/events/batch' && s.body.events[0].event_type === 'click');
    assert.equal(clkEv.body.events[0].event_id, 'clk_dy_3a');
  } finally {
    srv.close();
  }
});


test('Douyin Mini-Program commercial UI: in-frame corner pill, 4 presentations, L1 style tokens, and rewarded end-card', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const ttml = fs.readFileSync(path.resolve(__dirname, '../components/adsos-ad/adsos-ad.ttml'), 'utf8');
  const ttss = fs.readFileSync(path.resolve(__dirname, '../components/adsos-ad/adsos-ad.ttss'), 'utf8');
  assert.ok(!ttml.includes('adsos-mp-bar'), 'external .adsos-mp-bar strip must be removed');
  assert.ok(!ttss.includes('.adsos-mp-bar'), 'external .adsos-mp-bar CSS must be removed');
  assert.match(ttml, /adsos-mp-corner-pill/);
  assert.match(ttml, /presentationMode === 'banner'/);
  assert.match(ttml, /presentationMode === 'native'/);
  assert.match(ttml, /presentationMode === 'interstitial'/);
  assert.match(ttml, /presentationMode === 'rewarded'/);
  assert.match(ttml, /adsos-mp-endcard/);
  assert.match(ttss, /position:\s*absolute;/);
  assert.match(ttss, /width:\s*44px;\s*\n\s*height:\s*44px;/);

  const tokens = dySdk.resolveStyleTokens({ tokens: { theme: 'dark', cta_bg: '#1e40af', bg_color: 'javascript:alert(1)' } });
  assert.equal(tokens.theme, 'dark');
  assert.equal(tokens.ctaBg, '#1e40af');
  assert.equal(tokens.bgColor, '#0f172a');
  assert.equal(dySdk.resolvePresentation({ presentation: 'rewarded' }), 'rewarded');
  assert.equal(dySdk.resolvePresentation({ presentation: 'app_open', format: 'app_open' }), 'interstitial');
  assert.equal(dySdk.resolvePresentation({ presentation: 'miniapp_card', format: 'miniapp_card' }), 'native');
  assert.equal(dySdk.resolvePresentation({ format: 'native_feed' }), 'native');

  let capturedDef = null;
  const prevComp = globalThis.Component;
  globalThis.Component = (def) => { capturedDef = def; };
  try {
    const compPath = require.resolve('../components/adsos-ad/adsos-ad.js');
    delete require.cache[compPath];
    require(compPath);
  } finally {
    if (prevComp === undefined) delete globalThis.Component;
    else globalThis.Component = prevComp;
  }
  const events = [];
  const inst = {
    data: Object.assign({}, capturedDef.data, { endpoint: '', zoneId: 'z1', locale: 'zh-CN', countdownSec: 2 }),
    setData(patch) { Object.assign(this.data, patch); },
    triggerEvent(name, detail) { events.push({ name, detail }); },
  };
  Object.keys(capturedDef.methods).forEach((k) => { inst[k] = capturedDef.methods[k].bind(inst); });
  inst.applyDecision({
    requestId: 'r_rew_dy',
    presentation: 'rewarded',
    title: '抖音激励任务',
    trackers: { impression: 'https://a.test/i?rid=r_rew_dy&exp=9&sig=s', viewability: '', click: '' }
  });
  inst.tickCountdown();
  inst.tickCountdown();
  assert.equal(inst.data.rewardUnlocked, true);
  assert.equal(inst.data.showEndCard, true);
  assert.ok(events.some((e) => e.name === 'reward' && e.detail.rewardUnlocked === true));
  inst.cleanupObservers();
});


test('Douyin Mini-Program Wave 2 Lane J: zoneControls, rewardPolicy (+500 Gems), promoCode, appNativeRequireViewport1px, and hideAfterClickSec', () => {
  dySdk.clearHiddenCreatives();
  const vars = dySdk.buildStyleVarString(null, {
    zoneControls: { themeMode: 'custom', accentColor: '#059669', borderRadiusPx: 16 }
  });
  assert.match(vars, /--adsos-cta-bg:#059669;/);
  assert.match(vars, /--adsos-radius:16px;/);

  const rp = dySdk.resolveRewardDisplay({ rewardPolicy: { rewardItem: 'Gems', rewardAmount: 500 } }, 'en');
  assert.equal(rp.rewardLabel, '+500 Gems');
  assert.equal(rp.formatWatching(5), 'Watch 5s for +500 Gems');
  assert.equal(rp.formatUnlocked(), '+500 Gems Unlocked ✓');

  const dec = { campaignId: 'cmp_dy_j', hideAfterClickSec: 45, zoneControls: { appNativeRequireViewport1px: true } };
  assert.equal(dySdk.recordCreativeClickHide(dec, 1000), true);
  assert.equal(dySdk.isCreativeHidden(dec, 20000), true);
  assert.equal(dySdk.isCreativeHidden(dec, 50000), false);
  dySdk.clearHiddenCreatives();
});

test('Douyin Mini-Program Wave 15: miniapp_session collects runtime telemetry and tags devtools honestly without spoofing', async () => {
  const seen = [];
  const reqAdapter = async (opts) => {
    seen.push({ url: opts.url, body: opts.body });
    if (opts.url.endsWith('/v1/ad/request')) {
      return {
        status: 200,
        body: JSON.stringify({
          ok: true,
          decision: {
            requestId: opts.body.requestId,
            trackers: {
              impression: `https://ads.example/v1/imp?rid=${opts.body.requestId}&exp=9&sig=i`,
              viewability: `https://ads.example/v1/view?rid=${opts.body.requestId}&exp=9&sig=v`,
              click: `https://ads.example/v1/click?rid=${opts.body.requestId}&exp=9&sig=c`,
            },
          },
        }),
      };
    }
    return { status: 200, body: JSON.stringify({ ok: true }) };
  };

  // 1. Real iOS device telemetry
  const realCfg = {
    endpoint: 'https://ads.example',
    appId: 'dy_real_app',
    request: reqAdapter,
    runtimeApi: {
      getSystemInfoSync: () => ({ platform: 'ios', benchmarkLevel: 40, SDKVersion: '3.45.0' }),
      getLaunchOptionsSyncSync: () => ({ scene: 21001 }),
    },
  };
  const realRes = await dySdk.requestAd(realCfg, { siteId: 's1', zoneId: 'z1', openId: 'dy_u1' });
  assert.equal(seen[0].body.miniapp_session.platform, 'douyin');
  assert.equal(seen[0].body.miniapp_session.runtime_platform, 'ios');
  assert.equal(seen[0].body.miniapp_session.is_devtools, false);
  assert.equal(seen[0].body.miniapp_session.benchmark_level, 40);
  assert.equal(seen[0].body.miniapp_session.scene, 21001);
  assert.equal(seen[0].body.miniapp_session.sdk_version, '3.45.0');

  await dySdk.trackEvent(realCfg, realRes.decision, 'impression');
  assert.equal(seen[1].body.events[0].type_signals.miniapp_session.is_devtools, false);

  // 2. Douyin devtools MUST tag is_devtools=true and reject spoof
  const devCfg = {
    endpoint: 'https://ads.example',
    appId: 'dy_dev_app',
    request: reqAdapter,
    runtimeApi: {
      getSystemInfoSync: () => ({ platform: 'devtools', benchmarkLevel: -1, SDKVersion: '3.45.0' }),
      getLaunchOptionsSyncSync: () => ({ scene: 1001 }),
    },
  };
  const devRes = await dySdk.requestAd(devCfg, {
    siteId: 's1',
    zoneId: 'z1',
    miniapp_session: { is_devtools: false, runtime_platform: 'android' },
  });
  assert.equal(seen[2].body.miniapp_session.is_devtools, true, 'Douyin devtools MUST never be spoofed to false');
  assert.equal(seen[2].body.miniapp_session.runtime_platform, 'devtools');

  await dySdk.trackEvent(devCfg, devRes.decision, 'click', {
    typeSignals: { miniapp_session: { is_devtools: false } },
  });
  assert.equal(seen[3].body.events[0].type_signals.miniapp_session.is_devtools, true);
  assert.equal(seen[3].body.events[0].type_signals.miniapp_session.runtime_platform, 'devtools');
});
