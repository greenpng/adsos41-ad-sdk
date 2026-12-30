import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildVastUrl,
  computeRectVisibilityBps,
  parseTrackerProof,
  releaseOnNoRender,
  reportAdFeedback,
  requestAd,
  requestAttestationChallenge,
  resolveDualTrackClick,
  resolveSafeLanding,
  sanitizePassbackHtml,
  submitCmpReceipt,
  trackClick,
  trackImpression,
  trackViewability,
  verifyAttestation,
  type AdsosRnConfig,
} from '../src/index.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

test('React Native client requestAd, trackImpression/Viewability/Click, and releaseOnNoRender over HTTP', async () => {
  const seen: Array<{ method: string; path: string; body: Record<string, unknown> }> = [];
  let mode: 'fill' | 'nofill' | 'err' = 'fill';

  const srv = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      const parsed = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
      seen.push({ method: req.method ?? '', path: req.url ?? '', body: parsed });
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
        const rid = String(parsed.requestId ?? 'rn_1');
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          ok: true,
          decision: {
            requestId: rid,
            auctionId: 'auc_1',
            campaignId: 'cmp_1',
            creativeId: 'cre_1',
            billingModel: 'CPM',
            format: 'banner',
            width: 320,
            height: 50,
            kind: 'image',
            imageUrl: 'https://cdn.example/banner.png',
            landingUrl: 'https://advertiser.example/landing',
            trackers: {
              impression: `https://ads.example/v1/imp?rid=${rid}&exp=1999999999&sig=sigimp`,
              viewability: `https://ads.example/v1/view?rid=${rid}&exp=1999999999&sig=sigview`,
              click: `https://ads.example/v1/click?rid=${rid}&exp=1999999999&sig=sigclk`,
            },
          },
        }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{"ok":true}');
    });
  });

  await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', resolve));
  try {
    const addr = srv.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;
    const cfg: AdsosRnConfig = {
      endpoint: `http://127.0.0.1:${port}`,
      fetchImpl: fetch,
      now: () => 1700000000000,
    };

    const res = await requestAd(cfg, {
      siteId: 's1',
      zoneId: 'z1',
      device: { type: 'mobile', width: 320, height: 50 },
      consent: { region: 'GPP', gpp: 'DBABLA', gppSid: [2, 7], gpc: true, purposeConsents: ['1', '2'] },
      keywords: ['sports'],
    });
    assert.equal(res.filled, true);
    assert.ok(res.decision);
    assert.equal(seen[0].body.brand_id, undefined);
    assert.equal((seen[0].body.device as Record<string, unknown>).os, 'react-native');
    assert.equal((seen[0].body.consent as Record<string, unknown>).gppSid, '2,7');
    assert.equal((seen[0].body.consent as Record<string, unknown>).gpc, true);

    assert.equal(await trackImpression(cfg, res.decision, true), 200);
    const impEv = (seen[1].body.events as Array<Record<string, unknown>>)[0];
    assert.equal(impEv.event_type, 'impression');
    assert.equal(impEv.sig, 'sigimp');
    assert.equal(impEv.rendered, true);

    assert.equal(await trackViewability(cfg, res.decision, 7500, 1100, true), 200);
    const viewEv = (seen[2].body.events as Array<Record<string, unknown>>)[0];
    assert.equal(viewEv.event_type, 'viewability');
    assert.equal(viewEv.visible_ratio_bps, 7500);
    assert.equal(viewEv.continuous_visible_ms, 1100);

    assert.equal(await trackClick(cfg, res.decision, { visibleRatioBps: 7500, timeToClickMs: 420 }), 200);
    const clkEv = (seen[3].body.events as Array<Record<string, unknown>>)[0];
    assert.equal(clkEv.event_type, 'click');
    assert.equal(clkEv.time_to_click_ms, 420);

    assert.equal(await releaseOnNoRender(cfg, res.decision, 'asset_load_error'), 200);
    assert.equal(seen[4].path, '/v1/reservations/release');
    assert.equal(seen[4].body.reason, 'asset_load_error');

    const fb = await reportAdFeedback(cfg, { decision: res.decision, reasonCode: 'misleading', action: 'report' });
    assert.equal(fb.status, 200);
    assert.equal(seen[5].path, '/v1/public/ad-feedback');

    const cmp = await submitCmpReceipt(cfg, { siteId: 's1', consentMode: 'tcf_v2', region: 'GDPR', gdprApplies: true });
    assert.equal(cmp.status, 200);
    assert.equal(seen[6].path, '/v1/public/cmp/receipt');

    assert.equal(sanitizePassbackHtml('<script>x()</script><div onclick="y()">pb</div>'), '<div>pb</div>');
    // EXT-P1-15 fixpoint hardening: nested <script>, slash-delimited on*=, and data:/vbscript:/javascript: URIs
    const rnNested = sanitizePassbackHtml('<scr<script></script>ipt>alert(1)</scr<script></script>ipt><img/onerror=alert(1) src="x"><a href="data:text/html,xss">d</a>');
    assert.ok(!/<script/i.test(rnNested), `nested script survived: ${rnNested}`);
    assert.ok(!/\bonerror\s*=/i.test(rnNested), `slash onerror survived: ${rnNested}`);
    assert.ok(!/(?:javascript|vbscript|data)\s*:/i.test(rnNested), `unsafe URI survived: ${rnNested}`);

    mode = 'nofill';
    const noFill = await requestAd(cfg, { siteId: 's1', zoneId: 'z1', device: { type: 'mobile' }, consent: { region: 'NONE' } });
    assert.equal(noFill.filled, false);

    mode = 'err';
    await assert.rejects(
      () => requestAd(cfg, { siteId: 's1', zoneId: 'z1', device: { type: 'mobile' }, consent: { region: 'NONE' } }),
      /HTTP 500/,
    );
  } finally {
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }
});

