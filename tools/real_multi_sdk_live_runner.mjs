#!/usr/bin/env node
/**
 * AdsOS 4.1 Real Multi-SDK Live Wire-Contract Runner.
 *
 * Runs REAL SDK code (NOT synthetic curl JSON!) through `sdk_wire_contract_proxy.mjs`
 * against either:
 *   (a) A live `ad-display` endpoint (`--live-display-origin <url>` — ephemeral local stack OR GCP), or
 *   (b) An offline local fixture server (`--offline-fixture`) for push/PR CI verification.
 *
 * Real SDKs executed in-process / real browser:
 *   1. Web SDK in Playwright (`v4/websdk/assets/adsos.js`, `adsos-cmp.js`, `adsosBidAdapter.js`,
 *      `adsos-vast.js`, `adsos-rt.js`, `adsos-verify-wrapper.js`)
 *   2. WeChat Mini-Program SDK (`v4/sdks/wechat/index.js`) with `wx.request` host shim
 *   3. Alipay Mini-Program SDK (`v4/sdks/alipay/index.js`) with `my.request` host shim
 *   4. Douyin Mini-Program SDK (`v4/sdks/douyin/index.js`) with `tt.request` host shim
 *   5. Offerwall SDK (`v4/sdks/offerwall/index.js`)
 *   6. Uni-App SDK (`v4/sdks/uni-app/src/adsos.js`) with `uni.request` host shim
 *   7. React Native SDK (`v4/sdks/react-native/src/index.ts`, loaded directly via Node 22 TS)
 *   8. Cocos Creator & Cocos Adapter (`v4/sdks/cocos-creator/src/AdsosClient.ts`,
 *      `v4/sdks/cocos/src/AdsosCocosAdapter.ts`)
 *
 * Enforces via `sdk_wire_contract_proxy.mjs`:
 *   - unknown_client_fields == 0
 *   - unexpanded_macros == 0
 *   - leaked_internal_reasons == 0
 *   - pipl_consent_violations == 0
 *   - Strict 200 fill on every seeded SDK suite (explicit budget-lease warming; zero [200, 204] excuses!)
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  PUBLIC_NO_FILL_ALLOWLIST,
  startWireContractProxy,
} from './sdk_wire_contract_proxy.mjs';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const sdksRoot = path.join(repoRoot, 'v4', 'sdks');
const assetsRoot = path.join(repoRoot, 'v4', 'websdk', 'assets');
const runNonce = `${process.pid}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;

function parseArgs(argv) {
  const out = {
    liveDisplayOrigin: '',
    liveProbeUrl: '',
    upstreamCa: '',
    siteId: 'site_e2e',
    zoneId: 'zone_e2e',
    vastZoneId: '',
    vastSiteId: '',
    offerwallZoneId: '',
    offerwallSiteId: '',
    rewardedZoneId: '',
    rewardedSiteId: '',
    brandId: '',
    publisherId: '',
    publisherIdExplicit: false,
    browser: 'chromium',
    skipBrowser: false,
    offlineFixture: false,
    reportOut: 'real-multi-sdk-live-report.json',
    proxyReportOut: '',
  };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--live-display-origin' && argv[i + 1]) out.liveDisplayOrigin = argv[++i].replace(/\/+$/, '');
    else if (a === '--live-probe-url' && argv[i + 1]) out.liveProbeUrl = argv[++i].trim();
    else if (a === '--upstream-ca' && argv[i + 1]) out.upstreamCa = argv[++i].trim();
    else if (a === '--site-id' && argv[i + 1]) out.siteId = argv[++i].trim();
    else if (a === '--zone-id' && argv[i + 1]) out.zoneId = argv[++i].trim();
    else if (a === '--vast-zone-id' && argv[i + 1]) out.vastZoneId = argv[++i].trim();
    else if (a === '--vast-site-id' && argv[i + 1]) out.vastSiteId = argv[++i].trim();
    else if (a === '--offerwall-zone-id' && argv[i + 1]) out.offerwallZoneId = argv[++i].trim();
    else if (a === '--offerwall-site-id' && argv[i + 1]) out.offerwallSiteId = argv[++i].trim();
    else if (a === '--rewarded-zone-id' && argv[i + 1]) out.rewardedZoneId = argv[++i].trim();
    else if (a === '--rewarded-site-id' && argv[i + 1]) out.rewardedSiteId = argv[++i].trim();
    else if (a === '--brand-id' && argv[i + 1]) out.brandId = argv[++i].trim();
    else if (a === '--publisher-id' && argv[i + 1]) {
      out.publisherId = argv[++i].trim();
      out.publisherIdExplicit = true;
    } else if (a === '--browser' && argv[i + 1]) out.browser = argv[++i].toLowerCase();
    else if (a === '--skip-browser') out.skipBrowser = true;
    else if (a === '--offline-fixture') out.offlineFixture = true;
    else if (a === '--report-out' && argv[i + 1]) out.reportOut = argv[++i].trim();
    else if (a === '--proxy-report-out' && argv[i + 1]) out.proxyReportOut = argv[++i].trim();
  }
  if (!out.liveDisplayOrigin) out.offlineFixture = true;
  if (out.offlineFixture && !out.publisherIdExplicit) out.publisherId = 'pub_e2e';
  if (!out.vastZoneId) out.vastZoneId = out.zoneId;
  if (!out.offerwallZoneId) out.offerwallZoneId = out.zoneId;
  if (!out.rewardedZoneId) out.rewardedZoneId = out.vastZoneId || out.zoneId;
  if (!out.vastSiteId && out.vastZoneId === out.zoneId) out.vastSiteId = out.siteId;
  if (!out.offerwallSiteId && out.offerwallZoneId === out.zoneId) out.offerwallSiteId = out.siteId;
  if (!out.rewardedSiteId) {
    if (out.rewardedZoneId === out.zoneId) out.rewardedSiteId = out.siteId;
    else if (out.rewardedZoneId === out.vastZoneId) out.rewardedSiteId = out.vastSiteId;
  }
  return out;
}

/**
 * Bounded retry for cold regional budget-lease warming on newly touched live zones
 * (204 -> async lease warm -> 200). Never accepts 204 as a pass.
 */
async function retryOnColdLease(fn, isFilled, offlineFixture, maxAttempts = 4, delayMs = 1200) {
  const attempts = offlineFixture ? 1 : maxAttempts;
  let last;
  for (let i = 0; i < attempts; i++) {
    last = await fn(i);
    if (isFilled(last)) return last;
    if (i < attempts - 1) await new Promise((r) => setTimeout(r, delayMs));
  }
  return last;
}

/**
 * Node http/https fetch-compatible transport for non-browser native SDK shims
 * (does not inject browser-only `Sec-Fetch-Mode: cors`, enforces TLS 1.3 for HTTPS).
 */
