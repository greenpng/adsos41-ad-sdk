import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { AdsosClient, COMPLIANCE_I18N_LABELS, PUBLIC_NO_FILL_REASONS, coarsenNoFillReason, sanitizePassbackHtml } from '../src/AdsosClient.ts';
import { AdsosBannerView } from '../src/AdsosBannerView.ts';
import { AdsosRewardedAd } from '../src/AdsosRewardedAd.ts';

test('Cocos Creator SDK multi-brand, render-gated impression, click, feedback, CMP receipt, passback & rewarded gate', async () => {
  const seen: Array<{ url: string; brand: string; body: Record<string, unknown> }> = [];
  let mode: 'fill' | 'passback' = 'fill';
  const srv = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      const parsed = raw ? JSON.parse(raw) : {};
      seen.push({ url: req.url || '', brand: String(req.headers['x-adsos-brand-id'] || ''), body: parsed });
      if (req.url === '/v1/ad/request') {
        if (mode === 'passback') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({
            ok: true,
            fill: false,
            passback: true,
            passback_html: '<script>evil()</script><div onclick="x()">House Fallback</div>',
            reason: 'NO_AD',
            decision: { fill: false, passback: true, width: 300, height: 250 },
          }));
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          ok: true,
          decision: {
            requestId: parsed.requestId,
            campaignId: 'cmp_cc',
            creativeId: 'cr_cc',
            durationSec: 5,
            landingUrl: 'https://advertiser.example/cocos',
            compliance: {
              matched_packs: ['EU_GDPR_DSA'],
              matched_pack_versions: ['2026.1'],
              party_countries: ['DE'],
              privacy_mode: 'contextual_only',
              ad_label_required: true,
              ad_label_text: 'Anzeige',
              one_click_close_required: true,
              why_this_ad_required: true,
              why_this_ad_url: 'https://dsa.example/v1/why-this-ad?request_id=' + parsed.requestId,
              ai_generated: false,
              do_not_sell_link: false,
              cross_border_consent_required: false,
            },
            trackers: {
              impression: `https://ads.example/v1/imp?rid=${parsed.requestId}&exp=1999999999&sig=imp`,
              viewability: `https://ads.example/v1/view?rid=${parsed.requestId}&exp=1999999999&sig=view`,
              click: `https://ads.example/v1/click?rid=${parsed.requestId}&exp=1999999999&sig=clk`,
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
    const port = (srv.address() as { port: number }).port;

    // 1. Default brandId is "" and omits X-AdsOS-Brand-ID + brand_id
    const defaultClient = new AdsosClient({ endpoint: `http://127.0.0.1:${port}` });
    assert.equal(defaultClient.brandId, '');
    await defaultClient.requestAd({ siteId: 's_def', zoneId: 'z_def', consent: { region: 'NONE' } });
    assert.equal(seen[0].brand, '');
    assert.equal(seen[0].body.brand_id, undefined);

    // 2. Explicit brandId forwards X-AdsOS-Brand-ID and gates impression on confirmRendered()
    const client = new AdsosClient({ endpoint: `http://127.0.0.1:${port}`, brandId: 'br_games' });
    const banner = new AdsosBannerView(client);
    const beforeCount = seen.length;
    const dec = await banner.load({
      siteId: 's_cc',
      zoneId: 'z_cc',
      geo: { country: 'DE' },
      device: { language: 'de', attestation: { kind: 'play_integrity', token: 'pi_cc_1' } },
      consent: { region: 'NONE', visitorAge: 22 },
    });
    assert.ok(dec);
    assert.equal(seen[beforeCount].brand, 'br_games');
    assert.equal((seen[beforeCount].body.device as { attestation: { token: string } }).attestation.token, 'pi_cc_1');
    // Impression MUST NOT fire before confirmRendered
    assert.equal(seen.length, beforeCount + 1);
    assert.equal(banner.isRendered(), false);

    await banner.confirmRendered();
    assert.equal(banner.isRendered(), true);
    assert.equal(seen[beforeCount + 1].url, '/v1/events/batch');

    assert.equal(banner.complianceLabels('de').adLabel, 'Anzeige');
    assert.equal(Object.keys(COMPLIANCE_I18N_LABELS).length, 10);
    const visFired = await banner.onTickVisibility(0, 0, 300, 250, 400, 800, 1000);
    assert.equal(visFired, false);
    const visFired2 = await banner.onTickVisibility(0, 0, 300, 250, 400, 800, 2100);
    assert.equal(visFired2, true);

    const landing = await banner.handleClick();
    assert.equal(landing, 'https://advertiser.example/cocos');
    assert.ok(seen.some((s) => s.url === '/v1/events/batch' && (s.body.events as any[])[0].event_type === 'click'));

    const fbStatus = await banner.reportAd('misleading', 'report');
    assert.equal(fbStatus, 200);
    assert.ok(seen.some((s) => s.url === '/v1/public/ad-feedback'));

    const cmpRes = await client.submitCmpReceipt({ siteId: 's_cc', consentMode: 'tcf_v2', region: 'GDPR', gdprApplies: true });
    assert.equal(cmpRes.status, 200);
    assert.ok(seen.some((s) => s.url === '/v1/public/cmp/receipt'));

    // 3. Passback emits zero billing beacons
    mode = 'passback';
    const pbCountBefore = seen.length;
    const pbBanner = new AdsosBannerView(client);
    const pbDec = await pbBanner.load({ siteId: 's_cc', zoneId: 'z_pb', consent: { region: 'NONE' } });
    assert.equal(pbDec, null);
    assert.equal(pbBanner.isPassback(), true);
    assert.equal(seen.length, pbCountBefore + 1); // only /v1/ad/request, zero beacons

    // 4. Rewarded Ad refuses reward before completion, grants ONLY after countdown/video completion
    mode = 'fill';
    let earned = 0;
    let verified = 0;
    const rewarded = new AdsosRewardedAd(client, {
      onVerifyReward: async () => { verified++; return true; },
      onRewardEarned: () => { earned++; },
    });
    await rewarded.load('s_cc', 'z_rew', 'US');
    await rewarded.show();
    assert.equal(await rewarded.complete(), 0);
    assert.equal(earned, 0);
    assert.equal(verified, 0);

    await rewarded.tickCountdown(2500);
    assert.equal(earned, 0);
    await rewarded.tickCountdown(2500);
    assert.equal(rewarded.isCompleted(), true);
    assert.equal(verified, 1);
    assert.equal(earned, 1);
  } finally {
    srv.close();
  }
});

test('Cocos Creator Wave 16 3A: dual-track click_id, two-phase view_anchor_sig, >=1px native_feed gate, and /v1/attestation/*', async () => {
  const seen: Array<{ url: string; body: Record<string, unknown> }> = [];
  const srv = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      const body = raw ? JSON.parse(raw) : {};
      seen.push({ url: req.url || '', body });
      if (req.url === '/v1/attestation/challenge') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, nonce_id: 'n_cc_1' }));
        return;
      }
      if (req.url === '/v1/attestation/verify') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, verified: true }));
        return;
      }
      if (req.url === '/v1/ad/request') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          ok: true,
          decision: {
            requestId: body.requestId,
            format: 'native_feed',
            clickId: 'clk_cc_3a',
            clickNavigationMode: 'direct_async',
            clickRedirectUrl: 'https://ads.example/v1/click?rid=' + body.requestId,
            resolvedLandingUrl: 'https://adv.example/cc?cid=clk_cc_3a',
            resolvedDeepLinkUrl: 'myapp://cc?cid=clk_cc_3a',
            viewAnchorToken: 'dummy_anchor_cc',
            trackers: {
              impression: `https://ads.example/v1/imp?rid=${body.requestId}&exp=1999999999&sig=i`,
              viewability: `https://ads.example/v1/view?rid=${body.requestId}&exp=1999999999&sig=v`,
              click: `https://ads.example/v1/click?rid=${body.requestId}&exp=1999999999&sig=c`,
            },
          },
        }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, view_anchor_sig: 'vsig_cc_1' }));
    });
  });

  await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', resolve));
  try {
    const port = (srv.address() as { port: number }).port;
    const client = new AdsosClient({ endpoint: `http://127.0.0.1:${port}` });
    const ch = await client.requestAttestationChallenge({ platform: 'android', publisherId: 'p1', appId: 'com.demo.cc' });
    assert.equal(ch.nonceId, 'n_cc_1');
    const ver = await client.verifyAttestation({ platform: 'android', publisherId: 'p1', appId: 'com.demo.cc', nonceId: ch.nonceId, token: 'dummy_cc_attest' });
    assert.equal(ver.attestation.token, 'dummy_cc_attest');

    const banner = new AdsosBannerView(client);
    await banner.load({ siteId: 's_nf', zoneId: 'z_nf', device: { attestation: ver.attestation }, consent: { region: 'NONE' } });
    // native_feed MUST hold impression until >=1px visible!
    await banner.confirmRendered();
    assert.equal(seen.some((s) => s.url === '/v1/events/batch' && (s.body.events as any[])[0].event_type === 'impression'), false);
    // Offscreen tick still holds impression
    await banner.onTickVisibility(500, 0, 300, 250, 400, 800, 1000);
    assert.equal(seen.some((s) => s.url === '/v1/events/batch' && (s.body.events as any[])[0].event_type === 'impression'), false);
    // >=1px visible tick emits impression + Phase-1 anchor
    await banner.onTickVisibility(0, 0, 300, 250, 400, 800, 2000);
    assert.equal(seen.some((s) => s.url === '/v1/events/batch' && (s.body.events as any[])[0].event_type === 'impression'), true);
    // >=1000ms tick emits Phase-2 viewability carrying view_anchor_sig
    const fired = await banner.onTickVisibility(0, 0, 300, 250, 400, 800, 3200);
    assert.equal(fired, true);
    const viewEv = seen.find((s) => s.url === '/v1/events/batch' && (s.body.events as any[])[0].event_type === 'viewability' && (s.body.events as any[])[0].continuous_visible_ms >= 1000);
    assert.ok(viewEv && (viewEv.body.events as any[])[0].view_anchor_sig === 'vsig_cc_1');

    const target = await banner.handleClick();
    assert.ok(target && target.includes('cid=clk_cc_3a'));
    const clkEv = seen.find((s) => s.url === '/v1/events/batch' && (s.body.events as any[])[0].event_type === 'click');
    assert.equal((clkEv!.body.events as any[])[0].event_id, 'clk_cc_3a');
  } finally {
    srv.close();
  }
});