test('React Native helpers and banner.tsx render-gating contracts', () => {
  assert.equal(computeRectVisibilityBps(0, 0, 320, 50, 375, 812), 10000);
  assert.equal(computeRectVisibilityBps(215, 0, 320, 50, 375, 812), 5000);
  assert.equal(computeRectVisibilityBps(400, 0, 320, 50, 375, 812), 0);
  assert.equal(computeRectVisibilityBps(0, 0, 0, 50, 375, 812), 0);

  const cfg: AdsosRnConfig = { endpoint: 'https://ads.example/', fetchImpl: fetch };
  const vast = buildVastUrl(cfg, 's1', 'z1', 'rewarded');
  assert.equal(vast, 'https://ads.example/v1/vast?site=s1&zone=z1&placement=rewarded');

  const proof = parseTrackerProof('https://ads.example/v1/imp?rid=r1&exp=99&sig=abc');
  assert.deepEqual(proof, { rid: 'r1', exp: '99', sig: 'abc' });

  const baseDecision = {
    requestId: 'r1', auctionId: 'a1', campaignId: 'c1', creativeId: 'cr1',
    billingModel: 'CPM', format: 'banner', width: 320, height: 50, kind: 'image',
    trackers: { impression: '', viewability: '', click: '' },
  };
  assert.equal(
    resolveSafeLanding({ ...baseDecision, deepLinkUrl: 'javascript:alert(1)', landingUrl: 'https://safe.example/ok' }),
    'https://safe.example/ok',
  );
  assert.equal(
    resolveSafeLanding({ ...baseDecision, deepLinkUrl: 'vbscript:x', landingUrl: 'data:text/html,xss' }),
    null,
  );

  const bannerSrc = fs.readFileSync(path.resolve(__dirname, '../src/banner.tsx'), 'utf8');
  assert.match(bannerSrc, /onLoad=\{.*handleAssetRendered/);
  assert.match(bannerSrc, /onError=\{.*handleAssetError/);
  assert.match(bannerSrc, /measureInWindow/);
  assert.match(bannerSrc, /AppState\.addEventListener/);
  assert.match(bannerSrc, /releaseOnNoRender/);
  assert.match(bannerSrc, /native_feed/);
});

test('React Native Wave 16 3A: dual-track click_id, two-phase view_anchor_sig, and /v1/attestation/*', async () => {
  const seen: Array<{ path: string; body: Record<string, unknown> }> = [];
  const srv = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      const parsed = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
      seen.push({ path: req.url ?? '', body: parsed });
      if (req.url === '/v1/attestation/challenge') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, nonce_id: 'n_rn_1' }));
        return;
      }
      if (req.url === '/v1/attestation/verify') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, verified: true }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, view_anchor_sig: 'vsig_rn_1' }));
    });
  });

  await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', resolve));
  try {
    const port = (srv.address() as { port: number }).port;
    const cfg: AdsosRnConfig = { endpoint: `http://127.0.0.1:${port}`, fetchImpl: fetch };
    const ch = await requestAttestationChallenge(cfg, { platform: 'android', publisherId: 'p1', appId: 'com.demo.rn' });
    assert.equal(ch.nonceId, 'n_rn_1');
    const ver = await verifyAttestation(cfg, { platform: 'android', publisherId: 'p1', appId: 'com.demo.rn', nonceId: ch.nonceId, token: 'dummy_rn_attest' });
    assert.equal(ver.attestation.token, 'dummy_rn_attest');

    const dec = {
      requestId: 'r_rn_3a', auctionId: 'a1', campaignId: 'c1', creativeId: 'cr1',
      billingModel: 'vCPM', format: 'native_feed', width: 320, height: 180, kind: 'image',
      clickId: 'clk_rn_3a',
      clickNavigationMode: 'direct_async' as const,
      clickRedirectUrl: 'https://ads.example/v1/click?rid=r_rn_3a',
      resolvedLandingUrl: 'https://adv.example/rn?cid=clk_rn_3a',
      resolvedDeepLinkUrl: 'myapp://rn?cid=clk_rn_3a',
      viewAnchorToken: 'dummy_anchor_rn',
      trackers: {
        impression: 'https://ads.example/v1/imp?rid=r_rn_3a&exp=1999999999&sig=i',
        viewability: 'https://ads.example/v1/view?rid=r_rn_3a&exp=1999999999&sig=v',
        click: 'https://ads.example/v1/click?rid=r_rn_3a&exp=1999999999&sig=c',
      },
    };
    const plan = resolveDualTrackClick(dec);
    assert.ok(plan);
    assert.equal(plan.mode, 'direct_async');
    assert.ok(plan.url && plan.url.includes('cid=clk_rn_3a'));

    await trackImpression(cfg, dec, true);
    await trackViewability(cfg, dec, 6000, 1200, true, { viewAnchorSig: 'vsig_rn_1' });
    await trackClick(cfg, dec, { visibleRatioBps: 6000, timeToClickMs: 300 });
    const viewEv = seen.find((s) => s.path === '/v1/events/batch' && (s.body.events as Array<Record<string, unknown>>)[0].event_type === 'viewability');
    assert.equal((viewEv!.body.events as Array<Record<string, unknown>>)[0].view_anchor_sig, 'vsig_rn_1');
    const clkEv = seen.find((s) => s.path === '/v1/events/batch' && (s.body.events as Array<Record<string, unknown>>)[0].event_type === 'click');
    assert.equal((clkEv!.body.events as Array<Record<string, unknown>>)[0].event_id, 'clk_rn_3a');
  } finally {
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }
});


