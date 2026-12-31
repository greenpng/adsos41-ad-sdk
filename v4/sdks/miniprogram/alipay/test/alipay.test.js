'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { randomUUID } = require('node:crypto');
const aliSdk = require('../index.js');

test('Alipay Mini-Program SDK sends X-AdsOS-Brand-ID, alipay_auth attestation, and PIPL consent', async () => {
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
            compliance: { matched_packs: ['CN_PIPL_AD_ICP'], privacy_mode: 'personalized', ad_label_required: true, ad_label_text: '广告' },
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
    const authToken = randomUUID();
    const res = await aliSdk.requestAd(
      { endpoint: `http://127.0.0.1:${port}`, brandId: 'br_ali', request: reqAdapter },
      { siteId: 's_ali', zoneId: 'z_ali', authToken, consent: { region: 'PIPL', piplConsent: true, piplCrossBorderConsent: true, purposeConsents: ['ads'] } }
    );
    assert.equal(res.filled, true);
    assert.equal(seen[0].brand, 'br_ali');
    assert.equal(seen[0].body.device.attestation.kind, 'alipay_auth');
    assert.equal(seen[0].body.device.attestation.token, authToken);
    assert.equal(seen[0].body.consent.piplCrossBorderConsent, true);
    assert.deepEqual(seen[0].body.consent.purposeConsents, ['ads']);
    assert.deepEqual(res.decision.compliance.matched_packs, ['CN_PIPL_AD_ICP']);
    const vast = await aliSdk.requestVast({ endpoint: `http://127.0.0.1:${port}`, brandId: 'br_ali', request: reqAdapter }, { siteId: 's_ali', zoneId: 'z_ali' });
    assert.equal(vast.status, 200);
    assert.ok(seen.some((s) => s.url.startsWith('/v1/vast?')));
    const rel = await aliSdk.releaseReservation({ endpoint: `http://127.0.0.1:${port}`, brandId: 'br_ali', request: reqAdapter }, res.decision, 'no_render');
    assert.equal(rel.status, 200);
    assert.ok(seen.some((s) => s.url === '/v1/reservations/release' && s.body.reason === 'no_render'));

    const lenBefore = seen.length;
    await aliSdk.requestAd({ endpoint: `http://127.0.0.1:${port}`, request: reqAdapter }, { siteId: 's_ali', zoneId: 'z_ali' });
    assert.equal(seen[lenBefore].brand, undefined);
    assert.equal(seen[lenBefore].body.brand_id, undefined);
    assert.equal(seen[lenBefore].body.consent.region, 'NONE');

    const fb = await aliSdk.reportAd({ endpoint: `http://127.0.0.1:${port}`, request: reqAdapter }, { decision: res.decision, reasonCode: 'misleading', action: 'report' });
    assert.equal(fb.status, 200);
    assert.ok(seen.some((s) => s.url === '/v1/public/ad-feedback'));

    const cmp = await aliSdk.submitCmpReceipt({ endpoint: `http://127.0.0.1:${port}`, request: reqAdapter }, { siteId: 's_ali', consentMode: 'pipl' });
    assert.equal(cmp.status, 200);
    assert.ok(seen.some((s) => s.url === '/v1/public/cmp/receipt'));
  } finally {
    srv.close();
  }
});