function createNativeNodeFetch(extraCaFile) {
  const ca = extraCaFile ? fs.readFileSync(extraCaFile) : undefined;
  return function nativeNodeFetch(targetUrl, init = {}) {
    return new Promise((resolve, reject) => {
      const u = new URL(String(targetUrl));
      const isHttps = u.protocol === 'https:';
      const transport = isHttps ? https : http;
      const method = (init.method || 'GET').toUpperCase();
      const hdrs = { 'User-Agent': 'AdsOS-Native-SDK-Host/4.1' };
      if (init.headers) {
        for (const [k, v] of Object.entries(init.headers)) {
          if (v !== undefined && v !== null) hdrs[k] = String(v);
        }
      }
      let rawBody = '';
      if (init.body !== undefined && init.body !== null && method !== 'GET' && method !== 'HEAD') {
        rawBody = typeof init.body === 'string' ? init.body : JSON.stringify(init.body);
        hdrs['Content-Length'] = String(Buffer.byteLength(rawBody));
      }
      const req = transport.request(
        {
          protocol: u.protocol,
          hostname: u.hostname,
          port: u.port || (isHttps ? 443 : 80),
          path: u.pathname + u.search,
          method,
          headers: hdrs,
          ...(isHttps ? { minVersion: 'TLSv1.3' } : {}),
          ...(isHttps && ca ? { ca } : {}),
        },
        (res) => {
          const chunks = [];
          res.on('data', (c) => chunks.push(c));
          res.on('end', () => {
            const text = Buffer.concat(chunks).toString('utf8');
            const norm = new Map();
            for (const [k, v] of Object.entries(res.headers || {})) {
              norm.set(k.toLowerCase(), Array.isArray(v) ? v.join(', ') : String(v || ''));
            }
            const status = res.statusCode || 0;
            resolve({
              ok: status >= 200 && status < 300,
              status,
              headers: { get: (k) => norm.get(String(k).toLowerCase()) || null },
              text: async () => text,
              json: async () => (text ? JSON.parse(text) : null),
            });
          });
        },
      );
      req.on('error', reject);
      if (rawBody) req.write(rawBody);
      req.end();
    });
  };
}

async function loadPlaywright() {
  const candidates = [];
  if (process.env.PLAYWRIGHT_MODULE) candidates.push(process.env.PLAYWRIGHT_MODULE);
  if (process.env.NODE_PATH) {
    for (const dir of process.env.NODE_PATH.split(path.delimiter).filter(Boolean)) {
      candidates.push(path.join(dir, 'playwright', 'index.js'));
    }
  }
  if (process.env.RUNNER_TEMP) {
    candidates.push(path.join(process.env.RUNNER_TEMP, 'pw-runner', 'node_modules', 'playwright', 'index.js'));
  }
  candidates.push(path.join(os.tmpdir(), 'pw-runner', 'node_modules', 'playwright', 'index.js'));
  candidates.push('/tmp/pw-runner/node_modules/playwright/index.js');

  try {
    return await import('playwright');
  } catch (_) {}

  const npxRoot = path.join(os.homedir(), '.npm', '_npx');
  if (fs.existsSync(npxRoot)) {
    for (const entry of fs.readdirSync(npxRoot)) {
      candidates.push(path.join(npxRoot, entry, 'node_modules', 'playwright', 'index.js'));
    }
  }

  for (const cand of candidates) {
    if (fs.existsSync(cand)) {
      try {
        return require(cand);
      } catch (_) {
        return await import(pathToFileURL(cand).href);
      }
    }
  }
  throw new Error('Playwright package not found.');
}

async function warmBudgetLease(fetchFn, proxyOrigin, args) {
  const headers = { 'Content-Type': 'application/json' };
  if (args.brandId) headers['X-AdsOS-Brand-ID'] = args.brandId;
  let lastStatus = 0;
  for (let i = 0; i < 4; i++) {
    const resp = await fetchFn(`${proxyOrigin}/v1/ad/request`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        requestId: `warm_${i}_${Date.now().toString(36)}`,
        siteId: args.siteId,
        zoneId: args.zoneId,
        ...(args.brandId ? { brand_id: args.brandId } : {}),
        device: { type: 'mobile', os: 'android', width: 320, height: 50 },
        consent: { region: 'NONE', withdrawn: false, denied: false },
      }),
    });
    lastStatus = resp.status;
    if (lastStatus === 200) return { warmed: true, attempts: i + 1 };
    if (lastStatus !== 204) break;
    await new Promise((r) => setTimeout(r, 1200));
  }
  return { warmed: lastStatus === 200, attempts: 4, lastStatus };
}

/**
 * Clean offline ad-display fixture server for `--offline-fixture` CI mode.
 * Implements strict LOG-01 coarsened no-fill reasons and fully-expanded macros.
 */