test('Cocos Creator AdsosBannerView stops TOUCH_END propagation on WhyThisAd, DoNotSell, ReportMute, and CloseAd', async () => {
  const prevCc = (globalThis as any).cc;
  const createdNodes: Record<string, any> = {};
  class MockNode {
    name: string;
    children: MockNode[] = [];
    handlers: Record<string, Array<(ev?: any) => void>> = {};
    active = true;
    constructor(name: string) {
      this.name = name;
      createdNodes[name] = this;
    }
    addComponent() { return {}; }
    addChild(c: MockNode) { this.children.push(c); }
    on(ev: string, fn: (e?: any) => void) {
      if (!this.handlers[ev]) this.handlers[ev] = [];
      this.handlers[ev].push(fn);
    }
    destroy() {}
  }

  let clickCount = 0;
  let whyCount = 0;
  let dnsCount = 0;
  let closeCount = 0;
  let feedbackPosts = 0;

  const srv = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      if (req.url === '/v1/ad/request') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          ok: true,
          decision: {
            requestId: 'req_prop',
            campaignId: 'cmp_prop',
            creativeId: 'cr_prop',
            landingUrl: 'https://advertiser.example/prop',
            compliance: {
              ad_label_required: true,
              ad_label_text: 'Ad',
              one_click_close_required: true,
              why_this_ad_required: true,
              why_this_ad_url: 'https://dsa.example/why',
              do_not_sell_link: true,
            },
            trackers: {
              impression: 'https://ads.example/v1/imp?rid=req_prop&exp=1999999999&sig=i',
              viewability: 'https://ads.example/v1/view?rid=req_prop&exp=1999999999&sig=v',
              click: 'https://ads.example/v1/click?rid=req_prop&exp=1999999999&sig=c',
            },
          },
        }));
        return;
      }
      if (req.url === '/v1/public/ad-feedback') {
        feedbackPosts++;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{"ok":true}');
    });
  });

  await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', resolve));
  (globalThis as any).cc = {
    Node: Object.assign(MockNode, { EventType: { TOUCH_END: 'touch-end' } }),
    Label: class {},
    Button: class {},
    sys: { openURL() {} },
  };
  try {
    const port = (srv.address() as { port: number }).port;
    const client = new AdsosClient({ endpoint: `http://127.0.0.1:${port}` });

    const dispatchChildTouch = (nodeName: string) => {
      const node = createdNodes[nodeName];
      assert.ok(node, `missing cc.Node ${nodeName}`);
      const rootNode = createdNodes.AdsosBannerRoot;
      assert.ok(rootNode, 'missing AdsosBannerRoot');
      let stopCalls = 0;
      const ev = {
        propagationStopped: false,
        stopPropagation() { stopCalls++; this.propagationStopped = true; },
      };
      for (const fn of node.handlers['touch-end'] || []) fn(ev);
      assert.equal(ev.propagationStopped, true, `${nodeName} must set event.propagationStopped = true`);
      assert.ok(stopCalls >= 1, `${nodeName} must call event.stopPropagation()`);
      // Even if a test harness dispatches to root afterward, root must not fire handleClick.
      if (!ev.propagationStopped) {
        for (const fn of rootNode.handlers['touch-end'] || []) fn(ev);
      } else {
        for (const fn of rootNode.handlers['touch-end'] || []) fn(ev);
      }
    };

    const banner1 = new AdsosBannerView(client, {
      onClick: () => { clickCount++; },
      onWhyThisAd: () => { whyCount++; },
      onDoNotSell: () => { dnsCount++; },
      onClose: () => { closeCount++; },
    });
    await banner1.load({ siteId: 's1', zoneId: 'z1', consent: { region: 'NONE' } });
    dispatchChildTouch('WhyThisAd');
    dispatchChildTouch('DoNotSell');
    dispatchChildTouch('CloseAd');
    for (let i = 0; i < 20 && closeCount === 0; i++) {
      await new Promise((r) => setTimeout(r, 10));
    }
    assert.equal(whyCount, 1);
    assert.equal(dnsCount, 1);
    assert.equal(closeCount, 1);
    assert.equal(clickCount, 0, 'compliance taps must never trigger root click handler');

    const banner2 = new AdsosBannerView(client, { onClick: () => { clickCount++; } });
    await banner2.load({ siteId: 's1', zoneId: 'z1', consent: { region: 'NONE' } });
    dispatchChildTouch('ReportMute');
    for (let i = 0; i < 20 && feedbackPosts === 0; i++) {
      await new Promise((r) => setTimeout(r, 10));
    }
    assert.equal(feedbackPosts, 1);
    assert.equal(clickCount, 0, 'ReportMute tap must never trigger root click handler');
  } finally {
    if (prevCc === undefined) delete (globalThis as any).cc;
    else (globalThis as any).cc = prevCc;
    srv.close();
  }
});