test('Alipay Mini-Program Wave 16 3A: dual-track click_id, two-phase view_anchor_sig, and /v1/attestation/*', async () => {
  const seen = [];
  const srv = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      const body = raw ? JSON.parse(raw) : {};
      seen.push({ url: req.url, body });
      if (req.url === '/v1/attestation/challenge') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, nonce_id: 'n_ali' }));
        return;
      }
      if (req.url === '/v1/attestation/verify') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, verified: true }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, view_anchor_sig: 'vsig_ali_1' }));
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
    const ver = await aliSdk.verifyMiniAppSession(cfg, 'p_ali', 'ali_app_1', 'att_ali_tok');
    assert.equal(ver.nonceId, 'n_ali');
    assert.equal(ver.attestation.token, 'att_ali_tok');

    const dec = {
      requestId: 'r_ali_3a',
      clickId: 'clk_ali_3a',
      clickNavigationMode: 'direct_async',
      clickRedirectUrl: 'https://ads.example/v1/click?rid=r_ali_3a',
      resolvedLandingUrl: 'https://adv.example/ali?cid=clk_ali_3a',
      resolvedDeepLinkUrl: 'alipays://platformapi/startapp?cid=clk_ali_3a',
      viewAnchorToken: 'dummy_anchor_ali',
      trackers: {
        impression: 'https://ads.example/v1/imp?rid=r_ali_3a&exp=1999999999&sig=i',
        viewability: 'https://ads.example/v1/view?rid=r_ali_3a&exp=1999999999&sig=v',
        click: 'https://ads.example/v1/click?rid=r_ali_3a&exp=1999999999&sig=c',
      },
    };
    const plan = aliSdk.resolveDualTrackClick(dec);
    assert.equal(plan.mode, 'direct_async');
    assert.ok(plan.url.includes('cid=clk_ali_3a'));

    await aliSdk.trackEvent(cfg, dec, 'impression', { rendered: true });
    await aliSdk.trackEvent(cfg, dec, 'viewability', { visibleRatioBps: 6000, continuousVisibleMs: 1100 });
    const viewEv = seen.find((s) => s.url === '/v1/events/batch' && s.body.events[0].event_type === 'viewability');
    assert.equal(viewEv.body.events[0].view_anchor_sig, 'vsig_ali_1');
    await aliSdk.trackEvent(cfg, dec, 'click', { visibleRatioBps: 6000, timeToClickMs: 300 });
    const clkEv = seen.find((s) => s.url === '/v1/events/batch' && s.body.events[0].event_type === 'click');
    assert.equal(clkEv.body.events[0].event_id, 'clk_ali_3a');
  } finally {
    srv.close();
  }
});


test('Alipay Mini-Program commercial UI: in-frame corner pill, 4 presentations, L1 style tokens, and rewarded end-card', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const axml = fs.readFileSync(path.resolve(__dirname, '../components/adsos-ad/adsos-ad.axml'), 'utf8');
  const acss = fs.readFileSync(path.resolve(__dirname, '../components/adsos-ad/adsos-ad.acss'), 'utf8');
  assert.ok(!axml.includes('adsos-mp-bar'), 'external .adsos-mp-bar strip must be removed');
  assert.ok(!acss.includes('.adsos-mp-bar'), 'external .adsos-mp-bar CSS must be removed');
  assert.match(axml, /adsos-mp-corner-pill/);
  assert.match(axml, /presentationMode === 'banner'/);
  assert.match(axml, /presentationMode === 'native'/);
  assert.match(axml, /presentationMode === 'interstitial'/);
  assert.match(axml, /presentationMode === 'rewarded'/);
  assert.match(axml, /adsos-mp-endcard/);
  assert.match(acss, /position:\s*absolute;/);
  assert.match(acss, /width:\s*44px;\s*\n\s*height:\s*44px;/);

  const tokens = aliSdk.resolveStyleTokens({ tokens: { theme: 'dark', cta_bg: '#1e40af', bg_color: 'expression(1)' } });
  assert.equal(tokens.theme, 'dark');
  assert.equal(tokens.ctaBg, '#1e40af');
  assert.equal(tokens.bgColor, '#0f172a');
  assert.equal(aliSdk.resolvePresentation({ presentation: 'interstitial' }), 'interstitial');
  assert.equal(aliSdk.resolvePresentation({ presentation: 'app_open', format: 'app_open' }), 'interstitial');
  assert.equal(aliSdk.resolvePresentation({ presentation: 'miniapp_card', format: 'miniapp_card' }), 'native');
  assert.equal(aliSdk.resolvePresentation({ format: 'native_feed' }), 'native');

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
  const rewards = [];
  const inst = {
    props: Object.assign({}, capturedDef.props, { endpoint: '', zoneId: 'z1', locale: 'zh-CN', countdownSec: 2, onReward: (r) => rewards.push(r) }),
    data: Object.assign({}, capturedDef.data),
    setData(patch) { Object.assign(this.data, patch); },
  };
  Object.keys(capturedDef.methods).forEach((k) => { inst[k] = capturedDef.methods[k].bind(inst); });
  inst.applyDecision({
    requestId: 'r_rew_ali',
    presentation: 'rewarded',
    title: '支付宝精选奖励',
    trackers: { impression: 'https://a.test/i?rid=r_rew_ali&exp=9&sig=s', viewability: '', click: '' }
  });
  inst.tickCountdown();
  inst.tickCountdown();
  assert.equal(inst.data.rewardUnlocked, true);
  assert.equal(inst.data.showEndCard, true);
  assert.equal(rewards.length, 1);
  inst.cleanupObservers();
});