function startOfflineDisplayFixture() {
  const PNG_1X1 = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=',
    'base64',
  );
  const srv = http.createServer((req, res) => {
    const origin = req.headers.origin;
    if (origin) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
      res.setHeader(
        'Access-Control-Allow-Headers',
        'Content-Type, X-AdsOS-Brand-ID, X-Adsos-Probe-Session, X-Adsos-Sealed-Evidence',
      );
    }
    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    const base = `http://127.0.0.1:${srv.address().port}`;
    const u = new URL(req.url || '/', base);
    const p = u.pathname;

    if (req.method === 'GET' && p.startsWith('/sdk/')) {
      const f = path.join(assetsRoot, path.basename(p));
      if (fs.existsSync(f) && fs.statSync(f).isFile()) {
        res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
        res.end(fs.readFileSync(f));
        return;
      }
      res.writeHead(404);
      res.end('not found');
      return;
    }

    if (req.method === 'GET' && p === '/assets/ad.png') {
      res.writeHead(200, { 'Content-Type': 'image/png' });
      res.end(PNG_1X1);
      return;
    }

    if (req.method === 'GET' && p === '/v1/vast') {
      const rid = `vast_${Date.now().toString(36)}`;
      res.writeHead(200, { 'Content-Type': 'application/xml; charset=utf-8' });
      res.end(`<?xml version="1.0" encoding="UTF-8"?>
<VAST version="4.2"><Ad id="ad_fix"><InLine><AdSystem>AdsOS 4.1</AdSystem><AdTitle>Live Fixture Video</AdTitle>
<Impression><![CDATA[${base}/v1/vast/event?ev=impression&rid=${rid}]]></Impression>
<Creatives><Creative><Linear><Duration>00:00:15</Duration>
<TrackingEvents>
<Tracking event="start"><![CDATA[${base}/v1/vast/event?ev=start&rid=${rid}]]></Tracking>
<Tracking event="firstQuartile"><![CDATA[${base}/v1/vast/event?ev=firstQuartile&rid=${rid}]]></Tracking>
<Tracking event="midpoint"><![CDATA[${base}/v1/vast/event?ev=midpoint&rid=${rid}]]></Tracking>
<Tracking event="thirdQuartile"><![CDATA[${base}/v1/vast/event?ev=thirdQuartile&rid=${rid}]]></Tracking>
<Tracking event="complete"><![CDATA[${base}/v1/vast/event?ev=complete&rid=${rid}]]></Tracking>
</TrackingEvents>
<MediaFiles><MediaFile delivery="progressive" type="video/mp4" width="640" height="360"><![CDATA[${base}/assets/ad.mp4]]></MediaFile></MediaFiles>
</Linear></Creative></Creatives></InLine></Ad></VAST>`);
      return;
    }

    if (p === '/v1/vast/event' || p === '/v1/imp' || p === '/v1/event/impression') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{"ok":true}');
      return;
    }

    if (p === '/v1/click') {
      const rid = u.searchParams.get('rid') || 'req_x';
      if (u.searchParams.get('redirect') === '1') {
        res.writeHead(302, {
          Location: `https://advertiser.example.test/landing?req_id=${encodeURIComponent(rid)}&cid=clk_${encodeURIComponent(rid)}`,
        });
        res.end();
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, event_type: 'click', request_id: rid }));
      return;
    }

    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      let body = {};
      try { body = raw ? JSON.parse(raw) : {}; } catch (_) {}

      if (p === '/v1/spc') {
        const slots = Array.isArray(body.slots) ? body.slots : [];
        const results = slots.map((sl, idx) => {
          const sid = String(sl.slotId || sl.slot_id || `slot_${idx}`);
          const rid = `req_spc_${idx}_${Date.now().toString(36)}`;
          const clickHref = `${base}/v1/click?rid=${encodeURIComponent(rid)}&exp=1999999999&sig=sigclk&redirect=1`;
          return {
            slotId: sid,
            decision: {
              requestId: rid,
              auctionId: `auc_${rid}`,
              campaignId: 'cmp_live_fix',
              creativeId: 'cre_live_fix',
              billingModel: 'CPM',
              presentation: 'banner',
              format: '300x250',
              width: 300,
              height: 250,
              kind: 'image',
              imageUrl: `${base}/assets/ad.png`,
              sandbox: true,
              landingUrl: 'https://advertiser.example.test/landing',
              resolvedLandingUrl: `https://advertiser.example.test/landing?req_id=${encodeURIComponent(rid)}`,
              clickRedirectUrl: clickHref,
              clickId: `clk_${rid}`,
              viewAnchorToken: `vas_${rid}`,
              compliance: {
                matched_packs: ['GLOBAL_SANCTIONS_AML_TAX'],
                privacy_mode: 'personalized',
                ad_label_required: true,
                ad_label_text: 'Ad',
                one_click_close_required: false,
              },
              trackers: {
                impression: `${base}/v1/imp?rid=${encodeURIComponent(rid)}&exp=1999999999&sig=sigimp`,
                viewability: `${base}/v1/view?rid=${encodeURIComponent(rid)}&exp=1999999999&sig=sigview`,
                click: `${base}/v1/click?rid=${encodeURIComponent(rid)}&exp=1999999999&sig=sigclk`,
              },
            },
          };
        });
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, results }));
        return;
      }

      if (p === '/v1/ad/request') {
        const consent = body.consent || {};
        if (consent.coppaChildDirected === true && Number(consent.visitorAge) > 0 && Number(consent.visitorAge) < 13) {
          res.writeHead(204, { 'X-AdsOS-No-Fill-Reason': 'NOT_ELIGIBLE' });
          res.end();
          return;
        }
        const rid = body.requestId || `req_${Date.now().toString(36)}`;
        const contextual = Boolean(consent.denied || consent.withdrawn || (consent.region === 'PIPL' && consent.piplConsent === false));
        const landing = contextual
          ? 'https://advertiser.example.test/landing?req_id='
          : `https://advertiser.example.test/landing?req_id=${encodeURIComponent(rid)}&cid=clk_${encodeURIComponent(rid)}`;
        const clickHref = `${base}/v1/click?rid=${encodeURIComponent(rid)}&exp=1999999999&sig=sigclk&redirect=1`;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          ok: true,
          requestId: rid,
          decision: {
            requestId: rid,
            auctionId: `auc_${rid}`,
            campaignId: 'cmp_live_fix',
            creativeId: 'cre_live_fix',
            billingModel: 'CPM',
            format: '300x250',
            width: 300,
            height: 250,
            kind: 'html',
            html: `<a id="creative-cta" href="${clickHref}" target="_blank" rel="noopener noreferrer" style="display:block;width:300px;height:250px;background:#0f172a"><img src="${base}/assets/ad.png" width="300" height="250" alt="Ad"/></a>`,
            imageUrl: `${base}/assets/ad.png`,
            image2xUrl: `${base}/assets/ad.png`,
            iconUrl: `${base}/assets/ad.png`,
            sponsor: 'Aurora Audio',
            adomain: ['advertiser.example.test'],
            durationSec: 15,
            skipOffsetSec: 5,
            promoCode: 'SAVE20',
            hideAfterClickSec: 120,
            rewardPolicy: { rewardItem: 'Gems', rewardAmount: 500, verifyMode: 'client_timer' },
            zoneControls: {
              themeMode: 'auto_host',
              borderRadiusPx: 12,
              closeDelaySec: 0,
              videoStartMuted: true,
              responsiveScale: true,
            },
            products: [
              {
                skuId: 'SKU-AUR-1',
                title: 'Aurora ANC Pro',
                imageUrl: `${base}/assets/ad.png`,
                price: '$199.00',
                originalPrice: '$249.00',
                discountText: '-20%',
                landingUrl: landing,
              },
            ],
            sandbox: true,
            landingUrl: 'https://advertiser.example.test/landing',
            resolvedLandingUrl: landing,
            clickRedirectUrl: clickHref,
            clickNavigationMode: 'direct_async',
            clickId: `clk_${rid}`,
            viewAnchorToken: `vas_${rid}`,
            compliance: {
              matched_packs: ['GLOBAL_SANCTIONS_AML_TAX'],
              privacy_mode: contextual ? 'contextual_only' : 'personalized',
              ad_label_required: true,
              ad_label_text: 'Sponsored',
              one_click_close_required: true,
            },
            trackers: {
              impression: `${base}/v1/imp?rid=${encodeURIComponent(rid)}&exp=1999999999&sig=sigimp`,
              viewability: `${base}/v1/view?rid=${encodeURIComponent(rid)}&exp=1999999999&sig=sigview`,
              click: `${base}/v1/click?rid=${encodeURIComponent(rid)}&exp=1999999999&sig=sigclk`,
            },
          },
        }));
        return;
      }

      if (p === '/v1/events/batch' || p === '/v1/events') {
        const list = Array.isArray(body.events) ? body.events : [body];
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          ok: true,
          accepted: list.length,
          results: list.map((ev) => ({
            ok: true,
            event_type: ev.event_type,
            request_id: ev.request_id,
            view_anchor_sig: ev.view_anchor_sig || `vas_${ev.request_id}`,
            first_viewable_at: new Date().toISOString(),
          })),
        }));
        return;
      }

      if (p === '/v1/prebid/bid') {
        const bids = (body.bids || []).map((b) => ({
          requestId: b.bidId,
          cpm: 2.5,
          currency: body.currency || 'USD',
          width: 300,
          height: 250,
          ad: '<div>Prebid Ad</div>',
          nurl: `${base}/v1/event/impression?rid=${encodeURIComponent(b.bidId)}`,
          trackers: { impression: `${base}/v1/event/impression?rid=${encodeURIComponent(b.bidId)}` },
        }));
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ bids }));
        return;
      }

      if (p === '/v1/public/cmp/receipt') {
        const allowedModes = new Set(['personalized', 'contextual_only', 'denied', 'withdrawn', 'unknown']);
        const mode = String(body.consent_mode || 'unknown').toLowerCase();
        if (!allowedModes.has(mode)) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: 'invalid_consent_mode' }));
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, receipt_id: `rcpt_fix_${Date.now().toString(36)}`, consent_mode: mode }));
        return;
      }

      if (
        p === '/v1/reservations/release' ||
        p === '/v1/public/ad-feedback' ||
        p === '/v1/public/privacy/visitor-dsar' ||
        p === '/v1/retargeting/event' ||
        p === '/v1/verification/events' ||
        p === '/v1/offerwall/callback'
      ) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true }));
        return;
      }

      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end('{"ok":false,"error":"not_found"}');
    });
  });

  return new Promise((resolve) => {
    srv.listen(0, '127.0.0.1', () => resolve({ srv, origin: `http://127.0.0.1:${srv.address().port}` }));
  });
}