test('Cocos Creator P2-6 two-brand eventsOrigin and sdkConfig routing with endpoint fallback', async () => {
  const urls: string[] = [];
  const dec = {
    requestId: 'r_cc_p26',
    trackers: {
      impression: 'https://display.example.com/v1/imp?rid=r_cc_p26&exp=1999999999&sig=i',
      viewability: 'https://display.example.com/v1/view?rid=r_cc_p26&exp=1999999999&sig=v',
      click: 'https://display.example.com/v1/click?rid=r_cc_p26&exp=1999999999&sig=c',
    },
  };
  const mockFetch = (async (input: string | URL | Request) => {
    const url = String(input);
    urls.push(url);
    if (url.endsWith('/v1/sdk/config')) {
      return new Response(
        JSON.stringify({ endpoints: { events_batch: 'https://events-cfg.example.com/v1/events/batch' } }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    if (url.endsWith('/v1/ad/request')) {
      return new Response(JSON.stringify({ ok: true, decision: dec }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  const clientA = new AdsosClient({
    endpoint: 'https://display.example.com',
    eventsOrigin: 'https://events-a.example.com',
    brandId: 'br_a',
    fetchImpl: mockFetch,
  });
  const clientB = new AdsosClient({
    endpoint: 'https://display.example.com',
    eventsOrigin: 'https://events-b.example.com',
    brandId: 'br_b',
    fetchImpl: mockFetch,
  });
  const clientDefault = new AdsosClient({
    endpoint: 'https://display.example.com',
    fetchImpl: mockFetch,
  });
  const clientAutoCfg = new AdsosClient({
    endpoint: 'https://display.example.com',
    fetchImpl: mockFetch,
  });

  await clientA.requestAd({ siteId: 's_a', zoneId: 'z_a', consent: { region: 'NONE' } });
  await clientA.trackImpression(dec, true);
  await clientB.requestAd({ siteId: 's_b', zoneId: 'z_b', consent: { region: 'NONE' } });
  await clientB.trackClick(dec);
  await clientDefault.trackImpression(dec, true);
  await clientAutoCfg.fetchConfig();
  await clientAutoCfg.trackViewability(dec, 7000, 1100);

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

test('Cocos Creator LOG-01: coarsens all no-fill reasons to strict 5-value public allowlist', async () => {
  // EXT-P1-15 fixpoint hardening check
  const ccNested = sanitizePassbackHtml('<scr<script></script>ipt>alert(1)</scr<script></script>ipt><img/onerror=alert(1) src="x"><a href="data:text/html,xss">d</a>');
  assert.ok(!/<script/i.test(ccNested), `nested script survived: ${ccNested}`);
  assert.ok(!/\bonerror\s*=/i.test(ccNested), `slash onerror survived: ${ccNested}`);
  assert.ok(!/(?:javascript|vbscript|data)\s*:/i.test(ccNested), `unsafe URI survived: ${ccNested}`);
  const cases: Array<[string, string]> = [
    ['BLOCKED_IP', 'NOT_ELIGIBLE'],
    ['ZONE_QUARANTINED', 'NOT_ELIGIBLE'],
    ['compliance_blocked_coppa', 'NOT_ELIGIBLE'],
    ['no_fill_consent_denied', 'CONSENT_REQUIRED'],
    ['SITE_NOT_APPROVED', 'SLOT_CONFIG'],
    ['antifraud_circuit_open_paused', 'SERVICE_BUSY'],
    ['BUDGET_EXHAUSTED', 'NO_AD'],
    ['NOT_ELIGIBLE', 'NOT_ELIGIBLE'],
  ];
  for (const [raw, want] of cases) {
    const got = coarsenNoFillReason(raw);
    assert.ok(PUBLIC_NO_FILL_REASONS.has(got), `must be in public allowlist: ${got}`);
    assert.equal(got, want);
    const cli = new AdsosClient({
      endpoint: 'https://display.example.com',
      fetchImpl: async () => new Response(null, { status: 204, headers: { 'X-AdsOS-No-Fill-Reason': raw } }),
    });
    const res = await cli.requestAd({ siteId: 's1', zoneId: 'z1', consent: { region: 'NONE' } });
    assert.equal(res.filled, false);
    assert.equal(res.noFillReason, want);
  }
});


test('Cocos Creator commercial UI: AdsosBannerView corner pill, AdsosInterstitialAd countdown/close, AdsosRewardedAd SVG ring & End-Card, L1 tokens', async () => {
  const { buildCircularProgressRingSvg, resolveStyleTokens, sanitizeStyleTokenValue } = await import('../src/AdsosClient.ts');
  const { AdsosInterstitialAd } = await import('../src/AdsosInterstitialAd.ts');

  assert.equal(sanitizeStyleTokenValue('url(javascript:alert(1))'), '');
  const tokens = resolveStyleTokens({ tokens: { cta_bg: '#1d4ed8', bg_color: 'expression(1)', border_radius: '18px' } });
  assert.equal(tokens.ctaBg, '#1d4ed8');
  assert.equal(tokens.bgColor, '#0b1120');
  assert.equal(tokens.borderRadius, '18px');

  const ring5 = buildCircularProgressRingSvg(5, 5);
  assert.match(ring5, /<svg width="44" height="44"/);
  assert.match(ring5, />5s<\/text>/);
  const ring0 = buildCircularProgressRingSvg(0, 5);
  assert.match(ring0, />×<\/text>/);

  const seen: Array<{ url: string; body: Record<string, unknown> }> = [];
  const srv = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      const body = raw ? JSON.parse(raw) : {};
      seen.push({ url: req.url || '', body });
      if (req.url === '/v1/ad/request') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          ok: true,
          decision: {
            requestId: body.requestId,
            title: 'Dragon Arena Legends',
            body: 'Join 2M players and claim your starter chest',
            cta: 'Play Free',
            sponsorName: 'NovaGames',
            imageUrl: 'https://cdn.example/dragon.png',
            iconUrl: 'https://cdn.example/dragon-icon.png',
            countdownSec: 3,
            durationSec: 4,
            landingUrl: 'https://advertiser.example/dragon',
            style: { tokens: { cta_bg: '#1d4ed8', border_radius: '16px' } },
            compliance: { ad_label_required: true, ad_label_text: 'Ad', one_click_close_required: true },
            trackers: {
              impression: `https://ads.example/v1/imp?rid=${body.requestId}&exp=1999999999&sig=i`,
              viewability: `https://ads.example/v1/view?rid=${body.requestId}&exp=1999999999&sig=v`,
              click: `https://ads.example/v1/click?rid=${body.requestId}&exp=1999999999&sig=c`,
            },
          },
        }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{"ok":true}');
    });
  });

  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  try {
    const port = (srv.address() as { port: number }).port;
    const client = new AdsosClient({ endpoint: `http://127.0.0.1:${port}` });

    // 1. Banner commercial renderHtml (in-frame translucent corner pill, 0px height inflation)
    const banner = new AdsosBannerView(client, { width: 320, height: 50 });
    await banner.load({ siteId: 's_b', zoneId: 'z_b', consent: { region: 'NONE' } });
    const bannerHtml = banner.renderHtml();
    assert.match(bannerHtml, /data-adsos-corner-pill="1"/);
    assert.match(bannerHtml, /position:absolute;top:4px;right:4px/);
    assert.match(bannerHtml, /width:320px;height:50px/);

    // 2. Interstitial full lifecycle (countdown -> 44x44 close)
    let closedCount = 0;
    const inter = new AdsosInterstitialAd(client, { onClosed: () => { closedCount++; } });
    await inter.load('s_int', 'z_int', 'US');
    await inter.show();
    assert.equal(inter.isShown(), true);
    assert.equal(inter.isCloseEnabled(), false);
    assert.equal(await inter.close(), false, 'must block close while countdown active');
    const htmlBefore = inter.renderHtml();
    assert.match(htmlBefore, /data-adsos-cocos-interstitial="1"/);
    assert.match(htmlBefore, /<svg width="44" height="44"/);
    assert.match(htmlBefore, />3s<\/text>/);

    inter.tickCountdown(3000);
    assert.equal(inter.isCloseEnabled(), true);
    const htmlAfter = inter.renderHtml();
    assert.match(htmlAfter, />×<\/text>/);
    assert.equal(await inter.handleClick(), 'https://advertiser.example/dragon');
    assert.equal(await inter.close(), true);
    assert.equal(closedCount, 1);

    // 3. Rewarded commercial UI (golden capsule + SVG circular progress ring + post-video End-Card)
    let rewardedCount = 0;
    const rewarded = new AdsosRewardedAd(client, { onRewardEarned: () => { rewardedCount++; } });
    await rewarded.load('s_rew', 'z_rew', 'US');
    await rewarded.show();
    const rewBefore = rewarded.renderHtml();
    assert.match(rewBefore, /data-adsos-reward-capsule="1"/);
    assert.match(rewBefore, /Reward in 4s/);
    assert.match(rewBefore, /<svg width="44" height="44"/);
    assert.ok(!rewBefore.includes('data-adsos-rewarded-endcard="1"'));

    await rewarded.tickCountdown(4000);
    assert.equal(rewardedCount, 1);
    const rewAfter = rewarded.renderHtml();
    assert.match(rewAfter, /Reward Unlocked ✓/);
    assert.match(rewAfter, /data-adsos-rewarded-endcard="1"/);
    assert.match(rewAfter, /dragon-icon\.png/);
    assert.match(rewAfter, /Play Free/);
  } finally {
    srv.close();
  }
});


test('Cocos Creator Wave 2 Lane J: zoneControls, rewardPolicy (+500 Gems), promoCode, appNativeRequireViewport1px, and hideAfterClickSec', async () => {
  const { clearHiddenCreatives, isCreativeHidden } = await import('../src/AdsosClient.ts');
  const { AdsosInterstitialAd } = await import('../src/AdsosInterstitialAd.ts');
  clearHiddenCreatives();

  const srv = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      const body = raw ? JSON.parse(raw) : {};
      if (req.url === '/v1/ad/request') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          ok: true,
          decision: {
            requestId: body.requestId,
            campaignId: 'cmp_cc_j',
            title: 'Gem Rush Arena',
            sponsor: 'GemStudio',
            cta: 'Claim Pack',
            durationSec: 3,
            videoUrl: 'https://cdn.example/gem.mp4',
            landingUrl: 'https://adv.example/gems',
            rewardPolicy: { rewardItem: 'Gems', rewardAmount: 500 },
            promoCode: 'CC500',
            hideAfterClickSec: 60,
            zoneControls: {
              themeMode: 'custom',
              accentColor: '#059669',
              borderRadiusPx: 20,
              closeDelaySec: 2,
              videoStartMuted: true,
              appNativeRequireViewport1px: true,
            },
            trackers: {
              impression: `https://ads.example/v1/imp?rid=${body.requestId}&exp=1999999999&sig=i`,
              viewability: `https://ads.example/v1/view?rid=${body.requestId}&exp=1999999999&sig=v`,
              click: `https://ads.example/v1/click?rid=${body.requestId}&exp=1999999999&sig=c`,
            },
          },
        }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{"ok":true}');
    });
  });

  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  try {
    const port = (srv.address() as { port: number }).port;
    const client = new AdsosClient({ endpoint: `http://127.0.0.1:${port}` });

    // 1. Rewarded honors rewardPolicy (+500 Gems), promoCode, zoneControls accentColor/radius/muted
    const rew = new AdsosRewardedAd(client);
    const rewDec = await rew.load('s1', 'z_rew');
    assert.ok(rewDec);
    await rew.show();
    const watchingHtml = rew.renderHtml();
    assert.match(watchingHtml, /Watch 3s for \+500 Gems/);
    assert.match(watchingHtml, /#059669/);
    assert.match(watchingHtml, /20px/);
    assert.match(watchingHtml, /autoplay playsinline muted/);
    assert.ok(!/\bcontrols\b/.test(watchingHtml), 'rewarded video must omit native scrub controls');
    assert.match(watchingHtml, /data-adsos-rewarded-mute="1"/);
    await rew.tickCountdown(3000);
    const endHtml = rew.renderHtml();
    assert.match(endHtml, /\+500 Gems Unlocked ✓/);
    assert.match(endHtml, /data-adsos-promo-code="CC500"/);

    // 2. Interstitial honors closeDelaySec=2 and hideAfterClickSec
    const inter = new AdsosInterstitialAd(client, { countdownSec: 5 });
    const intDec = await inter.load('s1', 'z_int');
    assert.ok(intDec);
    assert.equal(inter.getRemainingSec(), 2, 'zoneControls.closeDelaySec=2 must override default countdown');
    await inter.show();
    assert.match(inter.renderHtml(), /data-adsos-promo-code="CC500"/);
    await inter.handleClick();
    assert.equal(inter.isClosed(), true, 'hideAfterClickSec must close/hide clicked interstitial');
    assert.equal(isCreativeHidden(intDec), true);

    // 3. Banner honors appNativeRequireViewport1px and skips hidden creative
    const hiddenBanner = new AdsosBannerView(client);
    const skipped = await hiddenBanner.load({ siteId: 's1', zoneId: 'z_b', consent: { region: 'NONE' } });
    assert.equal(skipped, null, 'already clicked creative inside hideAfterClickSec window must be hidden');

    clearHiddenCreatives();
    const freshBanner = new AdsosBannerView(client);
    const freshDec = await freshBanner.load({ siteId: 's1', zoneId: 'z_b', consent: { region: 'NONE' } });
    assert.ok(freshDec);
    assert.equal(await freshBanner.confirmRendered(), 0, 'zoneControls.appNativeRequireViewport1px must gate impression until >=1px visible');
    assert.equal(await freshBanner.confirmRendered(1000), 200);
    // Compact 320x50 banner omits promo pill (zero overlap on compact banner) and uses compact 20x20 ⓘ chip;
    // taller >90px banners render promoCode badge cleanly.
    const compact50Html = freshBanner.renderHtml({ width: 320, height: 50 });
    assert.ok(!compact50Html.includes('data-adsos-promo-code='), 'compact <=90px banner must omit promo overlay');
    assert.match(compact50Html, /data-adsos-compact="1"/);
    assert.match(freshBanner.renderHtml({ width: 300, height: 250 }), /data-adsos-promo-code="CC500"/);
  } finally {
    clearHiddenCreatives();
    srv.close();
  }
});

test('Cocos Creator Wave 40 P1-E: rewarded state machine (watching->verifying->granted|rejected, background pause, media error, server reject)', async () => {
  let serverRewardClaimed = false;
  let serverStatus = 200;
  const srv = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      const body = raw ? JSON.parse(raw) : {};
      if (req.url === '/v1/ad/request') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          ok: true,
          decision: {
            requestId: body.requestId,
            title: 'Quest Reward',
            durationSec: 2,
            videoUrl: 'https://cdn.example/quest.mp4',
            rewardPolicy: { rewardItem: 'Coins', rewardAmount: 50, verifyMode: 'server_strict' },
            trackers: {
              impression: `https://ads.example/v1/imp?rid=${body.requestId}&exp=1999999999&sig=i`,
              viewability: `https://ads.example/v1/view?rid=${body.requestId}&exp=1999999999&sig=v`,
              click: `https://ads.example/v1/click?rid=${body.requestId}&exp=1999999999&sig=c`,
            },
          },
        }));
        return;
      }
      res.writeHead(serverStatus, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        ok: serverStatus < 400,
        results: [{
          ok: serverStatus < 400,
          reward_claimed: serverRewardClaimed,
          reward_status: serverRewardClaimed ? 'claimed' : 'rejected',
        }],
      }));
    });
  });

  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  try {
    const port = (srv.address() as { port: number }).port;
    const client = new AdsosClient({ endpoint: `http://127.0.0.1:${port}` });

    // 1. Background pause freezes countdown, and server reward_claimed=false rejects without setting rewardGranted=true!
    let earned = 0;
    const rejectedReasons: string[] = [];
    const rew1 = new AdsosRewardedAd(client, {
      onRewardEarned: () => { earned++; },
      onRewardRejected: (_d, reason) => { rejectedReasons.push(reason); },
    });
    await rew1.load('s1', 'z1');
    await rew1.show();
    assert.equal(rew1.getRewardState(), 'watching');
    rew1.setForeground(false);
    await rew1.tickCountdown(5000);
    assert.equal(rew1.getRemainingSec(), 2, 'countdown must pause while backgrounded');
    rew1.setForeground(true);
    await rew1.tickCountdown(2000);
    assert.equal(rew1.isRewardGranted(), false, 'rewardGranted MUST remain false when server returns reward_claimed=false');
    assert.equal(rew1.getRewardState(), 'rejected');
    assert.equal(earned, 0);
    assert.equal(rejectedReasons[0], 'rejected');

    // 2. Media error / poster_only immediately rejects and blocks grant
    const rew2 = new AdsosRewardedAd(client, {
      onRewardEarned: () => { earned++; },
      onRewardRejected: (_d, reason) => { rejectedReasons.push(reason); },
    });
    await rew2.load('s1', 'z1');
    await rew2.show();
    rew2.onMediaError(true);
    assert.equal(rew2.getRewardState(), 'rejected');
    await rew2.tickCountdown(5000);
    assert.equal(rew2.isRewardGranted(), false);
    assert.equal(earned, 0);
    assert.equal(rejectedReasons[1], 'poster_only');

    // 3. Server reward_claimed=true transitions watching -> verifying -> granted cleanly
    serverRewardClaimed = true;
    const rew3 = new AdsosRewardedAd(client, {
      onRewardEarned: () => { earned++; },
    });
    await rew3.load('s1', 'z1');
    await rew3.show();
    await rew3.tickCountdown(2000);
    assert.equal(rew3.getRewardState(), 'granted');
    assert.equal(rew3.isRewardGranted(), true);
    assert.equal(earned, 1);

    // 4. Wave 41: Concurrent double-complete() coalesces to 1 HTTP verify call & 1 onRewardEarned
    let concurrentVerifyCalls = 0;
    let concurrentEarned = 0;
    const slowClient = new AdsosClient({
      endpoint: `http://127.0.0.1:${port}`,
      fetchImpl: (async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith('/v1/events/batch')) {
          const parsed = init?.body ? JSON.parse(String(init.body)) : {};
          const evType = parsed.events?.[0]?.event_type || '';
          if (evType === 'vast_complete' || evType === 'reward_complete') {
            concurrentVerifyCalls++;
            await new Promise((r) => setTimeout(r, 30));
            return new Response(JSON.stringify({ ok: true, results: [{ ok: true, reward_claimed: true, reward_status: 'claimed' }] }), {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            });
          }
        }
        return fetch(input, init);
      }) as typeof fetch,
    });
    const rew4 = new AdsosRewardedAd(slowClient, {
      onRewardEarned: () => { concurrentEarned++; },
    });
    await rew4.load('s1', 'z1');
    await rew4.show();
    rew4.onVideoEnded();
    const [sA, sB] = await Promise.all([rew4.complete(), rew4.complete()]);
    assert.equal(concurrentVerifyCalls, 1, 'concurrent complete() MUST send at most 1 HTTP verification call');
    assert.equal(concurrentEarned, 1, 'concurrent complete() MUST fire onRewardEarned at most once');
    assert.equal(sA, 200);
    assert.equal(sB, 200);

    // 5. Wave 41: Post-close guard suppresses reward grant if closed while verify is in flight
    let postCloseEarned = 0;
    const rew5 = new AdsosRewardedAd(slowClient, {
      onRewardEarned: () => { postCloseEarned++; },
    });
    await rew5.load('s1', 'z1');
    await rew5.show();
    const pendingVerify = rew5.onVideoEnded();
    rew5.close();
    await pendingVerify;
    assert.equal(postCloseEarned, 0, 'closing ad while verify is in flight MUST NOT grant reward');
    assert.equal(rew5.isRewardGranted(), false);
  } finally {
    srv.close();
  }
});

