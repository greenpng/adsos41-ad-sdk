#!/usr/bin/env node
/* AdsOS 4.0 Wave 10 All-10-Host-SDK Smoke Harness — MIT License
 * Simulates all 10 host SDKs across EU (DE), CN (PIPL cross-border), US-CA (GPC/CCPA), and COPPA.
 * Exercises full lifecycle per SDK: /v1/ad/request -> /v1/events/batch -> /v1/vast -> /v1/reservations/release.
 * Usage:
 *   node run_sdk_smoke.mjs --endpoint http://127.0.0.1:8080 --site s1 --zone z1 [--brand br_default]
 *   node run_sdk_smoke.mjs --offline
 */
import assert from 'node:assert/strict';
import http from 'node:http';

function parseArgs(argv) {
  const out = { endpoint: '', siteId: 'site_smoke', zoneId: 'zone_smoke', brandId: '', offline: false };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--endpoint' && argv[i + 1]) out.endpoint = argv[++i];
    else if (a === '--site' && argv[i + 1]) out.siteId = argv[++i];
    else if (a === '--zone' && argv[i + 1]) out.zoneId = argv[++i];
    else if (a === '--brand' && argv[i + 1]) out.brandId = argv[++i];
    else if (a === '--offline') out.offline = true;
  }
  if (!out.endpoint) out.offline = true;
  return out;
}

const TEN_SDKS = [
  { id: 'android', os: 'android', attestKind: 'play_integrity' },
  { id: 'ios', os: 'ios', attestKind: 'app_attest' },
  { id: 'unity', os: 'unity', attestKind: 'play_integrity' },
  { id: 'cocos-creator', os: 'cocos-creator', attestKind: 'play_integrity' },
  { id: 'flutter', os: 'flutter', attestKind: 'play_integrity' },
  { id: 'react-native', os: 'react-native', attestKind: 'app_attest' },
  { id: 'uni-app', os: 'uni-app', attestKind: 'wechat_session' },
  { id: 'miniprogram-wechat', os: 'wechat_miniprogram', attestKind: 'wechat_session' },
  { id: 'miniprogram-alipay', os: 'alipay_miniprogram', attestKind: 'alipay_auth' },
  { id: 'miniprogram-douyin', os: 'douyin_miniprogram', attestKind: 'douyin_session' }
];

const SCENARIOS = [
  {
    name: 'EU_GDPR_DSA_AI',
    country: 'DE',
    consent: { region: 'NONE', tcf: 'CPXxRfAPXxRfAAfKABEN', visitorAge: 25 },
    expectMode: 'contextual_only',
    expectPack: 'EU_GDPR_DSA_AI'
  },
  {
    name: 'CN_PIPL_AD_ICP',
    country: 'CN',
    consent: { region: 'PIPL', piplConsent: true, piplCrossBorderConsent: false },
    expectMode: 'contextual_only',
    expectPack: 'CN_PIPL_AD_ICP',
    expectCrossBorder: true
  },
  {
    name: 'US_COPPA_CCPA_GPC',
    country: 'US',
    consent: { region: 'CCPA', ccpa: '1YNN', gpc: true },
    expectMode: 'contextual_only',
    expectPack: 'US_COPPA_CCPA',
    expectDoNotSell: true
  },
  {
    name: 'US_COPPA_BLOCKED',
    country: 'US',
    consent: { region: 'NONE', coppaChildDirected: true, visitorAge: 10 },
    expectMode: 'contextual_only',
    expectPack: 'US_COPPA_CCPA',
    expectNoFillReason: 'NOT_ELIGIBLE'
  }
];

const PUBLIC_NO_FILL_ALLOWLIST = new Set([
  'NO_AD',
  'NOT_ELIGIBLE',
  'SLOT_CONFIG',
  'CONSENT_REQUIRED',
  'SERVICE_BUSY'
]);

function parseProof(trackerUrl) {
  const u = new URL(trackerUrl, 'https://adsos.invalid');
  return {
    rid: u.searchParams.get('rid') || '',
    exp: u.searchParams.get('exp') || '',
    sig: u.searchParams.get('sig') || ''
  };
}