async function runMiniProgramRealSdks(proxyOrigin, nativeFetch, args, record) {
  const { AdsosWeChatClient } = require(path.join(sdksRoot, 'wechat', 'index.js'));
  const { AdsosAlipayClient } = require(path.join(sdksRoot, 'alipay', 'index.js'));
  const { AdsosDouyinClient } = require(path.join(sdksRoot, 'douyin', 'index.js'));

  const makeBridge = (statusField) => (opts) => {
    nativeFetch(opts.url, {
      method: opts.method || 'POST',
      headers: opts.header || opts.headers || { 'Content-Type': 'application/json' },
      body: opts.method === 'GET' ? undefined : JSON.stringify(opts.data),
    })
      .then(async (resp) => {
        const data = resp.status === 204 ? null : await resp.json().catch(() => null);
        opts.success({ [statusField]: resp.status, data });
      })
      .catch((err) => opts.fail && opts.fail(err));
  };

  const specs = [
    { name: 'wechat_miniprogram', globalKey: 'wx', statusField: 'statusCode', Ctor: AdsosWeChatClient, appId: 'wx_app_live' },
    { name: 'alipay_miniprogram', globalKey: 'my', statusField: 'status', Ctor: AdsosAlipayClient, appId: 'my_app_live' },
    { name: 'douyin_miniprogram', globalKey: 'tt', statusField: 'statusCode', Ctor: AdsosDouyinClient, appId: 'tt_app_live' },
  ];

  for (const sp of specs) {
    const prevGlobal = globalThis[sp.globalKey];
    globalThis[sp.globalKey] = { request: makeBridge(sp.statusField) };
    try {
      const cli = new sp.Ctor({ endpoint: proxyOrigin, brandId: args.brandId });
      const pubOpt = args.publisherId ? { publisherId: args.publisherId } : {};
      const res = await retryOnColdLease(
        () =>
          cli.requestAd({
            siteId: args.siteId,
            zoneId: args.zoneId,
            ...pubOpt,
            openId: `open_${sp.name}_${runNonce}`,
            consent: { region: 'NONE', withdrawn: false, denied: false },
          }),
        (r) => r && r.status === 200,
        args.offlineFixture,
      );
      assert.equal(res.status, 200, `${sp.name} expected 200 fill, got ${res.status}`);
      assert.ok(res.body && res.body.decision && res.body.decision.trackers, `${sp.name} missing decision/trackers`);

      const imp = await cli.trackImpression(res.body.decision, sp.appId, true);
      assert.equal(imp.status, 200, `${sp.name} trackImpression failed: ${imp.status}`);
      const clk = await cli.trackClick(res.body.decision, { timeToClickMs: 350, visibleRatioBps: 10000 });
      assert.equal(clk.status, 200, `${sp.name} trackClick failed: ${clk.status}`);
      const fb = await cli.reportAd({
        decision: res.body.decision,
        siteId: args.siteId,
        zoneId: args.zoneId,
        reasonCode: 'irrelevant',
        action: 'report',
      });
      assert.equal(fb.status, 200, `${sp.name} reportAd failed: ${fb.status}`);
      const cmp = await cli.submitCmpReceipt({
        siteId: args.siteId,
        zoneId: args.zoneId,
        consentMode: 'contextual_only',
        region: 'PIPL',
      });
      assert.equal(cmp.status, 200, `${sp.name} submitCmpReceipt failed: ${cmp.status}`);

      // IR-05 PIPL denied consent check through real SDK
      const piplDenied = await cli.requestAd({
        siteId: args.siteId,
        zoneId: args.zoneId,
        ...pubOpt,
        openId: `open_${sp.name}_denied_${runNonce}`,
        consent: { region: 'PIPL', denied: true, piplConsent: false, piplCrossBorderConsent: false },
      });
      assert.ok([200, 204].includes(piplDenied.status), `${sp.name} PIPL denied unexpected HTTP ${piplDenied.status}`);
      if (piplDenied.status === 200 && piplDenied.body?.decision) {
        await cli.releaseOnNoRender(piplDenied.body.decision, 'pipl_test_cleanup');
      }

      record(sp.name, true, {
        fill_status: res.status,
        imp_status: imp.status,
        click_status: clk.status,
        feedback_status: fb.status,
        cmp_status: cmp.status,
        pipl_denied_status: piplDenied.status,
      });
    } catch (err) {
      record(sp.name, false, { error: String(err.message || err) });
    } finally {
      if (prevGlobal === undefined) delete globalThis[sp.globalKey];
      else globalThis[sp.globalKey] = prevGlobal;
    }
  }
}

async function runOfferwallRealSdk(proxyOrigin, nativeFetch, args, record) {
  const { AdsosOfferwallClient, mountOfferwall, renderOfferwallHtml } = require(path.join(sdksRoot, 'offerwall', 'index.js'));
  const prevFetch = globalThis.fetch;
  globalThis.fetch = nativeFetch;
  try {
    const owZone = args.offerwallZoneId || args.zoneId;
    const owSite = args.offerwallSiteId || '';
    const pubOpt = args.publisherId ? { publisherId: args.publisherId } : {};
    const ow = new AdsosOfferwallClient(proxyOrigin, args.brandId);
    const offer = await retryOnColdLease(
      () =>
        ow.requestOffer({
          siteId: owSite,
          zoneId: owZone,
          ...pubOpt,
          userId: `ow_live_user_${runNonce}`,
        }),
      (r) => r && r.status === 200,
      args.offlineFixture,
    );
    assert.equal(offer.status, 200, `offerwall requestOffer expected 200, got ${offer.status}`);
    // Exercise commercial Offerwall Task Hall UI helper & mountOfferwall controller
    const uiContainer = { innerHTML: '' };
    const owCtrl = mountOfferwall(uiContainer, ow, {
      siteId: owSite || args.siteId,
      zoneId: owZone,
      ...pubOpt,
      userId: `ow_live_ui_${runNonce}`,
      balance: 500,
      currency: 'Coins',
      autoLoad: false,
    });
    await owCtrl.refresh();
    const renderedHtml = renderOfferwallHtml(owCtrl.getState().offers, { balance: 500, currency: 'Coins', theme: 'light' });
    assert.match(renderedHtml, /data-adsos-offerwall="1"/, 'offerwall commercial UI failed to render');

    const fb = await ow.reportAd({
      requestId: offer.body?.decision?.requestId || '',
      siteId: owSite || args.siteId,
      zoneId: owZone,
      ...pubOpt,
      reasonCode: 'irrelevant',
      action: 'mute',
    });
    assert.equal(fb.status, 200, `offerwall reportAd expected 200, got ${fb.status}`);
    const cmp = await ow.submitCmpReceipt({
      siteId: owSite || args.siteId,
      zoneId: owZone,
      consentMode: 'contextual_only',
      region: 'US',
    });
    assert.equal(cmp.status, 200, `offerwall submitCmpReceipt expected 200, got ${cmp.status}`);
    record('offerwall_sdk', true, { offer_status: offer.status, ui_offers: owCtrl.getState().offers.length, feedback_status: fb.status, cmp_status: cmp.status });
  } catch (err) {
    record('offerwall_sdk', false, { error: String(err.message || err) });
  } finally {
    globalThis.fetch = prevFetch;
  }
}

