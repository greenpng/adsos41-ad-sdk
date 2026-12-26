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