function startOfflineMockServer() {
  const srv = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      const pathOnly = (req.url || '').split('?')[0];
      const body = raw ? JSON.parse(raw) : {};
      if (pathOnly === '/v1/ad/request') {
        if (body.zoneId === 'zone_passback') {
          res.writeHead(200, { 'Content-Type': 'application/json', 'X-AdsOS-No-Fill-Reason': 'NO_AD' });
          res.end(JSON.stringify({
            ok: true,
            fill: false,
            passback: true,
            reason: 'NO_AD',
            passback_html: '<div class="pb">Passback</div>',
            decision: { fill: false, passback: true, passbackHtml: '<div class="pb">Passback</div>', width: 300, height: 250, reason: 'NO_AD' }
          }));
          return;
        }
        const ctry = (body.geo && body.geo.country) || body.country || 'US';
        const consent = body.consent || {};
        if (consent.coppaChildDirected === true && Number(consent.visitorAge) > 0 && Number(consent.visitorAge) < 13) {
          res.writeHead(204, { 'X-AdsOS-No-Fill-Reason': 'NOT_ELIGIBLE' });
          res.end();
          return;
        }
        const matched = [];
        let privacyMode = 'personalized';
        let crossBorderReq = false;
        let doNotSell = false;
        let whyThisAd = false;
        if (ctry === 'DE') {
          matched.push('EU_GDPR_DSA_AI');
          whyThisAd = true;
          privacyMode = 'contextual_only';
        }
        if (ctry === 'CN') {
          matched.push('CN_PIPL_AD_ICP');
          whyThisAd = true;
          if (!consent.piplCrossBorderConsent) {
            privacyMode = 'contextual_only';
            crossBorderReq = true;
          }
        }
        if (ctry === 'US') {
          matched.push('US_COPPA_CCPA');
          doNotSell = true;
          if (consent.gpc || consent.coppaChildDirected || (consent.visitorAge > 0 && consent.visitorAge < 13)) {
            privacyMode = 'contextual_only';
          }
        }
        matched.push('GLOBAL_SANCTIONS_AML_TAX');
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          ok: true,
          requestId: body.requestId,
          decision: {
            requestId: body.requestId,
            title: 'Commercial Partner Offer',
            body: 'Discover high-craft tools designed for modern teams.',
            cta: 'Learn more',
            sponsor: 'Aurora Studio',
            clickId: `clk_${body.requestId}`,
            resolvedLandingUrl: `https://advertiser.adsos.local/offer?cid=clk_${body.requestId}`,
            resolvedDeepLinkUrl: `adsosapp://promo?cid=clk_${body.requestId}`,
            clickRedirectUrl: `http://127.0.0.1/v1/click?rid=${body.requestId}&exp=1999999999&sig=c&redirect=1`,
            clickNavigationMode: 'direct_async',
            viewAnchorToken: `vas_seed_${body.requestId}`,
            style: {
              schema_version: 'adsos.ad-style/v1',
              style_id: `smoke_style_${ctry.toLowerCase()}`,
              version: '1.0.0',
              level: 'L2',
              tokens: {
                bg_color: '#FFFFFF',
                text_color: '#0F172A',
                muted_text_color: '#475569',
                border_color: '#E2E8F0',
                cta_bg: '#2563EB',
                cta_text: '#FFFFFF',
                accent_color: '#2563EB',
                badge_bg: '#B30F172A',
                badge_text: '#F8FAFC',
                border_radius: '12px',
                padding: '12px',
                countdown_seconds: '5'
              },
              layout: {
                direction: 'column',
                gap: '8px',
                align: 'stretch',
                blocks: ['media', 'title', 'body', 'cta'],
                required_blocks: ['title', 'cta']
              }
            },
            zoneControls: {
              themeMode: 'auto_host',
              accentColor: '#2563EB',
              borderRadiusPx: 12,
              closeable: ctry === 'DE' || ctry === 'CN',
              closeDelaySec: 0,
              videoStartMuted: true,
              responsiveScale: true,
              appNativeRequireViewport1px: false
            },
            rewardPolicy: {
              rewardItem: 'Gems',
              rewardAmount: 500,
              verifyMode: 's2s'
            },
            promoCode: 'SAVE20',
            products: [
              { skuId: 'sku_smoke_1', title: 'Pro Starter Kit', price: '$49', discountText: '-20%', landingUrl: 'https://advertiser.adsos.local/sku/1' }
            ],
            hideAfterClickSec: 30,
            compliance: {
              matched_packs: matched,
              matched_pack_versions: matched.map(() => '2'),
              party_countries: [ctry],
              privacy_mode: privacyMode,
              ad_label_required: true,
              ad_label_text: ctry === 'CN' ? '广告' : (ctry === 'DE' ? 'Anzeige' : 'Sponsored'),
              one_click_close_required: ctry === 'DE' || ctry === 'CN',
              why_this_ad_required: whyThisAd,
              why_this_ad_url: whyThisAd ? `https://dsa.adsos.local/v1/public/dsa/ad-library?campaign_id=cmp_smoke` : '',
              ai_generated: false,
              do_not_sell_link: doNotSell,
              cross_border_consent_required: crossBorderReq
            },
            trackers: {
              impression: `http://127.0.0.1/v1/imp?rid=${body.requestId}&exp=1999999999&sig=i`,
              viewability: `http://127.0.0.1/v1/view?rid=${body.requestId}&exp=1999999999&sig=v`,
              click: `http://127.0.0.1/v1/click?rid=${body.requestId}&exp=1999999999&sig=c`
            }
          }
        }));
        return;
      }
      if (pathOnly === '/v1/events/batch') {
        if (!Array.isArray(body.events) || body.events.length === 0 || !body.events[0].request_id || !body.events[0].sig) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end('{"ok":false,"error":"invalid_events"}');
          return;
        }
        const results = body.events.map((ev) => ({
          ok: true,
          event_type: ev.event_type,
          request_id: ev.request_id,
          view_anchor_sig: ev.view_anchor_sig || `vas_${ev.request_id}`,
          first_viewable_at: ev.first_viewable_at || new Date().toISOString()
        }));
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, results }));
        return;
      }
      if (pathOnly === '/v1/attestation/challenge') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, nonce_id: `att_smoke_${Date.now()}` }));
        return;
      }
      if (pathOnly === '/v1/attestation/verify') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, verified: true, platform: body.platform || 'play_integrity' }));
        return;
      }
      if (pathOnly === '/v1/vast') {
        res.writeHead(200, { 'Content-Type': 'application/xml; charset=utf-8' });
        res.end('<VAST version="4.2"><Ad id="smoke"><InLine><AdTitle>AdsOS Smoke</AdTitle></InLine></Ad></VAST>');
        return;
      }
      if (pathOnly === '/v1/reservations/release') {
        if (!body.request_id || !body.exp || !body.sig) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end('{"ok":false,"error":"invalid_release"}');
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end('{"ok":true}');
        return;
      }
      if (pathOnly === '/v1/public/ad-feedback') {
        if (!body.reason_code) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end('{"ok":false,"error":"invalid_feedback"}');
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, feedback_id: 'fb_smoke', action: body.action || 'report', hidden: true }));
        return;
      }
      if (pathOnly === '/v1/public/cmp/receipt') {
        if (!body.consent_mode) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end('{"ok":false,"error":"invalid_receipt"}');
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, receipt_id: 'cmp_smoke', consent_mode: body.consent_mode }));
        return;
      }
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end('{"ok":false,"error":"not_found"}');
    });
  });
  return new Promise((resolve) => {
    srv.listen(0, '127.0.0.1', () => resolve(srv));
  });
}