async function runUniAppRealSdk(proxyOrigin, nativeFetch, args, record) {
  const uni = require(path.join(sdksRoot, 'uni-app', 'src', 'adsos.js'));
  const cfg = {
    endpoint: proxyOrigin,
    brandId: args.brandId,
    async request(opts) {
      const resp = await nativeFetch(opts.url, {
        method: opts.method || 'POST',
        headers: opts.header || opts.headers || { 'Content-Type': 'application/json' },
        body: opts.method === 'GET' ? undefined : JSON.stringify(opts.body),
      });
      const text = await resp.text();
      return { status: resp.status, body: text };
    },
  };
  try {
    const pubOpt = args.publisherId ? { publisherId: args.publisherId } : {};
    const res = await retryOnColdLease(
      () =>
        uni.requestAd(cfg, {
          siteId: args.siteId,
          zoneId: args.zoneId,
          ...pubOpt,
          userKey: `uni_live_${runNonce}`,
          consent: { region: 'NONE', withdrawn: false, denied: false },
        }),
      (r) => Boolean(r && r.filled),
      args.offlineFixture,
    );
    assert.equal(res.filled, true, 'uni-app expected filled=true');
    const imp = await uni.trackImpression(cfg, res.decision, true);
    assert.equal(imp.status, 200);
    const v1 = await uni.trackViewability(cfg, res.decision, 10000, 0, true);
    assert.equal(v1.status, 200);
    const v2 = await uni.trackViewability(cfg, res.decision, 10000, 1100, true);
    assert.equal(v2.status, 200);
    const clk = await uni.trackClick(cfg, res.decision, { timeToClickMs: 420, visibleRatioBps: 10000 });
    assert.equal(clk.status, 200);
    const fb = await uni.reportAdFeedback(cfg, { decision: res.decision, siteId: args.siteId, zoneId: args.zoneId, reasonCode: 'misleading' });
    assert.equal(fb.status, 200);
    const cmp = await uni.submitCmpReceipt(cfg, { siteId: args.siteId, zoneId: args.zoneId, consentMode: 'contextual_only', region: 'PIPL' });
    assert.equal(cmp.status, 200);
    const resRel = await uni.requestAd(cfg, {
      siteId: args.siteId,
      zoneId: args.zoneId,
      consent: { region: 'PIPL', denied: true, piplConsent: false },
    });
    if (resRel.filled && resRel.decision) {
      const rel = await uni.releaseOnNoRender(cfg, resRel.decision, 'uni_cleanup');
      assert.equal(rel.status, 200);
    }
    const uniToks = uni.resolveStyleTokens(res.decision.style || {}, res.decision.zoneControls || null);
    const uniZc = uni.resolveZoneControls(res.decision.zoneControls || {});
    const uniRew = uni.resolveRewardDisplay(res.decision);
    assert.ok(uniToks && typeof uniToks.ctaBg === 'string' && uniZc && uniRew, 'uni-app Wave 2 resolvers failed');
    record('uni_app_sdk', true, { filled: true, imp: imp.status, view: [v1.status, v2.status], click: clk.status, cmp: cmp.status });
  } catch (err) {
    record('uni_app_sdk', false, { error: String(err.message || err) });
  }
}

async function runReactNativeRealSdk(proxyOrigin, nativeFetch, args, record) {
  try {
    const rn = await import(pathToFileURL(path.join(sdksRoot, 'react-native', 'src', 'index.ts')).href);
    const cfg = { endpoint: proxyOrigin, brandId: args.brandId, fetchImpl: nativeFetch };
    const pubOpt = args.publisherId ? { publisherId: args.publisherId } : {};
    const res = await retryOnColdLease(
      () =>
        rn.requestAd(cfg, {
          siteId: args.siteId,
          zoneId: args.zoneId,
          ...pubOpt,
          device: { type: 'mobile', width: 320, height: 50 },
          consent: { region: 'NONE', withdrawn: false, denied: false },
        }),
      (r) => Boolean(r && r.filled),
      args.offlineFixture,
    );
    assert.equal(res.filled, true, 'react-native expected filled=true');
    const imp = await rn.trackImpression(cfg, res.decision, true);
    assert.equal(imp, 200);
    const v1 = await rn.trackViewability(cfg, res.decision, 10000, 0, true);
    assert.equal(v1, 200);
    const v2 = await rn.trackViewability(cfg, res.decision, 10000, 1100, true);
    assert.equal(v2, 200);
    const clk = await rn.trackClick(cfg, res.decision, { timeToClickMs: 380, visibleRatioBps: 10000 });
    assert.equal(clk, 200);
    const fb = await rn.reportAdFeedback(cfg, { decision: res.decision, siteId: args.siteId, zoneId: args.zoneId });
    assert.equal(fb.status, 200);
    const cmp = await rn.submitCmpReceipt(cfg, { siteId: args.siteId, zoneId: args.zoneId, consentMode: 'contextual_only', region: 'GDPR' });
    assert.equal(cmp.status, 200);
    const res2 = await rn.requestAd(cfg, {
      siteId: args.siteId,
      zoneId: args.zoneId,
      device: { type: 'mobile' },
      consent: { region: 'NONE' },
    });
    assert.equal(res2.filled, true);
    const rel = await rn.releaseOnNoRender(cfg, res2.decision, 'rn_no_render');
    assert.equal(rel, 200);
    const rnToks = rn.resolveStyleTokens(res.decision.style || {}, res.decision.zoneControls || null);
    const rnLayout = rn.resolveStyleLayout(res.decision.style || {});
    const rnZc = rn.resolveZoneControls(res.decision.zoneControls || {});
    const rnRew = rn.resolveRewardDisplay(res.decision);
    assert.ok(rnToks && typeof rnToks.ctaBg === 'string' && rnLayout && rnZc && rnRew, 'react-native Wave 2 resolvers failed');
    record('react_native_sdk', true, { filled: true, imp, view: [v1, v2], click: clk, cmp: cmp.status, release: rel });
  } catch (err) {
    record('react_native_sdk', false, { error: String(err.message || err) });
  }
}