test('Alipay Mini-Program Wave 2 Lane J: zoneControls, rewardPolicy (+500 Gems), promoCode, appNativeRequireViewport1px, and hideAfterClickSec', () => {
  aliSdk.clearHiddenCreatives();
  const vars = aliSdk.buildStyleVarString(null, {
    zoneControls: { themeMode: 'custom', accentColor: '#059669', borderRadiusPx: 16 }
  });
  assert.match(vars, /--adsos-cta-bg:#059669;/);
  assert.match(vars, /--adsos-radius:16px;/);

  const rp = aliSdk.resolveRewardDisplay({ rewardPolicy: { rewardItem: 'Gems', rewardAmount: 500 } }, 'en');
  assert.equal(rp.rewardLabel, '+500 Gems');
  assert.equal(rp.formatWatching(5), 'Watch 5s for +500 Gems');
  assert.equal(rp.formatUnlocked(), '+500 Gems Unlocked ✓');

  const dec = { campaignId: 'cmp_ali_j', hideAfterClickSec: 45, zoneControls: { appNativeRequireViewport1px: true } };
  assert.equal(aliSdk.recordCreativeClickHide(dec, 1000), true);
  assert.equal(aliSdk.isCreativeHidden(dec, 20000), true);
  assert.equal(aliSdk.isCreativeHidden(dec, 50000), false);
  aliSdk.clearHiddenCreatives();
});

test('Alipay Mini-Program Wave 15: miniapp_session collects runtime telemetry and tags IDE honestly without spoofing', async () => {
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

  // 1. Real Android device telemetry
  const realCfg = {
    endpoint: 'https://ads.example',
    appId: 'ali_real_app',
    request: reqAdapter,
    runtimeApi: {
      getSystemInfoSync: () => ({ platform: 'Android', benchmarkLevel: 28, SDKVersion: '2.9.4' }),
      getLaunchOptionsSync: () => ({ scene: 1035 }),
    },
  };
  const realRes = await aliSdk.requestAd(realCfg, { siteId: 's1', zoneId: 'z1', openId: 'ali_u1' });
  assert.equal(seen[0].body.miniapp_session.platform, 'alipay');
  assert.equal(seen[0].body.miniapp_session.runtime_platform, 'Android');
  assert.equal(seen[0].body.miniapp_session.is_devtools, false);
  assert.equal(seen[0].body.miniapp_session.benchmark_level, 28);
  assert.equal(seen[0].body.miniapp_session.scene, 1035);
  assert.equal(seen[0].body.miniapp_session.sdk_version, '2.9.4');

  await aliSdk.trackEvent(realCfg, realRes.decision, 'impression');
  assert.equal(seen[1].body.events[0].type_signals.miniapp_session.is_devtools, false);

  // 2. Alipay IDE MUST tag is_devtools=true and reject spoof
  const ideCfg = {
    endpoint: 'https://ads.example',
    appId: 'ali_ide_app',
    request: reqAdapter,
    runtimeApi: {
      getSystemInfoSync: () => ({ platform: 'IDE', benchmarkLevel: 0, SDKVersion: '2.9.4' }),
      getLaunchOptionsSync: () => ({ scene: 1001 }),
    },
  };
  const ideRes = await aliSdk.requestAd(ideCfg, {
    siteId: 's1',
    zoneId: 'z1',
    miniapp_session: { is_devtools: false, runtime_platform: 'iOS' },
  });
  assert.equal(seen[2].body.miniapp_session.is_devtools, true, 'Alipay IDE MUST never be spoofed to false');
  assert.equal(seen[2].body.miniapp_session.runtime_platform, 'IDE');

  await aliSdk.trackEvent(ideCfg, ideRes.decision, 'click', {
    typeSignals: { miniapp_session: { is_devtools: false } },
  });
  assert.equal(seen[3].body.events[0].type_signals.miniapp_session.is_devtools, true);
  assert.equal(seen[3].body.events[0].type_signals.miniapp_session.runtime_platform, 'IDE');
});
