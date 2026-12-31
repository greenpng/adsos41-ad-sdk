'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const adsos = require('../src/adsos.js');

test('uni-app SDK HTTP round-trip: requestAd, trackImpression, trackViewability, trackClick, releaseOnNoRender', async () => {
  const seen = [];
  let mode = 'fill';

  const srv = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      const body = raw ? JSON.parse(raw) : {};
      seen.push({ method: req.method, path: req.url, headers: req.headers, body });
      if (req.url === '/v1/ad/request') {
        if (mode === 'nofill') {
          res.writeHead(204);
          res.end();
          return;
        }
        if (mode === 'err') {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          res.end('{"error":"fail"}');
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          ok: true,
          decision: {
            requestId: body.requestId,
            imageUrl: 'https://cdn.example/banner.png',
            landingUrl: 'https://advertiser.example/landing',
            trackers: {
              impression: `https://ads.example/v1/imp?rid=${body.requestId}&exp=1999999999&sig=sigimp`,
              viewability: `https://ads.example/v1/view?rid=${body.requestId}&exp=1999999999&sig=sigview`,
              click: `https://ads.example/v1/click?rid=${body.requestId}&exp=1999999999&sig=sigclk`,
            },
          },
        }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{"ok":true}');
    });
  });

  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
  try {
    const port = srv.address().port;
    const cfg = {
      endpoint: `http://127.0.0.1:${port}`,
      now: () => 1700000000000,
      request: async ({ url, method, header, body }) => {
        const resp = await fetch(url, {
          method,
          headers: Object.assign({ 'Content-Type': 'application/json' }, header || {}),
          body: JSON.stringify(body),
        });
        const text = await resp.text();
        return { status: resp.status, body: text ? JSON.parse(text) : null };
      },
    };

    const res = await adsos.requestAd(cfg, {
      siteId: 's1',
      zoneId: 'z1',
      consent: { region: 'GPP', gpp: 'DBABLA', gppSid: [2, 7], gpc: true, purposeConsents: ['1', '2'] },
    });
    assert.equal(res.filled, true);
    assert.equal(seen[0].body.brand_id, undefined);
    assert.equal(seen[0].headers['x-adsos-brand-id'], undefined);
    assert.equal(seen[0].body.device.os, 'uni-app');
    assert.equal(seen[0].body.consent.gppSid, '2,7');
    assert.equal(seen[0].body.consent.gpc, true);

    const impResp = await adsos.trackImpression(cfg, res.decision, true);
    assert.equal(impResp.status, 200);
    assert.equal(seen[1].body.events[0].event_type, 'impression');
    assert.equal(seen[1].body.events[0].rendered, true);

    const viewResp = await adsos.trackViewability(cfg, res.decision, 6000, 1100, true);
    assert.equal(viewResp.status, 200);
    assert.equal(seen[2].body.events[0].event_type, 'viewability');
    assert.equal(seen[2].body.events[0].visible_ratio_bps, 6000);
    assert.equal(seen[2].body.events[0].continuous_visible_ms, 1100);

    const clkResp = await adsos.trackClick(cfg, res.decision, { visibleRatioBps: 6000, timeToClickMs: 350 });
    assert.equal(clkResp.status, 200);
    assert.equal(seen[3].body.events[0].event_type, 'click');
    assert.equal(seen[3].body.events[0].time_to_click_ms, 350);

    const relResp = await adsos.releaseOnNoRender(cfg, res.decision, 'asset_load_error');
    assert.equal(relResp.status, 200);
    assert.equal(seen[4].path, '/v1/reservations/release');
    assert.equal(seen[4].body.reason, 'asset_load_error');

    const fbResp = await adsos.reportAdFeedback(cfg, { decision: res.decision, reasonCode: 'misleading', action: 'report' });
    assert.equal(fbResp.status, 200);
    assert.equal(seen[5].path, '/v1/public/ad-feedback');

    const cmpResp = await adsos.submitCmpReceipt(cfg, { siteId: 's1', consentMode: 'tcf_v2', region: 'GDPR', gdprApplies: true });
    assert.equal(cmpResp.status, 200);
    assert.equal(seen[6].path, '/v1/public/cmp/receipt');

    mode = 'nofill';
    const noFill = await adsos.requestAd(cfg, { siteId: 's1', zoneId: 'z1' });
    assert.equal(noFill.filled, false);

    mode = 'err';
    await assert.rejects(() => adsos.requestAd(cfg, { siteId: 's1', zoneId: 'z1' }), /HTTP 500/);
  } finally {
    await new Promise((resolve) => srv.close(resolve));
  }
});