async function runCocosRealSdks(proxyOrigin, nativeFetch, args, record) {
  try {
    const cocosCreator = await import(pathToFileURL(path.join(sdksRoot, 'cocos-creator', 'src', 'AdsosClient.ts')).href);
    const cocosAdapter = await import(pathToFileURL(path.join(sdksRoot, 'cocos', 'src', 'AdsosCocosAdapter.ts')).href);

    const pubOpt = args.publisherId ? { publisherId: args.publisherId } : {};
    const cli = new cocosCreator.AdsosClient({ endpoint: proxyOrigin, brandId: args.brandId, fetchImpl: nativeFetch });
    const res = await retryOnColdLease(
      () =>
        cli.requestAd({
          siteId: args.siteId,
          zoneId: args.zoneId,
          ...pubOpt,
          consent: { region: 'NONE', withdrawn: false, denied: false },
        }),
      (r) => Boolean(r && r.filled),
      args.offlineFixture,
    );
    assert.equal(res.filled, true, 'cocos-creator expected filled=true');
    const imp = await cli.trackImpression(res.decision, true);
    assert.equal(imp, 200);
    const v1 = await cli.trackViewability(res.decision, 10000, 0, true);
    assert.equal(v1, 200);
    const v2 = await cli.trackViewability(res.decision, 10000, 1100, true);
    assert.equal(v2, 200);
    const clk = await cli.trackClick(res.decision, { timeToClickMs: 500, visibleRatioBps: 10000 });
    assert.equal(clk, 200);
    const fb = await cli.reportAd(res.decision, { siteId: args.siteId, zoneId: args.zoneId, reasonCode: 'irrelevant' });
    assert.equal(fb.status, 200);
    const cmp = await cli.submitCmpReceipt({ siteId: args.siteId, zoneId: args.zoneId, consentMode: 'contextual_only', region: 'NONE' });
    assert.equal(cmp.status, 200);

    const adapter = new cocosAdapter.AdsosCocosAdapter(proxyOrigin, args.brandId, { fetchImpl: nativeFetch });
    const rewZone = args.rewardedZoneId || args.vastZoneId || args.zoneId;
    const rewSite = args.rewardedSiteId || '';
    const rew = await retryOnColdLease(
      () =>
        adapter.requestRewardedAd({
          siteId: rewSite,
          zoneId: rewZone,
          ...pubOpt,
          userKey: `cocos_${runNonce}`,
        }),
      (r) => r && r.status === 200,
      args.offlineFixture,
    );
    assert.equal(rew.status, 200, `cocos adapter requestRewardedAd expected 200, got ${rew.status}`);
    const proof = cocosCreator.parseTrackerProof(rew.body.decision.trackers.impression);
    const rel = await adapter.releaseOnNoRender(proof.rid, proof.exp, proof.sig, 'cocos_cleanup');
    assert.equal(rel, 200);
    const inter = await retryOnColdLease(
      () =>
        adapter.requestInterstitialAd({
          siteId: args.siteId,
          zoneId: args.zoneId,
          ...pubOpt,
          userKey: `cocos_inter_${runNonce}`,
        }),
      (r) => r && r.status === 200,
      args.offlineFixture,
    );
    assert.equal(inter.status, 200, `cocos adapter requestInterstitialAd expected 200, got ${inter.status}`);
    if (inter.body?.decision?.trackers?.impression) {
      const interProof = cocosCreator.parseTrackerProof(inter.body.decision.trackers.impression);
      await adapter.releaseOnNoRender(interProof.rid, interProof.exp, interProof.sig, 'cocos_inter_cleanup');
    }
    assert.match(cocosCreator.buildCircularProgressRingSvg(5, 3, '#f59e0b'), /<svg[\s\S]*<circle/);
    assert.ok(cocosCreator.resolveZoneControls(res.decision.zoneControls || {}) && cocosCreator.resolveRewardDisplay(res.decision));

    record('cocos_and_cocos_creator_sdks', true, {
      creator_filled: true,
      imp,
      view: [v1, v2],
      click: clk,
      cmp: cmp.status,
      adapter_rewarded_status: rew.status,
      adapter_interstitial_status: inter.status,
      release: rel,
    });
  } catch (err) {
    record('cocos_and_cocos_creator_sdks', false, { error: String(err.message || err) });
  }
}

async function runCoppaAndLog01NegativeCheck(proxyOrigin, nativeFetch, args, record) {
  try {
    const headers = { 'Content-Type': 'application/json' };
    if (args.brandId) headers['X-AdsOS-Brand-ID'] = args.brandId;
    const resp = await nativeFetch(`${proxyOrigin}/v1/ad/request`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        requestId: `coppa_neg_${Date.now().toString(36)}`,
        siteId: args.siteId,
        zoneId: args.zoneId,
        ...(args.brandId ? { brand_id: args.brandId } : {}),
        geo: { country: 'US' },
        device: { type: 'mobile', os: 'android', width: 320, height: 50 },
        consent: { region: 'NONE', coppaChildDirected: true, visitorAge: 10 },
      }),
    });
    const noFillReason = (resp.headers.get('x-adsos-no-fill-reason') || '').trim();
    const reasonAllowed = !noFillReason || PUBLIC_NO_FILL_ALLOWLIST.has(noFillReason);
    assert.equal(reasonAllowed, true, `leaked non-allowlisted X-AdsOS-No-Fill-Reason=${noFillReason}`);
    record('coppa_log01_negative_check', true, { http_status: resp.status, no_fill_reason: noFillReason });
  } catch (err) {
    record('coppa_log01_negative_check', false, { error: String(err.message || err) });
  }
}

