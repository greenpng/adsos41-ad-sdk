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