test('uni-app normalizeConsent, computeViewportRatioBps, resolveSafeLanding, and Vue banner checks', () => {
  const c = adsos.normalizeConsent({
    region: 'GPP',
    gpp: 'DBABLA',
    gpp_sid: [2, 7],
    gpc: 1,
    purposeConsents: ['1'],
  });
  assert.equal(c.gppSid, '2,7');
  assert.equal(c.gpc, true);
  assert.deepEqual(c.purposeConsents, ['1']);

  assert.equal(adsos.computeViewportRatioBps({ left: 0, top: 0, width: 300, height: 250 }, 375, 812), 10000);
  assert.equal(adsos.computeViewportRatioBps({ left: 225, top: 0, width: 300, height: 250 }, 375, 812), 5000);
  assert.equal(adsos.computeViewportRatioBps({ left: 400, top: 0, width: 300, height: 250 }, 375, 812), 0);

  assert.equal(
    adsos.resolveSafeLanding({ deepLinkUrl: 'javascript:alert(1)', landingUrl: 'https://safe.example/ok' }),
    'https://safe.example/ok',
  );
  assert.equal(
    adsos.resolveSafeLanding({ deepLinkUrl: 'data:text/html,xss', landingUrl: 'vbscript:bad' }),
    null,
  );
  assert.equal(
    adsos.buildVastUrl({ endpoint: 'https://ads.example/' }, 's1', 'z1', 'rewarded'),
    'https://ads.example/v1/vast?site=s1&zone=z1&placement=rewarded',
  );

  const vueSrc = fs.readFileSync(path.resolve(__dirname, '../src/adsos-banner.vue'), 'utf8');
  assert.match(vueSrc, /@load="onImageLoad"/);
  assert.match(vueSrc, /@error="onImageError"/);
  assert.match(vueSrc, /createIntersectionObserver/);
  assert.match(vueSrc, /onAppShow/);
  assert.match(vueSrc, /onAppHide/);
  assert.match(vueSrc, /releaseOnNoRender/);
  assert.match(vueSrc, /native_feed/);
});

