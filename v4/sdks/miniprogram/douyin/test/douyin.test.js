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