test('React Native commercial UI: resolveStyleTokens/Layout (L1/L2) and component contracts', async () => {
  const { resolveStyleTokens, resolveStyleLayout, sanitizeStyleTokenValue, trackVastComplete } = await import('../src/index.ts');

  assert.equal(sanitizeStyleTokenValue('url(javascript:alert(1))'), '');
  assert.equal(sanitizeStyleTokenValue('#1d4ed8'), '#1d4ed8');

  const dark = resolveStyleTokens({
    tokens: { theme: 'dark', cta_bg: '#2563eb', border_radius: '16px', bg_color: 'expression(1)' },
  });
  assert.equal(dark.theme, 'dark');
  assert.equal(dark.ctaBg, '#2563eb');
  assert.equal(dark.bgColor, '#0f172a');
  assert.equal(dark.borderRadiusNum, 16);

  const layout = resolveStyleLayout({
    layout: { direction: 'row', gap: '12px', align: 'center', blocks: ['sponsor', 'media', 'title', 'bad_block', 'cta'] },
  });
  assert.equal(layout.direction, 'row');
  assert.equal(layout.gapNum, 12);
  assert.equal(layout.align, 'center');
  assert.deepEqual(layout.blocks, ['sponsor', 'media', 'title', 'cta']);

  // Verify vast_complete wire event
  let postedBody: Record<string, unknown> | null = null;
  const mockFetch = (async (_u: string | URL | Request, init?: RequestInit) => {
    postedBody = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  }) as typeof fetch;
  const vastStatus = await trackVastComplete(
    { endpoint: 'https://ads.example', fetchImpl: mockFetch },
    {
      requestId: 'r_rn_rew', auctionId: 'a', campaignId: 'c', creativeId: 'cr',
      billingModel: 'CPM', format: 'rewarded', width: 320, height: 480, kind: 'video',
      trackers: {
        impression: 'https://ads.example/v1/imp?rid=r_rn_rew&exp=9&sig=s',
        viewability: 'https://ads.example/v1/view?rid=r_rn_rew&exp=9&sig=s',
        click: 'https://ads.example/v1/click?rid=r_rn_rew&exp=9&sig=s',
      },
    },
    10000,
  );
  assert.equal(vastStatus, 200);
  assert.equal(((postedBody as any).events[0] as Record<string, unknown>).event_type, 'vast_complete');

  // Verify commercial UI component contracts
  const bannerSrc = fs.readFileSync(path.resolve(__dirname, '../src/banner.tsx'), 'utf8');
  const nativeSrc = fs.readFileSync(path.resolve(__dirname, '../src/native-card.tsx'), 'utf8');
  const interSrc = fs.readFileSync(path.resolve(__dirname, '../src/interstitial-modal.tsx'), 'utf8');
  const rewSrc = fs.readFileSync(path.resolve(__dirname, '../src/rewarded-modal.tsx'), 'utf8');
  const barrelSrc = fs.readFileSync(path.resolve(__dirname, '../src/components.tsx'), 'utf8');

  assert.match(bannerSrc, /adsos-banner-corner-pill/);
  assert.match(bannerSrc, /adsos-banner-feedback-card/);
  assert.match(nativeSrc, /export function AdsosNativeCard/);
  assert.match(nativeSrc, /resolveStyleLayout/);
  assert.match(interSrc, /export function AdsosInterstitialModal/);
  assert.match(interSrc, /width:\s*44,\s*\n\s*height:\s*44,\s*\n\s*borderRadius:\s*22/);
  assert.match(rewSrc, /export function AdsosRewardedModal/);
  assert.match(rewSrc, /resolveRewardDisplay/);
  assert.match(rewSrc, /adsos-rewarded-endcard/);
  assert.match(barrelSrc, /AdsosNativeCard/);
  assert.match(barrelSrc, /AdsosInterstitialModal/);
  assert.match(barrelSrc, /AdsosRewardedModal/);
});


