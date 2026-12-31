'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const wxSdk = require('../index.js');

test('WeChat Mini-Program SDK sends X-AdsOS-Brand-ID, wechat_session attestation, and PIPL cross-border consent', async () => {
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
            compliance: {
              matched_packs: ['CN_PIPL_AD_ICP'],
              privacy_mode: 'contextual_only',
              cross_border_consent_required: true,
              ad_label_required: true,
              ad_label_text: '广告',
              one_click_close_required: true
            },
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
    const res = await wxSdk.requestAd(
      { endpoint: `http://127.0.0.1:${port}`, brandId: 'br_cn', request: reqAdapter },
      {
        siteId: 's_wx',
        zoneId: 'z_wx',
        code2session: 'wx_code_123',
        consent: { region: 'PIPL', piplConsent: true, piplCrossBorderConsent: false, purposeConsents: ['ads', 'measurement'] }
      }
    );
    assert.equal(res.filled, true);
    assert.equal(seen[0].brand, 'br_cn');
    assert.equal(seen[0].body.device.attestation.kind, 'wechat_session');
    assert.equal(seen[0].body.consent.piplCrossBorderConsent, false);
    assert.deepEqual(seen[0].body.consent.purposeConsents, ['ads', 'measurement']);
    assert.deepEqual(res.decision.compliance.matched_packs, ['CN_PIPL_AD_ICP']);
    const imp = await wxSdk.trackEvent({ endpoint: `http://127.0.0.1:${port}`, request: reqAdapter }, res.decision, 'impression');
    assert.equal(imp.status, 200);
    const vast = await wxSdk.requestVast({ endpoint: `http://127.0.0.1:${port}`, brandId: 'br_cn', request: reqAdapter }, { siteId: 's_wx', zoneId: 'z_wx' });
    assert.equal(vast.status, 200);
    assert.ok(seen.some((s) => s.url.startsWith('/v1/vast?')));
    const rel = await wxSdk.releaseReservation({ endpoint: `http://127.0.0.1:${port}`, brandId: 'br_cn', request: reqAdapter }, res.decision, 'no_render');
    assert.equal(rel.status, 200);
    assert.ok(seen.some((s) => s.url === '/v1/reservations/release' && s.body.reason === 'no_render'));

    // Default brandId "" omits X-AdsOS-Brand-ID and brand_id; omitted consent defaults to NONE (not PIPL)
    const lenBefore = seen.length;
    await wxSdk.requestAd({ endpoint: `http://127.0.0.1:${port}`, request: reqAdapter }, { siteId: 's_wx', zoneId: 'z_wx' });
    assert.equal(seen[lenBefore].brand, undefined);
    assert.equal(seen[lenBefore].body.brand_id, undefined);
    assert.equal(seen[lenBefore].body.consent.region, 'NONE');

    const fb = await wxSdk.reportAd({ endpoint: `http://127.0.0.1:${port}`, request: reqAdapter }, { decision: res.decision, reasonCode: 'misleading', action: 'report' });
    assert.equal(fb.status, 200);
    assert.ok(seen.some((s) => s.url === '/v1/public/ad-feedback'));

    const cmp = await wxSdk.submitCmpReceipt({ endpoint: `http://127.0.0.1:${port}`, request: reqAdapter }, { siteId: 's_wx', consentMode: 'pipl' });
    assert.equal(cmp.status, 200);
    assert.ok(seen.some((s) => s.url === '/v1/public/cmp/receipt'));
  } finally {
    srv.close();
  }
});