async function runWebSdkInPlaywrightThroughProxy(proxy, nativeFetch, args, record) {
  if (args.skipBrowser) {
    record('websdk_playwright_through_proxy', true, { skipped: true });
    return;
  }
  const proxyOrigin = proxy.proxyOrigin;
  const pw = await loadPlaywright();
  const browserType = pw[args.browser];
  if (!browserType) throw new Error(`Unsupported browser: ${args.browser}`);

  proxy.registerLocalPage(
    '/__runner/pub.html',
    `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Multi-SDK Proxy Publisher</title>
      <script src="${proxyOrigin}/sdk/adsos.js"></script>
      <script src="${proxyOrigin}/sdk/adsos-cmp.js"></script>
      <script src="${proxyOrigin}/sdk/adsosBidAdapter.js"></script>
      <script src="${proxyOrigin}/sdk/adsos-vast.js"></script>
      <script src="${proxyOrigin}/sdk/adsos-rt.js"></script>
      <script src="${proxyOrigin}/sdk/adsos-verify-wrapper.js"></script>
    </head><body style="margin:0;padding:16px">
      <div id="web-slot" style="width:300px;height:250px;position:relative"></div>
      <div id="spc-host" style="display:flex;gap:8px;margin-top:8px"></div>
      <div id="verify-slot" style="width:300px;height:250px;background:#cbd5e1"></div>
      <video id="web-vast" width="320" height="180" muted playsinline></video>
    </body></html>`,
  );
  const browser = await browserType.launch({ headless: true });

  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await context.newPage();
    const pageErrors = [];
    page.on('pageerror', (e) => pageErrors.push(String(e)));

    await page.goto(`${proxyOrigin}/__runner/pub.html`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => Boolean(window.AdsOS && window.AdsosCMP && window.adsosPrebidAdapter && window.AdsOSVast), { timeout: 15000 });

    // Load live probe script if provided so real WASM seal is granted for strict web_h5 sites
    let probeReady = false;
    if (args.liveProbeUrl) {
      const probeUrlObj = new URL(args.liveProbeUrl);
      probeReady = await page.evaluate(
        async ({ src, po, grt, sid }) => {
          window.__GR_SITE_ID__ = sid;
          window.__GR_SDK_PREFIX__ = '';
          window.__GR_BOOT__ = Object.assign(window.__GR_BOOT__ || {}, {
            apiBase: po,
            assetBase: po,
            gwBase: po,
            fe_load: 'pv',
            poll_method: 'both',
            inject_path: 'app',
            siteId: sid,
            pin_url: src,
            ...(grt ? { embed_token: grt } : {}),
          });
          await new Promise((resolve) => {
            const s = document.createElement('script');
            s.src = src;
            s.dataset.siteId = sid;
            s.dataset.endpoint = po;
            s.onload = () => resolve(true);
            s.onerror = () => resolve(false);
            document.head.appendChild(s);
          });
          const deadline = Date.now() + 8000;
          while (Date.now() < deadline) {
            const g = window.__GR_SEAL_GRANT__ || (window.__GR_BOOT__ && window.__GR_BOOT__.seal_grant);
            if (window.GRSeal && typeof window.GRSeal.sealIngestBody === 'function' && g && g.key_b64 && g.session_id) {
              return true;
            }
            await new Promise((r) => setTimeout(r, 120));
          }
          return false;
        },
        { src: args.liveProbeUrl, po: probeUrlObj.origin, grt: probeUrlObj.searchParams.get('grt') || '', sid: args.siteId },
      );
    }

    // Exercise real adsos.js full flow through proxy
    const webRes = await page.evaluate(
      async ({ ep, siteId, zoneId, vastSiteId, vastZoneId, brandId, publisherId, offlineFixture }) => {
        // 1. CMP receipt + denied PIPL check
        window.AdsosCMP.init({ endpoint: ep, brandId, siteId, zoneId, region: 'PIPL', locale: 'en', autoOpen: false });
        window.AdsosCMP.rejectAll();
        await new Promise((r) => setTimeout(r, 150));
        window.AdsosCMP.acceptAll();
        await new Promise((r) => setTimeout(r, 150));

        // 2. Real AdsOS.init SafeFrame render + 2-phase IO viewability (bounded cold-lease warmup retry)
        const slot = document.getElementById('web-slot');
        let initRes = null;
        const maxWarm = offlineFixture ? 1 : 4;
        for (let i = 0; i < maxWarm; i++) {
          initRes = await window.AdsOS.init({
            endpoint: ep,
            brandId,
            siteId,
            zoneId,
            slot,
            probeTimeoutMs: 3000,
          });
          if (initRes && initRes.ok && initRes.data && initRes.data.decision) break;
          if (i < maxWarm - 1) await new Promise((r) => setTimeout(r, 1200));
        }
        const filled = Boolean(initRes && initRes.ok && initRes.data && initRes.data.decision);
        const decision = filled ? initRes.data.decision : null;
        await new Promise((r) => setTimeout(r, 1300));

        // 3. Real adsosBidAdapter.js Prebid request through proxy
        const pbReq = window.adsosPrebidAdapter.buildRequests(
          [{ bidId: 'pb_real_1', params: { endpoint: ep, brandId, siteId, zoneId, currency: 'USD' }, mediaTypes: { banner: { sizes: [[300, 250]] } } }],
          { uspConsent: '1YNN' },
        );
        let pbStatus = 0;
        for (let i = 0; i < maxWarm; i++) {
          const pbResp = await fetch(pbReq.url, {
            method: pbReq.method,
            headers: Object.assign({ 'Content-Type': 'application/json' }, pbReq.options?.customHeaders || {}),
            body: pbReq.data,
          });
          pbStatus = pbResp.status;
          if (pbStatus === 200) break;
          if (i < maxWarm - 1) await new Promise((r) => setTimeout(r, 1200));
        }

        // 4. Real adsos-vast.js through proxy
        const vastUrl = window.AdsOSVast.buildVastUrl(ep, {
          brandId,
          siteId: vastSiteId,
          zoneId: vastZoneId,
          ...(publisherId ? { publisherId } : {}),
          placement: 'in_stream',
        });
        let vastResp = null;
        let vastStatus = 0;
        for (let i = 0; i < maxWarm; i++) {
          vastResp = await fetch(vastUrl, { headers: brandId ? { 'X-AdsOS-Brand-ID': brandId } : {} });
          vastStatus = vastResp.status;
          if (vastStatus === 200) break;
          if (i < maxWarm - 1) await new Promise((r) => setTimeout(r, 1200));
        }
        if (vastStatus === 200) {
          const xml = await vastResp.text();
          if (xml.includes('<VAST')) {
            const parsed = window.AdsOSVast.parseVastXml(xml);
            const vid = document.getElementById('web-vast');
            Object.defineProperty(vid, 'duration', { value: 15, configurable: true });
            let curT = 0;
            Object.defineProperty(vid, 'currentTime', { get: () => curT, set: (v) => { curT = v; }, configurable: true });
            window.AdsOSVast.bindVideoPlayer(vid, parsed, (u) => fetch(u));
            vid.dispatchEvent(new Event('play'));
            vid.currentTime = 8;
            vid.dispatchEvent(new Event('timeupdate'));
            vid.dispatchEvent(new Event('ended'));
          }
        }

        // 5. Real adsos-rt.js + adsos-verify-wrapper.js through proxy
        const rt = window.AdsOSRT.createRetargetingPixel({ endpoint: ep, brandId });
        await rt.track('view_item', { sku: 'SKU-LIVE-1', currency: 'USD', valueMicros: 1500000 });
        if (decision && decision.requestId) {
          window.AdsOSVerify.observeElementVerification(document.getElementById('verify-slot'), {
            endpoint: ep + '/v1/verification/events',
            brandId,
            requestId: decision.requestId,
            campaignId: decision.campaignId || '',
            creativeId: decision.creativeId || '',
            vendors: ['omid'],
            minVisibleMs: 100,
          });
          await new Promise((r) => setTimeout(r, 250));
        }

        // 5b. Revive declarative <ins class="adsos-slot"> batched POST /v1/spc through proxy
        const spcHost = document.getElementById('spc-host');
        const ins1 = document.createElement('ins');
        ins1.className = 'adsos-slot';
        ins1.setAttribute('data-adsos-endpoint', ep);
        if (brandId) ins1.setAttribute('data-adsos-brand', brandId);
        ins1.setAttribute('data-adsos-site', siteId);
        ins1.setAttribute('data-adsos-zone', zoneId);
        const ins2 = document.createElement('ins');
        ins2.className = 'adsos-slot';
        ins2.setAttribute('data-adsos-endpoint', ep);
        if (brandId) ins2.setAttribute('data-adsos-brand', brandId);
        ins2.setAttribute('data-adsos-site', siteId);
        ins2.setAttribute('data-revive-zoneid', zoneId);
        spcHost.appendChild(ins1);
        spcHost.appendChild(ins2);
        const spcDeadline = Date.now() + 4000;
        while (Date.now() < spcDeadline) {
          if (ins1.querySelector('iframe') && ins2.querySelector('iframe')) break;
          await new Promise((r) => setTimeout(r, 120));
        }
        const spcMounted = Boolean(ins1.querySelector('iframe') && ins2.querySelector('iframe'));

        const clickRedirectUrl =
          (decision && (decision.clickRedirectUrl || (decision.trackers && decision.trackers.click && `${decision.trackers.click}&redirect=1`))) || '';
        return {
          filled,
          hasIframe: Boolean(slot.querySelector('iframe')),
          spcMounted,
          pbStatus,
          vastStatus,
          clickRedirectUrl,
        };
      },
      {
        ep: proxyOrigin,
        siteId: args.siteId,
        zoneId: args.zoneId,
        vastSiteId: args.vastSiteId,
        vastZoneId: args.vastZoneId,
        brandId: args.brandId,
        publisherId: args.publisherId,
        offlineFixture: args.offlineFixture,
      },
    );

    // Follow real click redirect through proxy (without auto-following) to inspect 302 Location header!
    // Also hit non-redirect click endpoint to verify JSON landing_url has zero unexpanded macros.
    let clickRedirectStatus = 0;
    let clickJsonStatus = 0;
    if (webRes.clickRedirectUrl) {
      const clickResp = await nativeFetch(webRes.clickRedirectUrl, {
        method: 'GET',
        headers: args.brandId ? { 'X-AdsOS-Brand-ID': args.brandId } : {},
      });
      clickRedirectStatus = clickResp.status;
      const nonRedirUrl = webRes.clickRedirectUrl.replace(/([?&])redirect=1(&?)/, (_, p1, p2) => (p2 ? p1 : ''));
      if (nonRedirUrl !== webRes.clickRedirectUrl) {
        const clickJsonResp = await nativeFetch(nonRedirUrl, {
          method: 'GET',
          headers: args.brandId ? { 'X-AdsOS-Brand-ID': args.brandId } : {},
        });
        clickJsonStatus = clickJsonResp.status;
      }
    }

    assert.equal(webRes.filled, true, 'Web SDK adsos.js expected 200 fill through proxy');
    assert.equal(webRes.hasIframe, true, 'Web SDK SafeFrame iframe not mounted');
    assert.equal(webRes.spcMounted, true, 'Revive <ins class="adsos-slot"> Auto-SPC iframes not mounted through proxy');
    assert.equal(webRes.pbStatus, 200, `Prebid expected 200, got ${webRes.pbStatus}`);
    assert.equal(webRes.vastStatus, 200, `VAST expected 200, got ${webRes.vastStatus}`);
    assert.ok(clickRedirectStatus === 302 || clickRedirectStatus === 200, `Click redirect unexpected status ${clickRedirectStatus}`);
    assert.equal(pageErrors.length, 0, `Web SDK page errors: ${pageErrors.join('; ')}`);

    record('websdk_playwright_through_proxy', true, {
      probe_ready: probeReady,
      filled: webRes.filled,
      safeframe: webRes.hasIframe,
      revive_ins_spc: webRes.spcMounted,
      prebid_status: webRes.pbStatus,
      vast_status: webRes.vastStatus,
      click_redirect_status: clickRedirectStatus,
      click_json_status: clickJsonStatus,
      page_errors: pageErrors.length,
    });
  } catch (err) {
    record('websdk_playwright_through_proxy', false, { error: String(err.message || err) });
  } finally {
    await browser.close();
  }
}