test('Cocos Creator & Cocos Adapter Wave 15: platform integrity & app_crypto config hooks with zero forbidden tokens', async () => {
  const { buildCanonicalAppCryptoManifest } = await import('../src/AdsosClient.ts');
  const { AdsosCocosAdapter } = await import('../../cocos/src/AdsosCocosAdapter.ts');

  const seenBodies: Array<Record<string, unknown>> = [];
  const seenContentTypes: string[] = [];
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
    manifest_sig_alg: 'ed25519',
    manifest_sig_kid: 'mk_root_vec1',
    manifest_sig: '833112bc0141887072a3edd4b9efb247793636583990d6e70801bb819f4cab6d7a55a16004a5917479e6b2a52a4af60faea0e85f4d8e04a1b32f17ce11d31c0e',
    mode: 'optional',
  };
  assert.match(buildCanonicalAppCryptoManifest(appCryptoSample), /^adsos-enc-manifest-v1\n1\nak_2026_12_vec1\noptional\n/);

  const mockFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const hdrs = (init?.headers || {}) as Record<string, string>;
    seenContentTypes.push(String(hdrs['Content-Type'] || ''));
    if (url.endsWith('/v1/sdk/config')) {
      return new Response(JSON.stringify({ ok: true, app_crypto: appCryptoSample }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    const parsed = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
    seenBodies.push(parsed);
    const dec = {
      requestId: 'req_cc_w15',
      campaignId: 'cmp_cc_w15',
      trackers: {
        impression: 'https://ads.example/v1/imp?rid=req_cc_w15&exp=9&sig=i',
        viewability: 'https://ads.example/v1/view?rid=req_cc_w15&exp=9&sig=v',
        click: 'https://ads.example/v1/click?rid=req_cc_w15&exp=9&sig=c',
      },
    };
    if (String(hdrs['Content-Type'] || '').includes('application/vnd.adsos.enc.v1+json')) {
      return new Response(JSON.stringify({ v: 1, kid: 'ak_2026_12_vec1', nonce: 'n1', ct: JSON.stringify({ ok: true, decision: dec }) }), {
        status: 200,
        headers: { 'Content-Type': 'application/vnd.adsos.enc.v1+json' },
      });
    }
    return new Response(JSON.stringify({ ok: true, decision: dec }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  let sealedPayloadJson = '';
  const adapter = new AdsosCocosAdapter('https://ads.example', 'br_game', {
    appId: 'com.demo.cocos',
    fetchImpl: mockFetch,
    integrityProvider: () => ({
      is_emulator: false,
      is_rooted: false,
      hook_detected: false,
      sensor_count: 8,
      app_bundle_id: 'com.demo.cocos',
      platform: 'android',
    }),
    cryptoEnvelopeHook: {
      verifyManifest: () => true,
      sealRequest: async ({ plaintext, config }) => {
        sealedPayloadJson = plaintext;
        return {
          envelopeJson: JSON.stringify({ v: 1, kid: config.active_kid, ct: 'wrapped_ct' }),
          session: { ok: true },
        };
      },
      openResponse: async ({ envelopeJson }) => JSON.parse(envelopeJson).ct,
    },
  });

  await adapter.fetchConfig();
  assert.equal(adapter.getAppCryptoConfig()?.active_kid, 'ak_2026_12_vec1');

  const res = await adapter.requestRewardedAd({ siteId: 's1', zoneId: 'z1' });
  assert.equal(res.status, 200);
  assert.equal(res.body.decision.campaignId, 'cmp_cc_w15');
  assert.ok(seenContentTypes.includes('application/vnd.adsos.enc.v1+json'));
  const inner = JSON.parse(sealedPayloadJson) as Record<string, unknown>;
  assert.equal((inner.mobile_signals as Record<string, unknown>).sensor_count, 8);
  assert.equal(inner.app_id, 'com.demo.cocos');
});