test('WeChat Mini-Program Wave 16 3A: dual-track click_id, two-phase view_anchor_sig, and /v1/attestation/*', async () => {
  const seen = [];
  const srv = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      const body = raw ? JSON.parse(raw) : {};
      seen.push({ url: req.url, body });
      if (req.url === '/v1/attestation/challenge') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, nonce_id: 'n_wx' }));
        return;
      }
      if (req.url === '/v1/attestation/verify') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, verified: true }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, view_anchor_sig: 'vsig_wx_1' }));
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
    const ver = await wxSdk.verifyMiniAppSession(cfg, 'p_wx', 'wx_app_1', 'att_wx_tok');
    assert.equal(ver.nonceId, 'n_wx');
    assert.equal(ver.attestation.token, 'att_wx_tok');

    const dec = {
      requestId: 'r_wx_3a',
      clickId: 'clk_wx_3a',
      clickNavigationMode: 'direct_async',
      clickRedirectUrl: 'https://ads.example/v1/click?rid=r_wx_3a',
      resolvedLandingUrl: 'https://adv.example/wx?cid=clk_wx_3a',
      resolvedDeepLinkUrl: 'weixin://dl/business/?cid=clk_wx_3a',
      viewAnchorToken: 'dummy_anchor_wx',
      trackers: {
        impression: 'https://ads.example/v1/imp?rid=r_wx_3a&exp=1999999999&sig=i',
        viewability: 'https://ads.example/v1/view?rid=r_wx_3a&exp=1999999999&sig=v',
        click: 'https://ads.example/v1/click?rid=r_wx_3a&exp=1999999999&sig=c',
      },
    };
    const plan = wxSdk.resolveDualTrackClick(dec);
    assert.equal(plan.mode, 'direct_async');
    assert.ok(plan.url.includes('cid=clk_wx_3a'));

    await wxSdk.trackEvent(cfg, dec, 'impression', { rendered: true });
    await wxSdk.trackEvent(cfg, dec, 'viewability', { visibleRatioBps: 6000, continuousVisibleMs: 1100 });
    const viewEv = seen.find((s) => s.url === '/v1/events/batch' && s.body.events[0].event_type === 'viewability');
    assert.equal(viewEv.body.events[0].view_anchor_sig, 'vsig_wx_1');
    await wxSdk.trackEvent(cfg, dec, 'click', { visibleRatioBps: 6000, timeToClickMs: 300 });
    const clkEv = seen.find((s) => s.url === '/v1/events/batch' && s.body.events[0].event_type === 'click');
    assert.equal(clkEv.body.events[0].event_id, 'clk_wx_3a');
  } finally {
    srv.close();
  }
});

test('WeChat Mini-Program P2-6 two-brand eventsOrigin and sdkConfig routing with endpoint fallback', async () => {
  const urls = [];
  const dec = {
    requestId: 'r_wx_p26',
    trackers: {
      impression: 'https://display.example.com/v1/imp?rid=r_wx_p26&exp=1999999999&sig=i',
      viewability: 'https://display.example.com/v1/view?rid=r_wx_p26&exp=1999999999&sig=v',
      click: 'https://display.example.com/v1/click?rid=r_wx_p26&exp=1999999999&sig=c',
    },
  };
  const request = async ({ url }) => {
    urls.push(url);
    if (url.endsWith('/v1/sdk/config')) {
      return { status: 200, body: JSON.stringify({ events_origin: 'https://events-cfg.example.com' }) };
    }
    if (url.endsWith('/v1/ad/request')) {
      return { status: 200, body: JSON.stringify({ ok: true, decision: dec }) };
    }
    return { status: 200, body: JSON.stringify({ ok: true }) };
  };

  const cfgA = { endpoint: 'https://display.example.com', eventsOrigin: 'https://events-a.example.com', brandId: 'br_a', request };
  const cfgB = { endpoint: 'https://display.example.com', eventsOrigin: 'https://events-b.example.com', brandId: 'br_b', request };
  const cfgDefault = { endpoint: 'https://display.example.com', request };
  const cfgAuto = { endpoint: 'https://display.example.com', request };

  await wxSdk.requestAd(cfgA, { siteId: 's_a', zoneId: 'z_a' });
  await wxSdk.trackEvent(cfgA, dec, 'impression');
  await wxSdk.requestAd(cfgB, { siteId: 's_b', zoneId: 'z_b' });
  await wxSdk.trackEvent(cfgB, dec, 'impression');
  await wxSdk.trackEvent(cfgDefault, dec, 'impression');
  await wxSdk.fetchSdkConfig(cfgAuto);
  await wxSdk.trackEvent(cfgAuto, dec, 'impression');

  assert.deepEqual(urls, [
    'https://display.example.com/v1/ad/request',
    'https://events-a.example.com/v1/events/batch',
    'https://display.example.com/v1/ad/request',
    'https://events-b.example.com/v1/events/batch',
    'https://display.example.com/v1/events/batch',
    'https://display.example.com/v1/sdk/config',
    'https://events-cfg.example.com/v1/events/batch',
  ]);
});