test('React Native Wave 2 Lane J: zoneControls, rewardPolicy (+500 Gems), promoCode, appNativeRequireViewport1px, and hideAfterClickSec', async () => {
  const {
    resolveZoneControls,
    resolveStyleTokens,
    resolveRewardDisplay,
    recordCreativeClickHide,
    isCreativeHidden,
    clearHiddenCreatives,
  } = await import('../src/index.ts');

  clearHiddenCreatives();
  const rawZc = {
    themeMode: 'custom' as const,
    bgColor: '#ecfdf5',
    textColor: '#064e3b',
    accentColor: '#059669',
    borderRadiusPx: 18,
    closeDelaySec: 3,
    videoStartMuted: true,
    appNativeRequireViewport1px: true,
  };
  const zc = resolveZoneControls(rawZc);
  assert.equal(zc.accentColor, '#059669');
  assert.equal(zc.borderRadiusPx, 18);
  assert.equal(zc.closeDelaySec, 3);
  assert.equal(zc.videoStartMuted, true);
  assert.equal(zc.appNativeRequireViewport1px, true);

  const styled = resolveStyleTokens({ tokens: { cta_bg: '#1d4ed8' } }, { zoneControls: zc });
  assert.equal(styled.ctaBg, '#059669');
  assert.equal(styled.borderRadiusNum, 18);
  assert.equal(styled.bgColor, '#ecfdf5');

  const dec = {
    requestId: 'r_rn_j', auctionId: 'a', campaignId: 'cmp_rn_j', creativeId: 'cr',
    billingModel: 'CPM', format: 'rewarded', width: 320, height: 480, kind: 'video',
    rewardPolicy: { rewardItem: 'Gems', rewardAmount: 500 },
    promoCode: 'RN500',
    hideAfterClickSec: 60,
    zoneControls: rawZc,
    trackers: { impression: '', viewability: '', click: '' },
  };
  const rp = resolveRewardDisplay(dec, 'en');
  assert.equal(rp.rewardAmount, 500);
  assert.equal(rp.rewardItem, 'Gems');
  assert.equal(rp.formatWatching(5), 'Watch 5s for +500 Gems');
  assert.equal(rp.formatUnlocked(), '+500 Gems Unlocked ✓');

  assert.equal(recordCreativeClickHide(dec, 1000), true);
  assert.equal(isCreativeHidden(dec, 20000), true);
  assert.equal(isCreativeHidden(dec, 70000), false);
  clearHiddenCreatives();

  const bannerSrc = fs.readFileSync(path.resolve(__dirname, '../src/banner.tsx'), 'utf8');
  const rewSrc = fs.readFileSync(path.resolve(__dirname, '../src/rewarded-modal.tsx'), 'utf8');
  assert.match(bannerSrc, /appNativeRequireViewport1px/);
  assert.match(bannerSrc, /recordCreativeClickHide/);
  assert.match(rewSrc, /resolveRewardDisplay/);
  assert.match(rewSrc, /adsos-promo-code-pill/);
});