test('uni-app Wave 16 3A: dual-track click_id, two-phase view_anchor_sig, and /v1/attestation/*', async () => {
  const seen = [];
  const srv = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      const body = raw ? JSON.parse(raw) : {};
      seen.push({ url: req.url, body });
      if (req.url === '/v1/attestation/challenge') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, nonce_id: 'nonce_uni_1' }));
        return;
      }
      if (req.url === '/v1/attestation/verify') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, verified: true }));
        return;
      }
      if (req.url === '/v1/events/batch' && body.events && body.events[0] && body.events[0].event_type === 'impression') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, view_anchor_sig: 'vsig_uni_1' }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{"ok":true}');
    });
  });

  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  try {
    const port = srv.address().port;
    const cfg = {
      endpoint: `http://127.0.0.1:${port}`,
      request: async ({ url, method, header, body }) => {
        const resp = await fetch(url, { method, headers: Object.assign({ 'Content-Type': 'application/json' }, header || {}), body: JSON.stringify(body) });
        return { status: resp.status, body: JSON.parse(await resp.text()) };
      },
    };
    const ch = await adsos.requestAttestationChallenge(cfg, { platform: 'android', publisherId: 'p1', appId: 'com.demo.uni' });
    assert.equal(ch.nonceId, 'nonce_uni_1');
    const ver = await adsos.verifyAttestation(cfg, { platform: 'android', publisherId: 'p1', appId: 'com.demo.uni', nonceId: ch.nonceId, token: 'dummy_uni_attest' });
    assert.equal(ver.attestation.token, 'dummy_uni_attest');

    const dec = {
      requestId: 'r_uni_3a',
      clickId: 'clk_uni_3a',
      clickNavigationMode: 'redirect',
      clickRedirectUrl: 'https://ads.example/v1/click?rid=r_uni_3a&cid=clk_uni_3a',
      resolvedLandingUrl: 'https://adv.example/p?cid=clk_uni_3a',
      resolvedDeepLinkUrl: 'myapp://item/1?cid=clk_uni_3a',
      viewAnchorToken: 'dummy_anchor_uni',
      trackers: {
        impression: 'https://ads.example/v1/imp?rid=r_uni_3a&exp=1999999999&sig=si',
        viewability: 'https://ads.example/v1/view?rid=r_uni_3a&exp=1999999999&sig=sv',
        click: 'https://ads.example/v1/click?rid=r_uni_3a&exp=1999999999&sig=sc',
      },
    };
    const redir = adsos.resolveDualTrackClick(dec);
    assert.equal(redir.mode, 'redirect');
    assert.equal(redir.url, dec.clickRedirectUrl);
    const direct = adsos.resolveDualTrackClick(Object.assign({}, dec, { clickNavigationMode: 'direct_async' }));
    assert.equal(direct.mode, 'direct_async');
    assert.ok(direct.url.includes('cid=clk_uni_3a'));

    await adsos.trackImpression(cfg, dec, true);
    const anchor = adsos.getViewAnchor('r_uni_3a');
    assert.equal(anchor.viewAnchorSig, 'vsig_uni_1');
    await adsos.trackViewability(cfg, dec, 6500, 1200, true);
    const viewEv = seen.find((s) => s.url === '/v1/events/batch' && s.body.events[0].event_type === 'viewability');
    assert.equal(viewEv.body.events[0].view_anchor_sig, 'vsig_uni_1');
    await adsos.trackClick(cfg, dec, { visibleRatioBps: 6500, timeToClickMs: 300 });
    const clkEv = seen.find((s) => s.url === '/v1/events/batch' && s.body.events[0].event_type === 'click');
    assert.equal(clkEv.body.events[0].event_id, 'clk_uni_3a');
  } finally {
    await new Promise((r) => srv.close(r));
  }
});