async function main() {
  const args = parseArgs(process.argv);
  let fixture = null;
  let upstreamOrigin = args.liveDisplayOrigin;
  if (args.offlineFixture) {
    fixture = await startOfflineDisplayFixture();
    upstreamOrigin = fixture.origin;
  }

  const proxy = await startWireContractProxy({
    upstreamOrigin,
    upstreamCaFile: args.upstreamCa || undefined,
    rewriteOrigin: true,
  });

  const nativeFetch = createNativeNodeFetch(args.upstreamCa || undefined);
  const report = {
    schema_version: 'real-multi-sdk-live-runner/v1',
    mode: args.offlineFixture ? 'offline-fixture' : 'live-display',
    upstream_origin: upstreamOrigin,
    proxy_origin: proxy.proxyOrigin,
    site_id: args.siteId,
    zone_id: args.zoneId,
    vast_zone_id: args.vastZoneId,
    brand_id: args.brandId || 'default',
    timestamp: new Date().toISOString(),
    sdks: {},
    ok: true,
  };

  function record(name, ok, detail) {
    report.sdks[name] = { ok: Boolean(ok), ...detail };
    if (!ok) report.ok = false;
    console.log(`[${ok ? 'PASS' : 'FAIL'}] [multi-sdk] ${name}: ${JSON.stringify(detail)}`);
  }

  try {
    // Explicit budget-lease preflight warmup before asserting 200 fills
    const warm = await warmBudgetLease(nativeFetch, proxy.proxyOrigin, args);
    report.budget_warmup = warm;
    // Reset proxy counters only? NO — keep warmup transactions audited too so nothing escapes inspection!

    await runWebSdkInPlaywrightThroughProxy(proxy, nativeFetch, args, record);
    await runMiniProgramRealSdks(proxy.proxyOrigin, nativeFetch, args, record);
    await runOfferwallRealSdk(proxy.proxyOrigin, nativeFetch, args, record);
    await runUniAppRealSdk(proxy.proxyOrigin, nativeFetch, args, record);
    await runReactNativeRealSdk(proxy.proxyOrigin, nativeFetch, args, record);
    await runCocosRealSdks(proxy.proxyOrigin, nativeFetch, args, record);
    await runCoppaAndLog01NegativeCheck(proxy.proxyOrigin, nativeFetch, args, record);

    const proxyReport = proxy.getReport();
    report.proxy_contract_diff = {
      ok: proxyReport.ok,
      total_requests: proxyReport.total_requests,
      unknown_client_fields: proxyReport.unknown_client_fields,
      unexpanded_macros: proxyReport.unexpanded_macros,
      leaked_internal_reasons: proxyReport.leaked_internal_reasons,
      pipl_consent_violations: proxyReport.pipl_consent_violations,
      server_5xx_errors: proxyReport.server_5xx_errors,
      routes_exercised: proxyReport.routes_exercised,
      violations: proxyReport.violations,
    };
    if (!proxyReport.ok) {
      report.ok = false;
      console.error('[FAIL] Wire-contract proxy violations:', JSON.stringify(proxyReport.violations, null, 2));
    } else {
      console.log(
        `[PASS] [wire-proxy] requests=${proxyReport.total_requests} unknown_client_fields=0 unexpanded_macros=0 leaked_internal_reasons=0 pipl_consent_violations=0`,
      );
    }

    if (args.proxyReportOut) {
      proxy.writeReport(args.proxyReportOut);
    }
    fs.mkdirSync(path.dirname(path.resolve(args.reportOut)), { recursive: true });
    fs.writeFileSync(args.reportOut, JSON.stringify(report, null, 2) + '\n', 'utf8');
    console.log(`Wrote real multi-SDK live report to ${args.reportOut}`);

    if (!report.ok) {
      const failedSdks = Object.entries(report.sdks)
        .filter(([, v]) => !v.ok)
        .map(([k]) => k);
      throw new Error(
        `Real Multi-SDK Live Runner failed (sdks=[${failedSdks.join(',')}], proxy_ok=${proxyReport.ok}, ` +
          `unknown_fields=${proxyReport.unknown_client_fields}, unexpanded_macros=${proxyReport.unexpanded_macros}, ` +
          `leaked_reasons=${proxyReport.leaked_internal_reasons}, pipl_violations=${proxyReport.pipl_consent_violations})`,
      );
    }
  } finally {
    await proxy.close();
    if (fixture) await new Promise((resolve) => fixture.srv.close(resolve));
  }
}

main().catch((err) => {
  console.error('FAIL:', err);
  process.exit(1);
});