test('React Native Wave 15: AdsosSecurityBridge adsos-enc-v1 P-256 & X25519 golden vectors, Ed25519 manifest, and encrypted HTTP retry', async () => {
  const {
    ADSOS_ENC_ALG_P256,
    ADSOS_ENC_ALG_X25519,
    ADSOS_ENC_MEDIA_TYPE,
    ADSOS_SERVER_TIME_HEADER,
    AdsosSecurityBridge,
    base64UrlDecode,
    buildCanonicalManifestString,
    buildRequestAadString,
    buildResponseAadString,
    bytesToHex,
    fetchSdkConfig,
    hexToBytes,
    openRequestEnvelopeForTest,
    openResponseEnvelopeJs,
    sealRequestEnvelopeJs,
    sealResponseEnvelopeForTest,
    verifyKeyManifest,
  } = await import('../src/index.ts');

  // 1. Exact adsos_enc_v1_p256 golden vector from task/contracts/wave15-multitraffic-app-crypto-v1.json
  const vecServerDHex = 'bc897f89807531bf015b2a121b65724f31d833b7918083987912486313ff05d4';
  const vecServerPubHex = '0423930d5551ee1d9ebe27f4656ef7c5d6e37c6e36ac4622023b35878b18996aec742aab32f27b3dadc696c598d412d25270b626cf961d5719dca836b869891c24';
  const vecServerPubB64u = 'BCOTDVVR7h2evif0ZW73xdbjfG42rEYiAjs1h4sYmWrsdCqrMvJ7Pa3GlsWY1BLSUnC2Js-WHVcZ3Kg2uGmJHCQ';
  const vecClientDHex = '894bd35d4aefced576480ef151420dd8f120a89186966166cdf790ab934a8855';
  const vecClientPubB64u = 'BOldH-Esbs6Fu3HdQsS4aYVkmVt0OeX3tRNCyVe7vBTpNK7J0Ica1xQN-JimS-VgjEsAX6-bVHdbNOmnV1VoxtU';
  const vecNonceHex = '00112233445566778899aabbccddeeff';
  const vecNonceB64u = 'ABEiM0RVZneImaq7zN3u_w';

  const reqPlaintext = '{"brand_id":"br_vec_alpha","app_id":"com.example.adsos.vec","zone_id":"zn_app_vec_01","publisher_type":"mobile_app","format":"300x250","request_id":"req_vec_app_001"}';
  const expectedReqAad = 'adsos-enc-v1|req|ak_2026_12_vec1|P256-HKDF-SHA256-AES256GCM|br_vec_alpha|com.example.adsos.vec|zn_app_vec_01|1798608000000|ABEiM0RVZneImaq7zN3u_w|android/4.2.0|POST|/v1/ad/request';
  const expectedReqCt = '0GvV_0e0wPEo15fpJLng7IcPTQh2p_iV7N2-10KVC5pdQOdiH84AvG5JAfhNbBQCjaCKXIPefTTH3mxCmnhCBgPX8U1mErzi4Ql75Oc09f_Bj0x7W_Ptp1Aa1bnqqYHltrPDtzHN1CmXLt4INIyQhIZYQK5Np4wOMaEhjf54QBXifsW9OBw2-eupX7xgsGHcP_ZT6efT0dDjdoNC6dMsayi9FnCZYqVL_4wGl6_rQaA1FfV6aQ8';

  assert.equal(
    buildRequestAadString({
      kid: 'ak_2026_12_vec1',
      alg: ADSOS_ENC_ALG_P256,
      brandId: 'br_vec_alpha',
      appId: 'com.example.adsos.vec',
      zoneId: 'zn_app_vec_01',
      sdkVer: 'android/4.2.0',
      tsMs: 1798608000000,
      nonceB64u: vecNonceB64u,
      httpMethod: 'POST',
      httpPath: '/v1/ad/request',
    }),
    expectedReqAad,
  );

  const sealed = await sealRequestEnvelopeJs({
    plaintextUtf8: reqPlaintext,
    serverPubB64u: vecServerPubB64u,
    kid: 'ak_2026_12_vec1',
    alg: ADSOS_ENC_ALG_P256,
    brandId: 'br_vec_alpha',
    appId: 'com.example.adsos.vec',
    zoneId: 'zn_app_vec_01',
    sdkVer: 'android/4.2.0',
    httpMethod: 'POST',
    httpPath: '/v1/ad/request',
    tsMs: 1798608000000,
    deterministicClientPrivateRaw: hexToBytes(vecClientDHex),
    deterministicNonceRaw: hexToBytes(vecNonceHex),
  });

  assert.ok(sealed.derived);
  assert.equal(bytesToHex(sealed.derived.sharedZ), 'e601ebd11a1bd3ad6498aa0e2e77e76dea5974af40f113aa95a56b904eabf46c');
  assert.equal(bytesToHex(sealed.derived.salt), '0fcc775fb21376bce135c454d7caa36daf9ce114fe865ec524a48cf91c1acaa0');
  assert.equal(bytesToHex(sealed.derived.prk), '1a6d01ab05efe716076625bcff441492c072f458b2d99126751bcf99aa1c8af5');
  assert.equal(bytesToHex(sealed.derived.reqKey), '3c09ed06777ecce2375ea71e7cddb70ab9223f9eda28895f11ca0810e15fda86');
  assert.equal(bytesToHex(sealed.derived.reqIv), 'fac780490aedf0b60fedba95');
  assert.equal(bytesToHex(sealed.derived.respKey), 'ed274b7f07adba3a74b1109b288240890d41863f25af37a547d47796a4f072fd');
  assert.equal(bytesToHex(sealed.derived.respIv), '93ad5f17988a3a393645cbc9');
  assert.equal(sealed.envelope.epk, vecClientPubB64u);
  assert.equal(sealed.envelope.ct, expectedReqCt);

  const openedReq = await openRequestEnvelopeForTest(
    sealed.envelope,
    hexToBytes(vecServerDHex),
    hexToBytes(vecServerPubHex),
    'POST',
    '/v1/ad/request',
  );
  assert.equal(openedReq.plaintextUtf8, reqPlaintext);

  const respPlaintext = '{"request_id":"req_vec_app_001","fill":true,"creative_id":"cr_vec_001","format":"300x250"}';
  const expectedRespCt = 'njRsg_42yUxOC10YEsEgLHY2sU6JgiUgk8Zn0ZhqrwsUY7_xu-pc8nQlit_DHSq4eipldCtZOvLt4mT42e_9EK5MmTJSz9L87HOnSOFQuvvncbPcD77PJ0GyUQSRrWfmL-G4uHcyUa-fpw';
  assert.equal(
    buildResponseAadString('ak_2026_12_vec1', 'br_vec_alpha', 'com.example.adsos.vec', vecNonceB64u, 200),
    'adsos-enc-v1|resp|ak_2026_12_vec1|br_vec_alpha|com.example.adsos.vec|ABEiM0RVZneImaq7zN3u_w|200',
  );
  const respEnv = await sealResponseEnvelopeForTest({
    plaintextUtf8: respPlaintext,
    derived: openedReq.derived,
    kid: 'ak_2026_12_vec1',
    brandId: 'br_vec_alpha',
    appId: 'com.example.adsos.vec',
    nonceB64u: vecNonceB64u,
    httpStatus: 200,
  });
  assert.equal(respEnv.ct, expectedRespCt);
  assert.equal(await openResponseEnvelopeJs(respEnv, sealed.session, 200), respPlaintext);
  await assert.rejects(() => openResponseEnvelopeJs(respEnv, sealed.session, 201));
  sealed.session.zeroize();

  // 2. Optional X25519 golden vector verification
  const xSealed = await sealRequestEnvelopeJs({
    plaintextUtf8: '{"brand_id":"br_vec_alpha","app_id":"com.example.adsos.vec","zone_id":"zn_app_vec_01","publisher_type":"mobile_app","format":"interstitial","request_id":"req_vec_ios_001"}',
    serverPubB64u: 'WzO_H3LwD4_Dan60mh_ZMIdrWXhKV3xapLJSz5H87C0',
    kid: 'ak_2026_12_xvec1',
    alg: ADSOS_ENC_ALG_X25519,
    brandId: 'br_vec_alpha',
    appId: 'com.example.adsos.vec',
    zoneId: 'zn_app_vec_01',
    sdkVer: 'ios/4.2.0',
    httpMethod: 'POST',
    httpPath: '/v1/ad/request',
    tsMs: 1798608000000,
    deterministicClientPrivateRaw: hexToBytes('9e4142ad4ec6bdf49fa037520003dfa65fbc0507d6d2ca643abbf8c0a5e92a48'),
    deterministicNonceRaw: base64UrlDecode('_-7dzLuqmYh3ZlVEMyIRAA'),
  });
  assert.equal(
    xSealed.envelope.ct,
    'yxrtHK8USOz9YyEq1usxBth_vy9qYlE5UoCF-syFXqXZET5wrzDQNAHN5Wt1CbaRO2CyxNZQ0mn9BNG796twM694agGQv0bNpdMcBQawhSSsRS1XLs89cGq5_FUt0kkklTsLPLhuTKCCjfwK_SE5X07AsjN8wfhWnG9FZZJ2rTt5hYa1u87EA9fGpm0SCcEsHLf8lDt4rczPPHENoUEGEFlmF_OXc9bz62ajhWRp9_7n_fR4QYT0mA07Vw',
  );
  assert.equal(
    await openResponseEnvelopeJs(
      {
        v: 1,
        kid: 'ak_2026_12_xvec1',
        nonce: '_-7dzLuqmYh3ZlVEMyIRAA',
        ct: 'HyAAKHROaP6-bT4a0T4UpdozeJsE0cV3WcCO2fuvPSvz7j9UZugsftox6R_FB7jnH4M1SF6vFAdknZ2ZZVRYGWGImHkenIUbRJE9x3hZpBUJXjXUeekcyhe2irl4jaQDxbCMN7TtllGIhsuKnDwF',
      },
      xSealed.session,
      200,
    ),
    '{"request_id":"req_vec_ios_001","fill":true,"creative_id":"cr_vec_002","format":"interstitial"}',
  );

  // 3. Exact Ed25519 key manifest golden vector
  const vecRootPubB64u = '0KPV9MguM83_CjWQJV2vPDtjlzIgzhd9Bid1pMtW5Z0';
  const manifestCfg = {
    version: 1,
    active_kid: 'ak_2026_12_vec1',
    keys: [
      {
        kid: 'ak_2026_12_vec1',
        alg: ADSOS_ENC_ALG_P256,
        pub: vecServerPubB64u,
        expires_at: '2027-01-30T00:00:00Z',
      },
    ],
    manifest_sig_alg: 'ed25519',
    manifest_sig_kid: 'mk_root_vec1',
    manifest_sig: '833112bc0141887072a3edd4b9efb247793636583990d6e70801bb819f4cab6d7a55a16004a5917479e6b2a52a4af60faea0e85f4d8e04a1b32f17ce11d31c0e',
    spki_pins_sha256: [],
    mode: 'optional',
  };
  assert.equal(
    buildCanonicalManifestString(manifestCfg),
    `adsos-enc-manifest-v1\n1\nak_2026_12_vec1\noptional\nak_2026_12_vec1|P256-HKDF-SHA256-AES256GCM|${vecServerPubB64u}|2027-01-30T00:00:00Z`,
  );
  assert.equal(await verifyKeyManifest(manifestCfg, base64UrlDecode(vecRootPubB64u)), true);
  assert.equal(await verifyKeyManifest({ ...manifestCfg, mode: 'strict' }, base64UrlDecode(vecRootPubB64u)), false);

  // 4. E2E encrypted HTTP round-trip with 401 clock skew retry + mobile_signals via NativeModule bridge
  const serverNow = 1798608000000;
  let adAttempts = 0;
  const captured: { mobileSignals: Record<string, unknown> | null } = { mobileSignals: null };
  const srv = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      void (async () => {
        if (req.url === '/v1/sdk/config') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true, app_crypto: manifestCfg }));
          return;
        }
        if (req.url === '/v1/ad/request') {
          adAttempts++;
          assert.ok(String(req.headers['content-type'] || '').includes(ADSOS_ENC_MEDIA_TYPE));
          if (adAttempts === 1) {
            res.writeHead(401, {
              'Content-Type': 'application/json',
              [ADSOS_SERVER_TIME_HEADER]: String(serverNow),
            });
            res.end(JSON.stringify({ ok: false, error: 'app_crypto_clock_skew' }));
            return;
          }
          const env = JSON.parse(raw);
          const opened = await openRequestEnvelopeForTest(
            env,
            hexToBytes(vecServerDHex),
            hexToBytes(vecServerPubHex),
            'POST',
            '/v1/ad/request',
          );
          const inner = JSON.parse(opened.plaintextUtf8) as Record<string, unknown>;
          captured.mobileSignals = (inner.mobile_signals as Record<string, unknown>) || null;
          const rid = String(inner.requestId || 'rn_enc');
          const respPlain = JSON.stringify({
            ok: true,
            decision: {
              requestId: rid,
              auctionId: 'auc_enc',
              campaignId: 'cmp_rn_enc',
              creativeId: 'cre_rn_enc',
              billingModel: 'CPM',
              format: '300x250',
              width: 300,
              height: 250,
              kind: 'html',
              trackers: {
                impression: `https://ads.example/v1/imp?rid=${rid}&exp=1999999999&sig=i`,
                viewability: `https://ads.example/v1/view?rid=${rid}&exp=1999999999&sig=v`,
                click: `https://ads.example/v1/click?rid=${rid}&exp=1999999999&sig=c`,
              },
            },
          });
          const encResp = await sealResponseEnvelopeForTest({
            plaintextUtf8: respPlain,
            derived: opened.derived,
            kid: env.kid,
            brandId: env.brand_id,
            appId: env.app_id,
            nonceB64u: env.nonce,
            httpStatus: 200,
          });
          res.writeHead(200, { 'Content-Type': ADSOS_ENC_MEDIA_TYPE });
          res.end(JSON.stringify(encResp));
          return;
        }
        res.writeHead(404);
        res.end();
      })();
    });
  });

  await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', resolve));
  try {
    const port = (srv.address() as { port: number }).port;
    const bridge = new AdsosSecurityBridge({
      collectMobileSignals: async () => ({
        is_emulator: false,
        is_rooted: false,
        hook_detected: false,
        sensor_count: 11,
        platform: 'android',
        app_bundle_id: 'com.example.adsos.vec',
      }),
    });
    const cfg: AdsosRnConfig = {
      endpoint: `http://127.0.0.1:${port}`,
      brandId: 'br_vec_alpha',
      appId: 'com.example.adsos.vec',
      pinnedManifestRootPubB64u: vecRootPubB64u,
      securityBridge: bridge,
      fetchImpl: fetch,
      now: () => serverNow - 600000,
    };

    const cfgRes = await fetchSdkConfig(cfg);
    assert.equal(cfgRes.status, 200);
    assert.equal(cfg.appCryptoConfig?.active_kid, 'ak_2026_12_vec1');

    const adRes = await requestAd(cfg, {
      siteId: 's_enc',
      zoneId: 'zn_app_vec_01',
      device: { type: 'mobile' },
      consent: { region: 'NONE' },
    });
    assert.equal(adRes.filled, true);
    assert.equal(adRes.decision?.campaignId, 'cmp_rn_enc');
    assert.equal(adAttempts, 2);
    assert.equal(cfg.clockOffsetMs, 600000);
    assert.equal(captured.mobileSignals?.sensor_count, 11);
    assert.equal(captured.mobileSignals?.app_bundle_id, 'com.example.adsos.vec');
  } finally {
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }
});