test('uni-app P2-6 two-brand eventsOrigin and sdkConfig routing with endpoint fallback', async () => {
  const urls = [];
  const dec = {
    requestId: 'r_uni_p26',
    trackers: {
      impression: 'https://display.example.com/v1/imp?rid=r_uni_p26&exp=1999999999&sig=si',
      viewability: 'https://display.example.com/v1/view?rid=r_uni_p26&exp=1999999999&sig=sv',
      click: 'https://display.example.com/v1/click?rid=r_uni_p26&exp=1999999999&sig=sc',
    },
  };
  const request = async ({ url }) => {
    urls.push(url);
    if (url.endsWith('/v1/sdk/config')) {
      return { status: 200, body: { endpoints: { events_batch: 'https://events-cfg.example.com/v1/events/batch' } } };
    }
    if (url.endsWith('/v1/ad/request')) {
      return { status: 200, body: { ok: true, decision: dec } };
    }
    return { status: 200, body: { ok: true } };
  };

  const cfgA = { endpoint: 'https://display.example.com', eventsOrigin: 'https://events-a.example.com', brandId: 'br_a', request };
  const cfgB = { endpoint: 'https://display.example.com', eventsOrigin: 'https://events-b.example.com', brandId: 'br_b', request };
  const cfgFallback = { endpoint: 'https://display.example.com', request };
  const cfgFromSdk = { endpoint: 'https://display.example.com', request };

  await adsos.requestAd(cfgA, { siteId: 's_a', zoneId: 'z_a' });
  await adsos.trackImpression(cfgA, dec, true);
  await adsos.requestAd(cfgB, { siteId: 's_b', zoneId: 'z_b' });
  await adsos.trackImpression(cfgB, dec, true);
  await adsos.trackImpression(cfgFallback, dec, true);
  await adsos.fetchSdkConfig(cfgFromSdk);
  await adsos.trackImpression(cfgFromSdk, dec, true);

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


test('uni-app commercial UI: zero-clipping banner, 5 presentations (banner/native/dpa/interstitial/rewarded), and L1/L2 style tokens', () => {
  const tokens = adsos.resolveStyleTokens({
    tokens: {
      theme: 'dark',
      cta_bg: '#1e40af',
      bg_color: 'url(javascript:alert(1))',
      border_radius: '16px',
    },
  });
  assert.equal(tokens.theme, 'dark');
  assert.equal(tokens.ctaBg, '#1e40af');
  assert.equal(tokens.bgColor, '#0f172a');
  assert.equal(tokens.borderRadius, '16px');

  const layout = adsos.resolveStyleLayout({
    layout: {
      direction: 'row',
      gap: '10px',
      blocks: ['sponsor', 'media', 'title', 'unknown_block', 'cta'],
    },
  });
  assert.equal(layout.direction, 'row');
  assert.equal(layout.gap, '10px');
  assert.deepEqual(layout.blocks, ['sponsor', 'media', 'title', 'cta']);

  assert.equal(adsos.resolvePresentation({ format: 'banner' }), 'banner');
  assert.equal(adsos.resolvePresentation({ format: 'native_feed' }), 'native');
  assert.equal(adsos.resolvePresentation({ products: [{ id: 'sku_1', title: 'Shoes' }] }), 'dpa');
  assert.equal(adsos.resolvePresentation({ presentation: 'interstitial' }), 'interstitial');
  assert.equal(adsos.resolvePresentation({ presentation: 'app_open', format: 'app_open' }), 'interstitial');
  assert.equal(adsos.resolvePresentation({ presentation: 'miniapp_card', format: 'miniapp_card' }), 'native');
  assert.equal(adsos.resolvePresentation({ presentation: 'rewarded_video' }), 'rewarded');

  const vueSrc = fs.readFileSync(path.resolve(__dirname, '../src/adsos-banner.vue'), 'utf8');
  assert.ok(!vueSrc.includes('adsos-compliance-bar'), 'flow-space compliance bar must be replaced by corner overlay pill');
  assert.match(vueSrc, /adsos-corner-pill/);
  assert.match(vueSrc, /position:\s*absolute;\s*\n\s*top:\s*4px;\s*\n\s*right:\s*4px;/);
  assert.match(vueSrc, /presentationMode === 'banner'/);
  assert.match(vueSrc, /presentationMode === 'native'/);
  assert.match(vueSrc, /presentationMode === 'dpa'/);
  assert.match(vueSrc, /<scroll-view scroll-x="true" class="adsos-dpa-scroll">/);
  assert.match(vueSrc, /presentationMode === 'interstitial'/);
  assert.match(vueSrc, /presentationMode === 'rewarded'/);
  assert.match(vueSrc, /width:\s*44px;\s*\n\s*height:\s*44px;/);
});


test('uni-app Wave 2 Lane J: zoneControls, rewardPolicy (+500 Gems), promoCode, appNativeRequireViewport1px, and hideAfterClickSec', () => {
  adsos.clearHiddenCreatives();
  const zc = adsos.resolveZoneControls({
    zoneControls: {
      themeMode: 'custom',
      bgColor: '#ecfdf5',
      textColor: '#064e3b',
      accentColor: '#059669',
      borderRadiusPx: 18,
      closeDelaySec: 3,
      videoStartMuted: false,
      appNativeRequireViewport1px: true,
    },
  });
  assert.equal(zc.accentColor, '#059669');
  assert.equal(zc.borderRadiusPx, 18);
  assert.equal(zc.closeDelaySec, 3);
  assert.equal(zc.videoStartMuted, false);
  assert.equal(zc.appNativeRequireViewport1px, true);

  const vars = adsos.buildStyleCssVars(null, { zoneControls: zc });
  assert.equal(vars['--adsos-cta-bg'], '#059669');
  assert.equal(vars['--adsos-radius'], '18px');

  const rp = adsos.resolveRewardDisplay({ rewardPolicy: { rewardItem: 'Gems', rewardAmount: 500 } }, 'en');
  assert.equal(rp.formatWatching(5), 'Watch 5s for +500 Gems');
  assert.equal(rp.formatUnlocked(), '+500 Gems Unlocked ✓');

  const dec = { campaignId: 'cmp_uni_j', hideAfterClickSec: 30 };
  assert.equal(adsos.recordCreativeClickHide(dec, 1000), true);
  assert.equal(adsos.isCreativeHidden(dec, 15000), true);
  assert.equal(adsos.isCreativeHidden(dec, 35000), false);
  adsos.clearHiddenCreatives();

  const vueSrc = fs.readFileSync(path.resolve(__dirname, '../src/adsos-banner.vue'), 'utf8');
  assert.match(vueSrc, /adsos-promo-pill/);
  assert.match(vueSrc, /appNativeRequireViewport1px/);
  assert.match(vueSrc, /recordCreativeClickHide/);
  assert.match(vueSrc, /:muted="videoMuted"/);
});

test('uni-app Wave 15: platform integrity collection and app_crypto config/hook integration', async () => {
  const seen = [];
  const appCryptoSample = {
    version: 1,
    active_kid: 'ak_2026_12_vec1',
    keys: [
      {
        kid: 'ak_2026_12_vec1',
        alg: 'P256-HKDF-SHA256-AES256GCM',
        pub: 'BCOTDVVR7h2evif0ZW73xdbjfG42rEYiAjs1h4sYmWrsdCqrMvJ7Pa3GlsWY1BLSUnC2Js-WHVcZ3Kg2uGmJHCQ',
        expires_at: '2027-01-30T00:00:00Z',
      },
    ],
    mode: 'optional',
  };
  assert.match(adsos.buildCanonicalAppCryptoManifest(appCryptoSample), /^adsos-enc-manifest-v1\n1\nak_2026_12_vec1\noptional\n/);

  // 1. Emulator / devtools detection from uni.getSystemInfoSync
  const simSignals = adsos.collectPlatformIntegrity({
    appId: 'com.demo.uni',
    uniRuntime: {
      getSystemInfoSync: () => ({ platform: 'devtools', brand: 'generic', model: 'Android SDK built for x86' }),
    },
  });
  assert.equal(simSignals.is_emulator, true);
  assert.equal(simSignals.is_simulator, true);
  assert.equal(simSignals.app_bundle_id, 'com.demo.uni');

  // 2. Clean device + fetchSdkConfig app_crypto + cryptoHook wrap/unwrap
  let sealedPlaintext = '';
  const cfg = {
    endpoint: 'https://display.example.com',
    brandId: 'br_uni',
    appId: 'com.demo.uni',
    uniRuntime: {
      getSystemInfoSync: () => ({ platform: 'android', brand: 'Google', model: 'Pixel 8' }),
    },
    cryptoHook: {
      verifyManifest: () => true,
      sealRequest: async ({ plaintext, config }) => {
        sealedPlaintext = plaintext;
        return { envelope: { v: 1, kid: config.active_kid, ct: 'uni_wrapped' }, session: { ok: true } };
      },
      openResponse: async ({ envelope }) => envelope.ct,
    },
    request: async (opts) => {
      seen.push(opts);
      if (opts.url.endsWith('/v1/sdk/config')) {
        return { status: 200, body: { ok: true, app_crypto: appCryptoSample } };
      }
      const decPayload = JSON.stringify({
        ok: true,
        decision: {
          requestId: 'uni_w15_1',
          trackers: {
            impression: 'https://display.example.com/v1/imp?rid=uni_w15_1&exp=9&sig=i',
            viewability: 'https://display.example.com/v1/view?rid=uni_w15_1&exp=9&sig=v',
            click: 'https://display.example.com/v1/click?rid=uni_w15_1&exp=9&sig=c',
          },
        },
      });
      return { status: 200, body: { v: 1, kid: 'ak_2026_12_vec1', nonce: 'n1', ct: decPayload } };
    },
  };

  await adsos.fetchSdkConfig(cfg);
  assert.equal(adsos.getAppCryptoConfig(cfg).active_kid, 'ak_2026_12_vec1');

  const res = await adsos.requestAd(cfg, { siteId: 's1', zoneId: 'z1' });
  assert.equal(res.filled, true);
  assert.equal(seen[1].header['Content-Type'], 'application/vnd.adsos.enc.v1+json');
  const inner = JSON.parse(sealedPlaintext);
  assert.equal(inner.mobile_signals.is_emulator, false);
  assert.equal(inner.mobile_signals.platform, 'android');
  assert.equal(inner.app_id, 'com.demo.uni');
});