test('WeChat Mini-Program commercial UI: in-frame corner pill, 4 presentations, L1 style tokens, and rewarded end-card', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const wxml = fs.readFileSync(path.resolve(__dirname, '../components/adsos-ad/adsos-ad.wxml'), 'utf8');
  const wxss = fs.readFileSync(path.resolve(__dirname, '../components/adsos-ad/adsos-ad.wxss'), 'utf8');
  assert.ok(!wxml.includes('adsos-mp-bar'), 'external .adsos-mp-bar strip must be removed');
  assert.ok(!wxss.includes('.adsos-mp-bar'), 'external .adsos-mp-bar CSS must be removed');
  assert.match(wxml, /adsos-mp-corner-pill/);
  assert.match(wxml, /presentationMode === 'banner'/);
  assert.match(wxml, /presentationMode === 'native'/);
  assert.match(wxml, /presentationMode === 'interstitial'/);
  assert.match(wxml, /presentationMode === 'rewarded'/);
  assert.match(wxml, /adsos-mp-endcard/);
  assert.match(wxss, /position:\s*absolute;/);
  assert.match(wxss, /width:\s*44px;\s*\n\s*height:\s*44px;/);
  assert.match(wxss, /var\(--adsos-cta-bg/);

  const tokens = wxSdk.resolveStyleTokens({ tokens: { theme: 'dark', cta_bg: '#1e40af', bg_color: 'url(javascript:alert(1))' } });
  assert.equal(tokens.theme, 'dark');
  assert.equal(tokens.ctaBg, '#1e40af');
  assert.equal(tokens.bgColor, '#0f172a');
  const cssVars = wxSdk.buildStyleVarString({ tokens: { cta_bg: '#1e40af' } });
  assert.match(cssVars, /--adsos-cta-bg:#1e40af;/);

  assert.equal(wxSdk.resolvePresentation({ format: 'banner' }), 'banner');
  assert.equal(wxSdk.resolvePresentation({ format: 'native_feed' }), 'native');
  assert.equal(wxSdk.resolvePresentation({ presentation: 'interstitial' }), 'interstitial');
  assert.equal(wxSdk.resolvePresentation({ presentation: 'app_open', format: 'app_open' }), 'interstitial');
  assert.equal(wxSdk.resolvePresentation({ presentation: 'miniapp_card', format: 'miniapp_card' }), 'native');
  assert.equal(wxSdk.resolvePresentation({ presentation: 'rewarded_video' }), 'rewarded');

  // Exercise Component() rewarded countdown -> unlock -> end-card lifecycle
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
  assert.ok(capturedDef);
  const events = [];
  const inst = {
    data: Object.assign({}, capturedDef.data, { endpoint: '', zoneId: 'z1', locale: 'zh-CN', countdownSec: 2 }),
    setData(patch) { Object.assign(this.data, patch); },
    triggerEvent(name, detail) { events.push({ name, detail }); },
  };
  Object.keys(capturedDef.methods).forEach((k) => { inst[k] = capturedDef.methods[k].bind(inst); });
  inst.applyDecision({
    requestId: 'r_rew_wx',
    presentation: 'rewarded',
    title: '限时福利',
    cta: '立即领取',
    style: { tokens: { cta_bg: '#1d4ed8' } },
    trackers: { impression: 'https://a.test/i?rid=r_rew_wx&exp=9&sig=s', viewability: '', click: '' }
  });
  assert.equal(inst.data.presentationMode, 'rewarded');
  assert.equal(inst.data.canCloseModal, false);
  inst.onClose();
  assert.equal(inst.data.visible, true, 'must not close before countdown completes');
  inst.tickCountdown();
  assert.equal(inst.data.rewardUnlocked, false);
  inst.tickCountdown();
  assert.equal(inst.data.rewardUnlocked, true);
  assert.equal(inst.data.showEndCard, true);
  assert.equal(inst.data.canCloseModal, true);
  assert.ok(events.some((e) => e.name === 'reward' && e.detail.rewardUnlocked === true));
  inst.cleanupObservers();
});


test('WeChat Mini-Program Wave 2 Lane J: zoneControls, rewardPolicy (+500 Gems), promoCode, appNativeRequireViewport1px, and hideAfterClickSec', () => {
  wxSdk.clearHiddenCreatives();
  const zc = wxSdk.resolveZoneControls({
    zoneControls: {
      themeMode: 'custom',
      bgColor: '#ecfdf5',
      textColor: '#064e3b',
      accentColor: '#059669',
      borderRadiusPx: 18,
      closeDelaySec: 3,
      videoStartMuted: false,
      appNativeRequireViewport1px: true
    }
  });
  assert.equal(zc.accentColor, '#059669');
  assert.equal(zc.borderRadiusPx, 18);
  assert.equal(zc.closeDelaySec, 3);
  assert.equal(zc.videoStartMuted, false);
  assert.equal(zc.appNativeRequireViewport1px, true);

  const vars = wxSdk.buildStyleVarString(null, { zoneControls: zc });
  assert.match(vars, /--adsos-cta-bg:#059669;/);
  assert.match(vars, /--adsos-radius:18px;/);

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
    data: Object.assign({}, capturedDef.data, { endpoint: '', zoneId: 'z1', locale: 'en', countdownSec: 2 }),
    setData(patch) { Object.assign(this.data, patch); },
    triggerEvent(name, detail) { events.push({ name, detail }); },
  };
  Object.keys(capturedDef.methods).forEach((k) => { inst[k] = capturedDef.methods[k].bind(inst); });

  const dec = {
    requestId: 'r_wx_j',
    campaignId: 'cmp_wx_j',
    presentation: 'rewarded',
    rewardPolicy: { rewardItem: 'Gems', rewardAmount: 500 },
    promoCode: 'WX500',
    hideAfterClickSec: 30,
    zoneControls: { accentColor: '#059669', videoStartMuted: false, appNativeRequireViewport1px: true },
    landingUrl: 'https://adv.example/wx',
    trackers: { impression: 'https://a.test/i?rid=r_wx_j&exp=9&sig=s', viewability: '', click: '' }
  };
  inst.applyDecision(dec);
  assert.equal(inst.data.promoCode, 'WX500');
  assert.equal(inst.data.videoMuted, false);
  assert.equal(inst.requiresPixelGate(dec), true);
  assert.match(inst.data.rewardCapsuleText, /\+500 Gems/);
  inst.tickCountdown();
  inst.tickCountdown();
  assert.equal(inst.data.rewardCapsuleText, '+500 Gems Unlocked ✓');
  assert.ok(events.some((e) => e.name === 'reward' && e.detail.rewardAmount === 500 && e.detail.rewardItem === 'Gems'));
  inst.onTap();
  assert.equal(inst.data.visible, false);
  assert.equal(wxSdk.isCreativeHidden(dec), true);
  wxSdk.clearHiddenCreatives();
  inst.cleanupObservers();
});

test('WeChat Mini-Program Wave 15: miniapp_session collects runtime telemetry and tags devtools honestly without spoofing', async () => {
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
    appId: 'wx_real_app',
    request: reqAdapter,
    runtimeApi: {
      getDeviceInfo: () => ({ platform: 'ios', benchmarkLevel: 35 }),
      getAppBaseInfo: () => ({ SDKVersion: '3.6.2' }),
      getLaunchOptionsSync: () => ({ scene: 1007 }),
    },
  };
  const realRes = await wxSdk.requestAd(realCfg, { siteId: 's1', zoneId: 'z1', openId: 'o_1' });
  assert.equal(realRes.filled, true);
  assert.equal(seen[0].body.miniapp_session.platform, 'wechat');
  assert.equal(seen[0].body.miniapp_session.runtime_platform, 'ios');
  assert.equal(seen[0].body.miniapp_session.is_devtools, false);
  assert.equal(seen[0].body.miniapp_session.benchmark_level, 35);
  assert.equal(seen[0].body.miniapp_session.scene, 1007);
  assert.equal(seen[0].body.miniapp_session.sdk_version, '3.6.2');

  await wxSdk.trackEvent(realCfg, realRes.decision, 'impression');
  const impSession = seen[1].body.events[0].type_signals.miniapp_session;
  assert.equal(impSession.is_devtools, false);
  assert.equal(impSession.benchmark_level, 35);

  // 2. DevTools runtime MUST tag is_devtools=true and reject caller spoof attempts
  const devCfg = {
    endpoint: 'https://ads.example',
    appId: 'wx_dev_app',
    request: reqAdapter,
    runtimeApi: {
      getSystemInfoSync: () => ({ platform: 'devtools', benchmarkLevel: -1, SDKVersion: '3.6.2' }),
      getLaunchOptionsSync: () => ({ scene: 1001 }),
    },
  };
  const devRes = await wxSdk.requestAd(devCfg, {
    siteId: 's1',
    zoneId: 'z1',
    miniapp_session: { is_devtools: false, runtime_platform: 'ios' },
  });
  assert.equal(seen[2].body.miniapp_session.is_devtools, true, 'devtools MUST never be spoofed to false');
  assert.equal(seen[2].body.miniapp_session.runtime_platform, 'devtools');
  assert.equal(seen[2].body.miniapp_session.benchmark_level, -1);

  await wxSdk.trackEvent(devCfg, devRes.decision, 'click', {
    typeSignals: { miniapp_session: { is_devtools: false, runtime_platform: 'android' } },
  });
  const devEvtSession = seen[3].body.events[0].type_signals.miniapp_session;
  assert.equal(devEvtSession.is_devtools, true, 'devtools MUST remain true in event batches even when caller attempts spoof');
  assert.equal(devEvtSession.runtime_platform, 'devtools');
});