async function run() {
  const args = parseArgs(process.argv);
  let srv = null;
  let base = args.endpoint.replace(/\/$/, '');
  if (args.offline) {
    srv = await startOfflineMockServer();
    base = `http://127.0.0.1:${srv.address().port}`;
  }
  try {
    let passed = 0;
    let lifecycleStepsPassed = 0;
    for (const sdk of TEN_SDKS) {
      for (const sc of SCENARIOS) {
        const rid = `smoke_${sdk.id.replace(/[^a-z0-9]/gi, '_')}_${sc.name.toLowerCase()}`;
        const payload = {
          requestId: rid,
          brand_id: args.brandId,
          siteId: args.siteId,
          zoneId: args.zoneId,
          country: sc.country,
          userKey: 'smoke_pii_user',
          device: {
            type: 'mobile',
            os: sdk.os,
            language: sc.country === 'CN' ? 'zh-CN' : (sc.country === 'DE' ? 'de' : 'en'),
            attestation: { kind: sdk.attestKind, token: `tok_${sdk.id}_${sc.name}` }
          },
          geo: { country: sc.country },
          consent: sc.consent
        };
        const headers = { 'Content-Type': 'application/json' };
        if (args.brandId) {
          payload.brand_id = args.brandId;
          headers['X-AdsOS-Brand-ID'] = args.brandId;
        }
        const resp = await fetch(`${base}/v1/ad/request`, {
          method: 'POST',
          headers,
          body: JSON.stringify(payload)
        });
        assert.ok(resp.status === 200 || resp.status === 204, `${sdk.id}/${sc.name} HTTP ${resp.status}`);

        if (resp.status === 204) {
          const noFillReason = resp.headers.get('X-AdsOS-No-Fill-Reason') || '';
          assert.ok(noFillReason.length > 0, `${sdk.id}/${sc.name} 204 missing X-AdsOS-No-Fill-Reason header`);
          assert.ok(PUBLIC_NO_FILL_ALLOWLIST.has(noFillReason), `${sdk.id}/${sc.name} non-coarse X-AdsOS-No-Fill-Reason=${noFillReason}`);
          if (sc.expectNoFillReason) {
            assert.equal(noFillReason, sc.expectNoFillReason, `${sdk.id}/${sc.name} unexpected X-AdsOS-No-Fill-Reason=${noFillReason}`);
          }
          const vastQ = `site=${encodeURIComponent(args.siteId)}&zone=${encodeURIComponent(args.zoneId)}&placement=in_stream` + (args.brandId ? `&brand_id=${encodeURIComponent(args.brandId)}` : '');
          const vastResp = await fetch(`${base}/v1/vast?${vastQ}`, {
            headers: args.brandId ? { 'X-AdsOS-Brand-ID': args.brandId } : {}
          });
          assert.ok(vastResp.status === 200 || vastResp.status === 204, `${sdk.id}/${sc.name} /v1/vast HTTP ${vastResp.status}`);
          lifecycleStepsPassed += 2;
        } else {
          const parsed = await resp.json();
          const comp = parsed.decision && parsed.decision.compliance;
          assert.ok(comp, `${sdk.id}/${sc.name} missing decision.compliance`);
          assert.ok(Array.isArray(comp.matched_packs) && comp.matched_packs.includes(sc.expectPack), `${sdk.id}/${sc.name} missing pack ${sc.expectPack}: ${JSON.stringify(comp)}`);
          assert.ok(comp.matched_packs.includes('GLOBAL_SANCTIONS_AML_TAX'), `${sdk.id}/${sc.name} missing GLOBAL_SANCTIONS_AML_TAX: ${JSON.stringify(comp)}`);
          if (sc.expectMode) {
            assert.equal(comp.privacy_mode, sc.expectMode, `${sdk.id}/${sc.name} privacy_mode`);
          }
          if (sc.expectCrossBorder) {
            assert.equal(comp.cross_border_consent_required, true, `${sdk.id}/${sc.name} cross_border_consent_required`);
          }
          if (sc.expectDoNotSell) {
            assert.equal(comp.do_not_sell_link, true, `${sdk.id}/${sc.name} do_not_sell_link`);
          }
          if (args.offline || (parsed.decision && parsed.decision.style)) {
            const st = parsed.decision && parsed.decision.style;
            assert.ok(st, `${sdk.id}/${sc.name} missing decision.style`);
            assert.equal(st.schema_version, 'adsos.ad-style/v1', `${sdk.id}/${sc.name} style.schema_version`);
          }
          if (args.offline) {
            assert.ok(parsed.decision && parsed.decision.zoneControls, `${sdk.id}/${sc.name} missing decision.zoneControls`);
            assert.equal(parsed.decision.zoneControls.themeMode, 'auto_host', `${sdk.id}/${sc.name} zoneControls.themeMode`);
            assert.ok(parsed.decision.rewardPolicy && parsed.decision.rewardPolicy.rewardAmount === 500, `${sdk.id}/${sc.name} missing decision.rewardPolicy`);
            assert.equal(parsed.decision.promoCode, 'SAVE20', `${sdk.id}/${sc.name} promoCode`);
            assert.ok(Array.isArray(parsed.decision.products) && parsed.decision.products.length === 1, `${sdk.id}/${sc.name} products`);
            assert.equal(parsed.decision.hideAfterClickSec, 30, `${sdk.id}/${sc.name} hideAfterClickSec`);
          }

          const trk = parsed.decision.trackers || {};
          const impProof = parseProof(trk.impression || '');
          const viewProof = parseProof(trk.viewability || '');
          const clickProof = parseProof(trk.click || '');
          assert.ok(impProof.rid && impProof.exp && impProof.sig, `${sdk.id}/${sc.name} missing signed impression proof`);

          // Step 2: /v1/events/batch (impression + two-phase viewability with view_anchor_sig + click with deterministic click_id)
          const viewAnchorSeed = parsed.decision.viewAnchorToken || '';
          const detClickId = parsed.decision.clickId || '';
          const anchorResp = await fetch(`${base}/v1/events/batch`, {
            method: 'POST',
            headers,
            body: JSON.stringify({
              events: [
                { request_id: impProof.rid, event_type: 'impression', exp: impProof.exp, sig: impProof.sig, rendered: true },
                { request_id: viewProof.rid || impProof.rid, event_type: 'viewability', exp: viewProof.exp || impProof.exp, sig: viewProof.sig || impProof.sig, visible_ratio_bps: 7500, continuous_visible_ms: 0, page_visible: true, occluded: false, ...(viewAnchorSeed ? { view_anchor_sig: viewAnchorSeed } : {}) }
              ]
            })
          });
          assert.ok(anchorResp.status === 200 || anchorResp.status === 202, `${sdk.id}/${sc.name} phase-1 /v1/events/batch HTTP ${anchorResp.status}`);
          const anchorJson = await anchorResp.json().catch(() => ({}));
          const anchorResult = Array.isArray(anchorJson.results) ? anchorJson.results[1] || anchorJson.results[0] : null;
          const anchorSig = (anchorResult && anchorResult.view_anchor_sig) || viewAnchorSeed;
          const firstViewableAt = (anchorResult && anchorResult.first_viewable_at) || '';

          const batchResp = await fetch(`${base}/v1/events/batch`, {
            method: 'POST',
            headers,
            body: JSON.stringify({
              events: [
                { request_id: viewProof.rid || impProof.rid, event_type: 'viewability', exp: viewProof.exp || impProof.exp, sig: viewProof.sig || impProof.sig, visible_ratio_bps: 7500, continuous_visible_ms: 1100, page_visible: true, occluded: false, ...(anchorSig ? { view_anchor_sig: anchorSig } : {}), ...(firstViewableAt ? { first_viewable_at: firstViewableAt } : {}) },
                { request_id: clickProof.rid || impProof.rid, ...(detClickId ? { event_id: detClickId } : {}), event_type: 'click', exp: clickProof.exp || impProof.exp, sig: clickProof.sig || impProof.sig, time_to_click_ms: 400, visible_ratio_bps: 7500, page_visible: true }
              ]
            })
          });
          assert.ok(batchResp.status === 200 || batchResp.status === 202, `${sdk.id}/${sc.name} /v1/events/batch HTTP ${batchResp.status}`);

          // Step 2b: /v1/attestation/challenge + /v1/attestation/verify
          if (args.offline) {
            const chResp = await fetch(`${base}/v1/attestation/challenge`, {
              method: 'POST',
              headers,
              body: JSON.stringify({ platform: sdk.attestKind, publisher_id: 'pub_smoke', app_id: `app_${sdk.id}` })
            });
            assert.equal(chResp.status, 200, `${sdk.id}/${sc.name} /v1/attestation/challenge HTTP ${chResp.status}`);
            const chData = await chResp.json();
            const verResp = await fetch(`${base}/v1/attestation/verify`, {
              method: 'POST',
              headers,
              body: JSON.stringify({ platform: sdk.attestKind, publisher_id: 'pub_smoke', app_id: `app_${sdk.id}`, nonce_id: chData.nonce_id || '', token: `tok_${sdk.id}_${sc.name}` })
            });
            assert.equal(verResp.status, 200, `${sdk.id}/${sc.name} /v1/attestation/verify HTTP ${verResp.status}`);
          }

          // Step 3: /v1/vast
          const vastQ = `site=${encodeURIComponent(args.siteId)}&zone=${encodeURIComponent(args.zoneId)}&placement=in_stream` + (args.brandId ? `&brand_id=${encodeURIComponent(args.brandId)}` : '');
          const vastResp = await fetch(`${base}/v1/vast?${vastQ}`, {
            headers: args.brandId ? { 'X-AdsOS-Brand-ID': args.brandId } : {}
          });
          assert.ok(vastResp.status === 200 || vastResp.status === 204, `${sdk.id}/${sc.name} /v1/vast HTTP ${vastResp.status}`);

          // Step 4: /v1/reservations/release
          const relResp = await fetch(`${base}/v1/reservations/release`, {
            method: 'POST',
            headers,
            body: JSON.stringify({ request_id: impProof.rid, exp: impProof.exp, sig: impProof.sig, reason: 'smoke_release' })
          });
          assert.ok(relResp.status === 200 || relResp.status === 204, `${sdk.id}/${sc.name} /v1/reservations/release HTTP ${relResp.status}`);

          // Step 5: /v1/public/ad-feedback & /v1/public/cmp/receipt
          const fbResp = await fetch(`${base}/v1/public/ad-feedback`, {
            method: 'POST',
            headers,
            body: JSON.stringify({ request_id: impProof.rid, site_id: args.siteId, zone_id: args.zoneId, reason_code: 'misleading', action: 'report' })
          });
          assert.equal(fbResp.status, 200, `${sdk.id}/${sc.name} /v1/public/ad-feedback HTTP ${fbResp.status}`);
          const cmpResp = await fetch(`${base}/v1/public/cmp/receipt`, {
            method: 'POST',
            headers,
            body: JSON.stringify({
              site_id: args.siteId,
              zone_id: args.zoneId,
              consent_mode: sc.country === 'DE' ? 'contextual_only' : 'personalized',
              region: sc.country
            })
          });
          assert.equal(cmpResp.status, 200, `${sdk.id}/${sc.name} /v1/public/cmp/receipt HTTP ${cmpResp.status}`);
          lifecycleStepsPassed += 6;
        }
        passed++;
      }
    }
    if (args.offline) {
      const pbResp = await fetch(`${base}/v1/ad/request`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ requestId: 'smoke_pb', siteId: args.siteId, zoneId: 'zone_passback', consent: { region: 'NONE' } })
      });
      assert.equal(pbResp.status, 200);
      const pbJson = await pbResp.json();
      assert.equal(pbJson.passback, true);
      assert.ok(pbJson.passback_html);
    }
    console.log(JSON.stringify({ ok: true, mode: args.offline ? 'offline' : 'live', endpoint: base, sdks: TEN_SDKS.length, scenarios: SCENARIOS.length, checks_passed: passed, lifecycle_steps_passed: lifecycleStepsPassed }));
  } finally {
    if (srv) srv.close();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
