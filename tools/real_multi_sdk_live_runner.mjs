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
import zlib from 'node:zlib';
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
    expectCdnOrigin: '',
    expectClickOrigin: '',
    siteId: 'site_e2e',
    zoneId: 'zone_e2e',
    vastZoneId: '',
    vastSiteId: '',
    offerwallZoneId: '',
    offerwallSiteId: '',
    rewardedZoneId: '',
    rewardedSiteId: '',
    interstitialZoneId: '',
    interstitialSiteId: '',
    brandId: '',
    publisherId: '',
    publisherIdExplicit: false,
    browser: 'chromium',
    channel: '',
    skipBrowser: false,
    allowPartialSkipBrowser: false,
    offlineFixture: false,
    screenshotsDir: '',
    reportOut: 'real-multi-sdk-live-report.json',
    proxyReportOut: '',
    auditNativePng: '',
    specJson: '',
    mergeWireReport: '',
    selfTestPixelGate: false,
    selfTestM03: false,
  };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--audit-native-png' && argv[i + 1]) out.auditNativePng = argv[++i].trim();
    else if (a === '--spec-json' && argv[i + 1]) out.specJson = argv[++i];
    else if (a === '--merge-wire-report' && argv[i + 1]) out.mergeWireReport = argv[++i].trim();
    else if (a === '--self-test-pixel-gate') out.selfTestPixelGate = true;
    else if (a === '--self-test-m03') out.selfTestM03 = true;
    else if (a === '--live-display-origin' && argv[i + 1]) out.liveDisplayOrigin = argv[++i].replace(/\/+$/, '');
    else if (a === '--live-probe-url' && argv[i + 1]) out.liveProbeUrl = argv[++i].trim();
    else if (a === '--upstream-ca' && argv[i + 1]) out.upstreamCa = argv[++i].trim();
    else if (a === '--expect-cdn-origin' && argv[i + 1]) out.expectCdnOrigin = argv[++i].replace(/\/+$/, '');
    else if (a === '--expect-click-origin' && argv[i + 1]) out.expectClickOrigin = argv[++i].replace(/\/+$/, '');
    else if (a === '--site-id' && argv[i + 1]) out.siteId = argv[++i].trim();
    else if (a === '--zone-id' && argv[i + 1]) out.zoneId = argv[++i].trim();
    else if (a === '--vast-zone-id' && argv[i + 1]) out.vastZoneId = argv[++i].trim();
    else if (a === '--vast-site-id' && argv[i + 1]) out.vastSiteId = argv[++i].trim();
    else if (a === '--offerwall-zone-id' && argv[i + 1]) out.offerwallZoneId = argv[++i].trim();
    else if (a === '--offerwall-site-id' && argv[i + 1]) out.offerwallSiteId = argv[++i].trim();
    else if (a === '--rewarded-zone-id' && argv[i + 1]) out.rewardedZoneId = argv[++i].trim();
    else if (a === '--rewarded-site-id' && argv[i + 1]) out.rewardedSiteId = argv[++i].trim();
    else if (a === '--interstitial-zone-id' && argv[i + 1]) out.interstitialZoneId = argv[++i].trim();
    else if (a === '--interstitial-site-id' && argv[i + 1]) out.interstitialSiteId = argv[++i].trim();
    else if (a === '--brand-id' && argv[i + 1]) out.brandId = argv[++i].trim();
    else if (a === '--publisher-id' && argv[i + 1]) {
      out.publisherId = argv[++i].trim();
      out.publisherIdExplicit = true;
    } else if (a === '--browser' && argv[i + 1]) out.browser = argv[++i].toLowerCase();
    else if (a === '--channel' && argv[i + 1]) out.channel = argv[++i].trim();
    else if (a === '--skip-browser') out.skipBrowser = true;
    else if (a === '--allow-partial-skip-browser') out.allowPartialSkipBrowser = true;
    else if (a === '--offline-fixture') out.offlineFixture = true;
    else if (a === '--screenshots-dir' && argv[i + 1]) out.screenshotsDir = argv[++i].trim();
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
  if (!out.interstitialZoneId) out.interstitialZoneId = out.zoneId;
  if (!out.interstitialSiteId && out.interstitialZoneId === out.zoneId) out.interstitialSiteId = out.siteId;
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
function buildRichFixturePng(width = 300, height = 250) {
  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    crcTable[n] = c >>> 0;
  }
  const crc32 = (buf) => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const t = Buffer.from(type, 'ascii');
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
    return Buffer.concat([len, t, data, crc]);
  };
  const raw = Buffer.alloc(height * (1 + width * 4));
  for (let y = 0; y < height; y++) {
    const rowOff = y * (1 + width * 4);
    raw[rowOff] = 0;
    const ty = y / Math.max(1, height - 1);
    for (let x = 0; x < width; x++) {
      const tx = x / Math.max(1, width - 1);
      let r = Math.round(15 + tx * 28);
      let g = Math.round(23 + ty * 95);
      let b = Math.round(62 + tx * 115 + ty * 45);
      // Geometric commercial accent ribbon & highlight badge
      if (y >= Math.floor(height * 0.14) && y <= Math.floor(height * 0.34) && x >= 16 && x <= width - 16) {
        r = 14; g = 165; b = 233;
      }
      if (y >= Math.floor(height * 0.62) && y <= Math.floor(height * 0.84) && x >= 24 && x <= Math.floor(width * 0.56)) {
        r = 250; g = 204; b = 21;
      }
      const p = rowOff + 1 + x * 4;
      raw[p] = r; raw[p + 1] = g; raw[p + 2] = b; raw[p + 3] = 255;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function startOfflineDisplayFixture() {
  const cachedCommercial = '/tmp/adsos41_commercial_materials_v2/aurora_300x250.png';
  const cachedBanner320x50 = '/tmp/adsos41_commercial_materials_v2/nova_320x50.png';
  const cachedIcon = '/tmp/adsos41_commercial_materials_v2/icon_aurora.png';
  const RICH_AD_PNG = fs.existsSync(cachedCommercial)
    ? fs.readFileSync(cachedCommercial)
    : buildRichFixturePng(300, 250);
  const RICH_AD_320X50_PNG = fs.existsSync(cachedBanner320x50)
    ? fs.readFileSync(cachedBanner320x50)
    : buildRichFixturePng(320, 50);
  const RICH_ICON_PNG = fs.existsSync(cachedIcon)
    ? fs.readFileSync(cachedIcon)
    : buildRichFixturePng(96, 96);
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
      res.end(RICH_AD_PNG);
      return;
    }

    if (req.method === 'GET' && p === '/assets/ad_320x50.png') {
      res.writeHead(200, { 'Content-Type': 'image/png' });
      res.end(RICH_AD_320X50_PNG);
      return;
    }

    if (req.method === 'GET' && p === '/assets/icon.png') {
      res.writeHead(200, { 'Content-Type': 'image/png' });
      res.end(RICH_ICON_PNG);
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
            iconUrl: `${base}/assets/icon.png`,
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

async function runMiniProgramRealSdks(proxyOrigin, nativeFetch, args, record, capturedDecisions) {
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
      if (capturedDecisions) capturedDecisions[sp.name] = res.body.decision;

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
      let piplPrivacyMode = '';
      if (piplDenied.status === 200 && piplDenied.body?.decision && !piplDenied.body.decision.passback) {
        piplPrivacyMode = String(piplDenied.body.decision?.compliance?.privacy_mode || '');
        assert.equal(
          piplPrivacyMode,
          'contextual_only',
          `${sp.name} PIPL denied HTTP 200 must enforce compliance.privacy_mode=contextual_only, got ${JSON.stringify(piplPrivacyMode)}`,
        );
        await cli.releaseOnNoRender(piplDenied.body.decision, 'pipl_test_cleanup');
      }

      record(sp.name, true, {
        fill_status: res.status,
        imp_status: imp.status,
        click_status: clk.status,
        feedback_status: fb.status,
        cmp_status: cmp.status,
        pipl_denied_status: piplDenied.status,
        pipl_privacy_mode: piplPrivacyMode || (piplDenied.status === 204 ? 'no_fill' : 'passback'),
      });
    } catch (err) {
      record(sp.name, false, { error: String(err.message || err) });
    } finally {
      if (prevGlobal === undefined) delete globalThis[sp.globalKey];
      else globalThis[sp.globalKey] = prevGlobal;
    }
  }
}

async function runOfferwallRealSdk(proxyOrigin, nativeFetch, args, record, capturedDecisions) {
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
    if (capturedDecisions && offer.body?.decision) capturedDecisions.offerwall = offer.body.decision;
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

async function runUniAppRealSdk(proxyOrigin, nativeFetch, args, record, capturedDecisions) {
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
    if (capturedDecisions && res.decision) capturedDecisions.uni_app = res.decision;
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
    if (resRel.filled && resRel.decision && !resRel.decision.passback) {
      const uniPiplMode = String(resRel.decision?.compliance?.privacy_mode || '');
      assert.equal(
        uniPiplMode,
        'contextual_only',
        `uni-app PIPL denied HTTP 200 must enforce compliance.privacy_mode=contextual_only, got ${JSON.stringify(uniPiplMode)}`,
      );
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

async function runReactNativeRealSdk(proxyOrigin, nativeFetch, args, record, capturedDecisions) {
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
    if (capturedDecisions && res.decision) capturedDecisions.react_native = res.decision;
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

async function runCocosRealSdks(proxyOrigin, nativeFetch, args, record, capturedDecisions) {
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
    if (capturedDecisions && res.decision) capturedDecisions.cocos = res.decision;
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
    const interZone = args.interstitialZoneId || args.zoneId;
    const interSite = args.interstitialSiteId || (interZone === args.zoneId ? args.siteId : '');
    const inter = await retryOnColdLease(
      () =>
        adapter.requestInterstitialAd({
          siteId: interSite,
          zoneId: interZone,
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
    // M03: Skipping browser checks MUST NEVER count as PASS (record explicit SKIP with passed=false)!
    record('websdk_playwright_through_proxy', false, { status: 'SKIP', skipped: true });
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
      <div id="web-slot" style="width:320px;height:250px;position:relative"></div>
      <div id="spc-host" style="display:flex;gap:8px;margin-top:8px"></div>
      <div id="verify-slot" style="width:300px;height:250px;background:#cbd5e1"></div>
      <video id="web-vast" width="320" height="180" muted playsinline></video>
    </body></html>`,
  );
  const browser = await browserType.launch({ headless: true, ...(args.channel ? { channel: args.channel } : {}) });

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

        // 3. Real adsosBidAdapter.js Prebid request through proxy (support both 300x250 and 320x50 mobile zones)
        const pbReq = window.adsosPrebidAdapter.buildRequests(
          [{ bidId: 'pb_real_1', params: { endpoint: ep, brandId, siteId, zoneId, currency: 'USD' }, mediaTypes: { banner: { sizes: [[300, 250], [320, 50]] } } }],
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
        ins1.style.cssText = 'display:inline-block;width:320px;min-height:50px;';
        ins1.setAttribute('data-adsos-endpoint', ep);
        if (brandId) ins1.setAttribute('data-adsos-brand', brandId);
        ins1.setAttribute('data-adsos-site', siteId);
        ins1.setAttribute('data-adsos-zone', zoneId);
        const ins2 = document.createElement('ins');
        ins2.className = 'adsos-slot';
        ins2.style.cssText = 'display:inline-block;width:320px;min-height:50px;';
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
    if (args.expectClickOrigin && webRes.clickRedirectUrl) {
      assert.ok(
        webRes.clickRedirectUrl.startsWith(`${args.expectClickOrigin}/`),
        `Web SDK clickRedirectUrl expected origin ${args.expectClickOrigin}, got ${webRes.clickRedirectUrl}`,
      );
    }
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

function decodePngRgb(pngBuf) {
  if (!Buffer.isBuffer(pngBuf) || pngBuf.length < 33) return null;
  let off = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 8;
  let colorType = 6;
  const idats = [];
  while (off + 8 <= pngBuf.length) {
    const len = pngBuf.readUInt32BE(off);
    const type = pngBuf.subarray(off + 4, off + 8).toString('ascii');
    const data = pngBuf.subarray(off + 8, off + 8 + len);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
    } else if (type === 'IDAT') {
      idats.push(data);
    } else if (type === 'IEND') {
      break;
    }
    off += 12 + len;
  }
  const bpp = colorType === 6 ? 4 : colorType === 2 ? 3 : 0;
  if (!width || !height || bitDepth !== 8 || !bpp || !idats.length) return null;
  const raw = zlib.inflateSync(Buffer.concat(idats));
  const stride = width * bpp;
  const prev = Buffer.alloc(stride);
  const curr = Buffer.alloc(stride);
  const rgb = Buffer.alloc(width * height * 3);
  const paeth = (a, b, c) => {
    const p = a + b - c;
    const pa = Math.abs(p - a);
    const pb = Math.abs(p - b);
    const pc = Math.abs(p - c);
    return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
  };
  for (let y = 0; y < height; y++) {
    const rowOff = y * (stride + 1);
    const filter = raw[rowOff];
    for (let x = 0; x < stride; x++) {
      const f = raw[rowOff + 1 + x];
      const a = x >= bpp ? curr[x - bpp] : 0;
      const b = prev[x];
      const c = x >= bpp ? prev[x - bpp] : 0;
      if (filter === 0) curr[x] = f;
      else if (filter === 1) curr[x] = (f + a) & 0xff;
      else if (filter === 2) curr[x] = (f + b) & 0xff;
      else if (filter === 3) curr[x] = (f + ((a + b) >> 1)) & 0xff;
      else if (filter === 4) curr[x] = (f + paeth(a, b, c)) & 0xff;
    }
    let dstOff = y * width * 3;
    for (let px = 0; px < width; px++) {
      const srcOff = px * bpp;
      if (bpp === 4) {
        const alpha = curr[srcOff + 3] / 255;
        rgb[dstOff++] = Math.round(curr[srcOff] * alpha + 255 * (1 - alpha));
        rgb[dstOff++] = Math.round(curr[srcOff + 1] * alpha + 255 * (1 - alpha));
        rgb[dstOff++] = Math.round(curr[srcOff + 2] * alpha + 255 * (1 - alpha));
      } else {
        rgb[dstOff++] = curr[srcOff];
        rgb[dstOff++] = curr[srcOff + 1];
        rgb[dstOff++] = curr[srcOff + 2];
      }
    }
    curr.copy(prev);
  }
  return { width, height, rgb };
}

function analyzePngRect(img, box) {
  const x1 = Math.max(0, Math.min(img.width - 1, Math.floor(box[0])));
  const y1 = Math.max(0, Math.min(img.height - 1, Math.floor(box[1])));
  const x2 = Math.max(x1 + 1, Math.min(img.width, Math.floor(box[2])));
  const y2 = Math.max(y1 + 1, Math.min(img.height, Math.floor(box[3])));
  const w = x2 - x1;
  const h = y2 - y1;
  const total = w * h;
  const buckets = new Uint32Array(4096);
  let sum = 0;
  let sumSq = 0;
  for (let y = y1; y < y2; y++) {
    let rowBase = (y * img.width + x1) * 3;
    for (let x = 0; x < w; x++) {
      const r = img.rgb[rowBase];
      const g = img.rgb[rowBase + 1];
      const b = img.rgb[rowBase + 2];
      rowBase += 3;
      const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      sum += lum;
      sumSq += lum * lum;
      buckets[((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4)]++;
    }
  }
  let distinct = 0;
  let maxBucketCount = 0;
  let bgIdx = 0;
  for (let i = 0; i < 4096; i++) {
    const c = buckets[i];
    if (c > 0) {
      distinct++;
      if (c > maxBucketCount) {
        maxBucketCount = c;
        bgIdx = i;
      }
    }
  }
  const bgR = (bgIdx >> 8) & 0xf;
  const bgG = (bgIdx >> 4) & 0xf;
  const bgB = bgIdx & 0xf;
  let fgCols = 0;
  let multiTransCols = 0;
  for (let x = x1; x < x2; x++) {
    let prevFg = false;
    let trans = 0;
    let hasFg = false;
    for (let y = y1; y < y2; y++) {
      const off = (y * img.width + x) * 3;
      const dr = Math.abs((img.rgb[off] >> 4) - bgR);
      const dg = Math.abs((img.rgb[off + 1] >> 4) - bgG);
      const db = Math.abs((img.rgb[off + 2] >> 4) - bgB);
      const isFg = dr + dg + db >= 3;
      if (isFg) hasFg = true;
      if (isFg !== prevFg) {
        trans++;
        prevFg = isFg;
      }
    }
    if (hasFg) {
      fgCols++;
      if (trans >= 4) multiTransCols++;
    }
  }
  const mean = sum / Math.max(1, total);
  const stddev = Number(Math.sqrt(Math.max(0, sumSq / Math.max(1, total) - mean * mean)).toFixed(2));
  return {
    rect: [x1, y1, x2, y2],
    stddev,
    quantized_colors: distinct,
    dominant_color_ratio: Number((maxBucketCount / Math.max(1, total)).toFixed(3)),
    fg_columns: fgCols,
    glyph_complexity: Number((multiTransCols / Math.max(1, fgCols)).toFixed(3)),
  };
}

function auditNativeHostPng(pngPath, spec) {
  const failures = [];
  if (!pngPath || !fs.existsSync(pngPath)) {
    return { ok: false, png_path: pngPath, failures: ['png_file_missing'] };
  }
  const buf = fs.readFileSync(pngPath);
  const img = decodePngRgb(buf);
  if (!img) {
    return { ok: false, png_path: pngPath, failures: ['png_decode_failed'] };
  }
  if (spec.expect_width && img.width !== spec.expect_width) {
    failures.push(`width_mismatch:${img.width}!=${spec.expect_width}`);
  }
  if (spec.expect_height && img.height !== spec.expect_height) {
    failures.push(`height_mismatch:${img.height}!=${spec.expect_height}`);
  }
  const full = analyzePngRect(img, [0, 0, img.width, img.height]);
  if (full.stddev < (spec.min_full_stddev || 15)) {
    failures.push(`full_screen_blank_or_low_variance:stddev=${full.stddev}`);
  }
  if (full.quantized_colors < (spec.min_full_colors || 24)) {
    failures.push(`full_screen_low_color_diversity:colors=${full.quantized_colors}`);
  }
  const textAudits = {};
  for (const tr of spec.text_regions || []) {
    const m = analyzePngRect(img, tr.rect);
    const minSd = tr.min_stddev ?? 8;
    const minGc = tr.min_glyph_complexity ?? 0.06;
    const trFails = [];
    if (m.stddev < minSd || m.fg_columns < (tr.min_fg_columns ?? 20)) {
      trFails.push(`missing_text:${tr.name}(stddev=${m.stddev},fg_cols=${m.fg_columns})`);
    } else if (m.glyph_complexity < minGc) {
      trFails.push(`tofu_block_glyphs_detected:${tr.name}(glyph_complexity=${m.glyph_complexity}<${minGc})`);
    }
    textAudits[tr.name] = { ok: trFails.length === 0, ...m, failures: trFails };
    failures.push(...trFails);
  }
  const slotAudits = {};
  for (const sl of spec.creative_slots || []) {
    const interior = analyzePngRect(img, sl.interior_rect);
    const pill = sl.pill_rect ? analyzePngRect(img, sl.pill_rect) : null;
    const minSd = sl.min_stddev ?? 10;
    const minCol = sl.min_colors ?? 12;
    const maxDom = sl.max_dominant_ratio ?? 0.85;
    const slFails = [];
    const orphanPill = Boolean(
      pill && pill.stddev >= 15 && (interior.stddev < minSd || interior.dominant_color_ratio > maxDom),
    );
    if (orphanPill) {
      slFails.push(`orphan_compliance_pill_on_unpainted_slot:${sl.name}(pill_sd=${pill.stddev},interior_sd=${interior.stddev},dom=${interior.dominant_color_ratio})`);
    }
    if (interior.stddev < minSd) {
      slFails.push(`creative_slot_unpainted_low_stddev:${sl.name}(stddev=${interior.stddev}<${minSd})`);
    }
    if (interior.quantized_colors < minCol) {
      slFails.push(`creative_slot_flat_placeholder:${sl.name}(colors=${interior.quantized_colors}<${minCol})`);
    }
    if (interior.dominant_color_ratio > maxDom) {
      slFails.push(`creative_slot_broken_or_empty_bg:${sl.name}(dominant_ratio=${interior.dominant_color_ratio}>${maxDom})`);
    }
    slotAudits[sl.name] = {
      ok: slFails.length === 0,
      orphan_pill_detected: orphanPill,
      interior,
      ...(pill ? { pill } : {}),
      failures: slFails,
    };
    failures.push(...slFails);
  }
  return {
    ok: failures.length === 0,
    platform: spec.platform || 'native',
    render_engine_class: spec.render_engine_class || 'unspecified',
    ...(spec.render_engine_detail ? { render_engine_detail: spec.render_engine_detail } : {}),
    png_path: path.basename(pngPath),
    png_bytes: buf.length,
    width: img.width,
    height: img.height,
    full_screen: full,
    text_regions: textAudits,
    creative_slots: slotAudits,
    failures,
  };
}

function runPixelGateSelfTest() {
  // 1. Rich synthetic creative must PASS
  const richPng = buildRichFixturePng(320, 100);
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'adsos4-pxgate-'));
  try {
    const richPath = path.join(tmpDir, 'rich.png');
    fs.writeFileSync(richPath, richPng);
    const passRes = auditNativeHostPng(richPath, {
      platform: 'selftest_pass',
      expect_width: 320,
      expect_height: 100,
      min_full_stddev: 12,
      min_full_colors: 12,
      creative_slots: [{ name: 'banner', interior_rect: [8, 8, 312, 92], min_stddev: 12, min_colors: 12, max_dominant_ratio: 0.85 }],
    });
    assert.equal(passRes.ok, true, `expected rich PNG to pass: ${JSON.stringify(passRes.failures)}`);

    // 2. Blank / flat PNG must FAIL CLOSED
    const flatBuf = (() => {
      const w = 200, h = 100;
      const raw = Buffer.alloc(h * (1 + w * 4), 250);
      for (let y = 0; y < h; y++) raw[y * (1 + w * 4)] = 0;
      const crcTable = new Uint32Array(256);
      for (let n = 0; n < 256; n++) {
        let c = n;
        for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
        crcTable[n] = c >>> 0;
      }
      const crc32 = (b) => {
        let c = 0xffffffff;
        for (let i = 0; i < b.length; i++) c = crcTable[(c ^ b[i]) & 0xff] ^ (c >>> 8);
        return (c ^ 0xffffffff) >>> 0;
      };
      const ch = (t, d) => {
        const l = Buffer.alloc(4); l.writeUInt32BE(d.length, 0);
        const tb = Buffer.from(t, 'ascii');
        const cr = Buffer.alloc(4); cr.writeUInt32BE(crc32(Buffer.concat([tb, d])), 0);
        return Buffer.concat([l, tb, d, cr]);
      };
      const ih = Buffer.alloc(13); ih.writeUInt32BE(w, 0); ih.writeUInt32BE(h, 4); ih[8] = 8; ih[9] = 6;
      return Buffer.concat([Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]), ch('IHDR', ih), ch('IDAT', zlib.deflateSync(raw)), ch('IEND', Buffer.alloc(0))]);
    })();
    const flatPath = path.join(tmpDir, 'flat.png');
    fs.writeFileSync(flatPath, flatBuf);
    const failRes = auditNativeHostPng(flatPath, {
      platform: 'selftest_fail',
      creative_slots: [{ name: 'banner', interior_rect: [5, 5, 195, 95] }],
    });
    assert.equal(failRes.ok, false, 'expected blank PNG to fail closed');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
  console.log('SELF-TEST PASS: auditNativeHostPng fail-closed pixel/slot/orphan-pill/tofu gate');
}

function pngLumaStddev(pngBuf) {
  const img = decodePngRgb(pngBuf);
  if (!img) return 0;
  return analyzePngRect(img, [0, 0, img.width, img.height]).stddev;
}

function escapeHtmlBasic(s) {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * M03 fail-closed decision selector for host UI rendering:
 * - In live mode (`!offlineFixture`), NEVER silently fall back to `wechat_miniprogram`, another SDK's
 *   decision, or hardcoded fake creative/compliance/tracker stubs! Throw an explicit Error if
 *   `capturedDecisions[k]` is missing or lacks required server fields (`title`, `imageUrl`, `compliance`, `trackers`).
 * - Offline fixture defaults are permitted ONLY when `offlineFixture === true`.
 */
function selectDecisionForHostUi(k, capturedDecisions, { offlineFixture = false, proxyOrigin = '' } = {}) {
  const fallbackImg = `${proxyOrigin}/assets/ad.png`;
  const fallbackIcon = `${proxyOrigin}/assets/icon.png`;

  if (!offlineFixture) {
    const d = capturedDecisions && capturedDecisions[k];
    if (!d || typeof d !== 'object') {
      throw new Error(`M03 fail-closed: missing live server decision for SDK host UI key '${k}' (silent fallback forbidden in live mode)`);
    }
    const missingFields = [];
    if (typeof d.title !== 'string' || !d.title.trim()) missingFields.push('title');
    if (typeof d.imageUrl !== 'string' || !d.imageUrl.trim()) missingFields.push('imageUrl');
    if (!d.compliance || typeof d.compliance !== 'object') missingFields.push('compliance');
    if (!d.trackers || typeof d.trackers !== 'object' || (!d.trackers.impression && !d.trackers.click)) {
      missingFields.push('trackers');
    }
    if (missingFields.length > 0) {
      throw new Error(
        `M03 fail-closed: live server decision for '${k}' missing required fields [${missingFields.join(', ')}] (hardcoded creative/tracker fallback forbidden)`,
      );
    }
    const hasDistinctIcon = Boolean(d.iconUrl && d.iconUrl !== d.imageUrl);
    return {
      requestId: d.requestId || '',
      title: d.title,
      body: d.body || '',
      cta: d.cta || '',
      sponsor: d.sponsor || '',
      imageUrl: d.imageUrl,
      iconUrl: hasDistinctIcon ? d.iconUrl : '',
      hasDistinctIcon,
      promoCode: d.promoCode || '',
      rewardPolicy: d.rewardPolicy || {},
      zoneControls: d.zoneControls || { themeMode: 'light', borderRadiusPx: 12 },
      style: d.style || {},
      width: d.width || 300,
      height: d.height || 250,
      landingUrl: d.resolvedLandingUrl || d.landingUrl || '',
      compliance: d.compliance,
      trackers: d.trackers,
    };
  }

  const d = (capturedDecisions && (capturedDecisions[k] || capturedDecisions.wechat_miniprogram || Object.values(capturedDecisions)[0])) || {};
  const hasDistinctIcon = Boolean(d.iconUrl && d.iconUrl !== d.imageUrl);
  return {
    requestId: d.requestId || `req_ui_${k}`,
    title: d.title || 'Aurora ANC Pro Studio Headphones',
    body: d.body || '45dB adaptive noise cancellation, 48-hour battery, spatial DAC.',
    cta: d.cta || 'Shop Now',
    sponsor: d.sponsor || 'Aurora Audio',
    imageUrl: d.imageUrl || fallbackImg,
    iconUrl: hasDistinctIcon ? d.iconUrl : fallbackIcon,
    hasDistinctIcon: true,
    promoCode: d.promoCode || 'AURORA20',
    rewardPolicy: d.rewardPolicy || { rewardItem: 'Gems', rewardAmount: 500, verifyMode: 'client_timer' },
    zoneControls: d.zoneControls || { themeMode: 'light', borderRadiusPx: 12 },
    style: d.style || {},
    width: d.width || 300,
    height: d.height || 250,
    landingUrl: d.resolvedLandingUrl || d.landingUrl || 'https://advertiser.example.test/offer',
    compliance: d.compliance || { ad_label_required: true, ad_label_text: '广告', one_click_close_required: true },
    trackers: d.trackers || {
      impression: `${proxyOrigin}/v1/imp?rid=ui`,
      viewability: `${proxyOrigin}/v1/view?rid=ui`,
      click: `${proxyOrigin}/v1/click?rid=ui`,
    },
  };
}

function runM03FailClosedSelfTest() {
  // 1. Live mode MUST throw when target SDK decision is missing (even if wechat_miniprogram exists!)
  let missingThrew = false;
  try {
    selectDecisionForHostUi(
      'douyin_miniprogram',
      {
        wechat_miniprogram: {
          title: 'Real Ad',
          imageUrl: 'https://cdn.example.test/ad.png',
          compliance: { ad_label_required: true },
          trackers: { impression: 'https://disp.example.test/imp' },
        },
      },
      { offlineFixture: false, proxyOrigin: 'http://127.0.0.1:18080' },
    );
  } catch (err) {
    missingThrew = String(err.message || err).includes('missing live server decision');
  }
  assert.equal(missingThrew, true, 'M03 expected live mode to reject missing decision without fallback to wechat_miniprogram');

  // 2. Live mode MUST throw when required server fields (title/imageUrl/compliance/trackers) are missing
  let incompleteThrew = false;
  try {
    selectDecisionForHostUi(
      'offerwall',
      { offerwall: { title: 'Only Title' } },
      { offlineFixture: false, proxyOrigin: 'http://127.0.0.1:18080' },
    );
  } catch (err) {
    incompleteThrew = String(err.message || err).includes('missing required fields');
  }
  assert.equal(incompleteThrew, true, 'M03 expected live mode to reject incomplete decision without hardcoded fallback');

  // 3. Complete live decision MUST pass without substituting stub title/image
  const okLive = selectDecisionForHostUi(
    'offerwall',
    {
      offerwall: {
        requestId: 'req_live_1',
        title: 'Live Offer Title',
        imageUrl: 'https://cdn.example.test/live.png',
        compliance: { ad_label_required: true, ad_label_text: 'Ad' },
        trackers: { impression: 'https://disp.example.test/v1/imp?rid=1' },
      },
    },
    { offlineFixture: false, proxyOrigin: 'http://127.0.0.1:18080' },
  );
  assert.equal(okLive.title, 'Live Offer Title');
  assert.equal(okLive.imageUrl, 'https://cdn.example.test/live.png');

  console.log('SELF-TEST PASS: real_multi_sdk_live_runner.mjs M03 fail-closed decision & skip-browser guards');
}

/**
 * Render Realistic Publisher Host UIs in Playwright (@2x) using the REAL decisions fetched
 * through `sdk_wire_contract_proxy.mjs` across Mini-Programs (WeChat/Alipay/Douyin), uni-app,
 * React Native, Cocos Creator Game HUD <canvas>, and Offerwall Task Hall.
 */
async function runRealisticMultiSdkHostUiChecks(proxy, args, capturedDecisions, record) {
  if (args.skipBrowser) {
    // M03: Skipping browser host UI checks MUST NEVER count as PASS!
    record('realistic_multi_sdk_host_uis', false, { status: 'SKIP', skipped: true });
    return;
  }
  const pw = await loadPlaywright();
  const browserType = pw[args.browser];
  if (!browserType) throw new Error(`Unsupported browser: ${args.browser}`);
  const shotDir = args.screenshotsDir;
  if (shotDir) fs.mkdirSync(shotDir, { recursive: true });

  const { renderOfferwallHtml } = require(path.join(sdksRoot, 'offerwall', 'index.js'));
  const uni = require(path.join(sdksRoot, 'uni-app', 'src', 'adsos.js'));
  const rn = await import(pathToFileURL(path.join(sdksRoot, 'react-native', 'src', 'index.ts')).href);
  const cocosCli = await import(pathToFileURL(path.join(sdksRoot, 'cocos-creator', 'src', 'AdsosClient.ts')).href);
  const cocosBanner = await import(pathToFileURL(path.join(sdksRoot, 'cocos-creator', 'src', 'AdsosBannerView.ts')).href);

  const pickDecision = (k) =>
    selectDecisionForHostUi(k, capturedDecisions, {
      offlineFixture: Boolean(args.offlineFixture),
      proxyOrigin: proxy.proxyOrigin,
    });

  const browser = await browserType.launch({ headless: true, ...(args.channel ? { channel: args.channel } : {}) });
  const results = {};
  try {
    // 1. WeChat / Alipay / Douyin Mini-Program Host Pages (390x844 @2x)
    for (const mp of [
      { id: 'wechat', title: '微信 · 科技早报小程序', cssFile: 'adsos-ad.wxss', key: 'wechat_miniprogram', tabBg: '#f7f7f7', accent: '#07c160' },
      { id: 'alipay', title: '支付宝 · 生活精选小程序', cssFile: 'adsos-ad.acss', key: 'alipay_miniprogram', tabBg: '#ffffff', accent: '#1677ff' },
      { id: 'douyin', title: '抖音 · 精选资讯小程序', cssFile: 'adsos-ad.ttss', key: 'douyin_miniprogram', tabBg: '#ffffff', accent: '#fe2c55' },
    ]) {
      const dec = pickDecision(mp.key);
      const rawW = Number(dec.width) > 0 ? Number(dec.width) : 300;
      const rawH = Number(dec.height) > 0 ? Number(dec.height) : 250;
      const slotW = Math.min(350, rawW);
      const slotH = Math.max(48, Math.round(slotW * (rawH / rawW)));
      const isCompactSlot = slotH <= 90;
      const pillLabel = isCompactSlot ? 'ⓘ' : '广告 · ⓘ';
      const pillPad = isCompactSlot ? '1px 5px' : '2px 8px';
      const monogram = String(dec.sponsor || dec.title || 'AD').replace(/[^A-Za-z0-9\u4e00-\u9fa5]/g, '').slice(0, 2).toUpperCase() || 'AD';
      const avatarHtml = dec.hasDistinctIcon && dec.iconUrl
        ? `<img src="${escapeHtmlBasic(dec.iconUrl)}" style="width:56px;height:56px;border-radius:12px;object-fit:contain;background:#0f172a;flex-shrink:0" alt="icon"/>`
        : `<div style="width:56px;height:56px;border-radius:12px;background:linear-gradient(135deg,#1e293b,#334155);color:#f8fafc;display:flex;align-items:center;justify-content:center;font-size:18px;font-weight:800;flex-shrink:0">${escapeHtmlBasic(monogram)}</div>`;
      const mpMod = require(path.join(sdksRoot, 'miniprogram', mp.id, 'index.js'));
      const rawCss = fs.readFileSync(path.join(sdksRoot, 'miniprogram', mp.id, 'components', 'adsos-ad', mp.cssFile), 'utf8')
        .replace(/(\d+(?:\.\d+)?)rpx/g, (_, n) => `${(Number(n) / 2).toFixed(1)}px`);
      const styleVars = mpMod.buildStyleVarString ? mpMod.buildStyleVarString(dec.style, dec.zoneControls) : '';
      const route = `/__runner/host-mp-${mp.id}.html`;
      proxy.registerLocalPage(
        route,
        `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
        <style>
          *{box-sizing:border-box} body{margin:0;background:#f3f4f6;color:#111827;font-family:-apple-system,BlinkMacSystemFont,system-ui,sans-serif}
          .mp-nav{position:fixed;top:0;left:0;right:0;height:88px;padding:44px 16px 8px;background:#ffffff;border-bottom:1px solid #e5e7eb;display:flex;align-items:center;justify-content:space-between;z-index:30}
          .mp-capsule{width:87px;height:32px;border-radius:999px;border:1px solid #d1d5db;background:rgba(255,255,255,0.9);display:flex;align-items:center;justify-content:space-around;font-size:12px;font-weight:700}
          .mp-feed{padding:100px 14px 76px;display:flex;flex-direction:column;gap:14px}
          .article-card{background:#fff;border-radius:12px;padding:14px;box-shadow:0 1px 3px rgba(15,23,42,0.06)}
          .mp-tabbar{position:fixed;bottom:0;left:0;right:0;height:56px;background:${mp.tabBg};border-top:1px solid #e5e7eb;display:flex;align-items:center;justify-content:space-around;font-size:11px;font-weight:600;z-index:30}
          ${rawCss}
        </style></head><body>
          <header class="mp-nav" id="host-nav"><span style="font-weight:700;font-size:15px">${escapeHtmlBasic(mp.title)}</span><div class="mp-capsule" id="host-capsule">••• | ◎</div></header>
          <main class="mp-feed">
            <article class="article-card"><h3 style="margin:0 0 6px;font-size:15px">实时热点：开源多端渲染引擎性能跃升 2.4x</h3><p style="margin:0;font-size:13px;color:#4b5563;line-height:1.5">真实内容信息流卡片，验证广告不遮挡导航胶囊与底部导航栏。</p></article>
            <div id="mp-ad-slot" class="adsos-mp-wrap" style="position:relative;width:${slotW}px;height:${slotH}px;margin:0 auto;border-radius:${isCompactSlot ? 10 : 12}px;overflow:hidden;background:#0f172a;${escapeHtmlBasic(styleVars)}">
              <img src="${escapeHtmlBasic(dec.imageUrl)}" alt="ad" style="width:100%;height:100%;object-fit:contain;display:block"/>
              <div class="adsos-mp-corner-pill" title="广告" style="position:absolute;top:3px;right:3px;background:rgba(15,23,42,0.72);color:#f8fafc;border-radius:999px;padding:${pillPad};font-size:10px;font-weight:600;line-height:1.2">${pillLabel}</div>
            </div>
            <div class="article-card" style="display:flex;gap:12px;align-items:center;border:1px solid #e2e8f0">
              ${avatarHtml}
              <div style="min-width:0;flex:1"><div style="font-size:11px;color:#64748b">Sponsored · ${escapeHtmlBasic(dec.sponsor)}</div><div style="font-size:14px;font-weight:700;margin:2px 0">${escapeHtmlBasic(dec.title)}</div><div style="font-size:12px;color:#475569">${escapeHtmlBasic(dec.body)}</div></div>
              <a href="${escapeHtmlBasic(dec.landingUrl)}" style="padding:7px 12px;border-radius:999px;background:${mp.accent};color:#fff;font-size:12px;font-weight:700;text-decoration:none;white-space:nowrap">${escapeHtmlBasic(dec.cta)}</a>
            </div>
          </main>
          <nav class="mp-tabbar" id="host-tabbar"><span style="color:${mp.accent}">首页</span><span>频道</span><span>收藏</span><span>我的</span></nav>
        </body></html>`,
      );
      const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: process.platform === 'win32' && args.browser === 'chromium' ? 1 : 2 });
      const p = await ctx.newPage();
      try {
        await p.goto(`${proxy.proxyOrigin}${route}`, { waitUntil: 'networkidle' });
        const geom = await p.evaluate(() => {
          const r = (id) => document.getElementById(id).getBoundingClientRect();
          const nav = r('host-nav');
          const cap = r('host-capsule');
          const tab = r('host-tabbar');
          const ad = r('mp-ad-slot');
          const imgEl = document.querySelector('#mp-ad-slot img');
          const img = imgEl.getBoundingClientRect();
          const imgDecoded = Boolean(imgEl && imgEl.complete && imgEl.naturalWidth > 0 && imgEl.naturalHeight > 0);
          const natRatio = imgDecoded ? imgEl.naturalWidth / imgEl.naturalHeight : 0;
          const slotRatio = ad.width / Math.max(1, ad.height);
          const aspectRelDiff = imgDecoded ? Number((Math.abs(natRatio - slotRatio) / Math.max(0.1, natRatio)).toFixed(3)) : 1;
          const overlap = (a, b) => !(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top);
          return {
            overflowPx: Math.max(0, document.documentElement.scrollWidth - window.innerWidth),
            imgDecoded,
            aspectRelDiff,
            imgClipped: img.bottom > ad.bottom + 1 || img.right > ad.right + 1,
            capsuleOccluded: overlap(cap, ad),
            navOccluded: overlap(nav, ad),
            tabOccluded: overlap(tab, ad),
          };
        });
        const shotBuf = await p.screenshot({ type: 'png' });
        const slotBuf = await p.locator('#mp-ad-slot').screenshot({ type: 'png' });
        const sd = pngLumaStddev(shotBuf);
        const slotSd = pngLumaStddev(slotBuf);
        if (shotDir) fs.writeFileSync(path.join(shotDir, `host_ui_miniprogram_${mp.id}_2x.png`), shotBuf);
        const ok = geom.overflowPx === 0 && geom.imgDecoded && geom.aspectRelDiff <= 0.25 && !geom.imgClipped && !geom.capsuleOccluded && !geom.navOccluded && !geom.tabOccluded && sd > 5 && slotSd > 5;
        results[`miniprogram_${mp.id}`] = { ok, stddev: sd, adSlotStddev: slotSd, ...geom };
      } finally {
        await ctx.close();
      }
    }

    // 2. uni-app Mobile Feed + React Native Mobile App Screen (390x844 @2x)
    for (const appSpec of [
      { id: 'uniapp', name: 'uni-app Mobile Feed', dec: pickDecision('uni_app'), tokens: uni.resolveStyleTokens(pickDecision('uni_app').style, pickDecision('uni_app').zoneControls), rew: uni.resolveRewardDisplay(pickDecision('uni_app')) },
      { id: 'react_native', name: 'React Native App', dec: pickDecision('react_native'), tokens: rn.resolveStyleTokens(pickDecision('react_native').style, pickDecision('react_native').zoneControls), rew: rn.resolveRewardDisplay(pickDecision('react_native')) },
    ]) {
      const dec = appSpec.dec;
      const route = `/__runner/host-${appSpec.id}.html`;
      proxy.registerLocalPage(
        route,
        `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
        <style>
          *{box-sizing:border-box} body{margin:0;background:#f8fafc;color:#0f172a;font-family:system-ui,-apple-system,sans-serif}
          .app-bar{position:fixed;top:0;left:0;right:0;height:56px;background:#0f172a;color:#f8fafc;display:flex;align-items:center;justify-content:space-between;padding:0 16px;font-weight:700;z-index:20}
          .app-body{padding:70px 14px 72px;display:flex;flex-direction:column;gap:14px}
          .app-tab{position:fixed;bottom:0;left:0;right:0;height:56px;background:#ffffff;border-top:1px solid #e2e8f0;display:flex;align-items:center;justify-content:space-around;font-size:12px;font-weight:600;z-index:20}
        </style></head><body>
          <header class="app-bar" id="app-header"><span>${escapeHtmlBasic(appSpec.name)}</span><span style="font-size:12px;color:#38bdf8">${escapeHtmlBasic(appSpec.rew?.unlockedLabel || '+500 Gems')}</span></header>
          <main class="app-body">
            <div id="ad-banner" style="position:relative;width:320px;height:50px;margin:0 auto;border-radius:${Number(appSpec.tokens.borderRadiusPx || 10)}px;overflow:hidden;background:#0f172a">
              <img src="${escapeHtmlBasic(args.offlineFixture ? `${proxy.proxyOrigin}/assets/ad_320x50.png` : dec.imageUrl)}" style="width:100%;height:100%;object-fit:contain;display:block" alt="banner"/>
              <span title="AdChoices" style="position:absolute;top:3px;right:3px;background:rgba(15,23,42,0.75);color:#fff;font-size:10px;padding:1px 5px;border-radius:999px;line-height:1.2">ⓘ</span>
            </div>
            <section id="ad-native" style="background:${escapeHtmlBasic(appSpec.tokens.bgColor || '#ffffff')};color:${escapeHtmlBasic(appSpec.tokens.textColor || '#0f172a')};border:1px solid #e2e8f0;border-radius:${Number(appSpec.tokens.borderRadiusPx || 12)}px;padding:14px;display:flex;flex-direction:column;gap:8px">
              <div style="display:flex;justify-content:space-between;align-items:center"><span style="font-size:11px;font-weight:600;opacity:0.75">Sponsored · ${escapeHtmlBasic(dec.sponsor)}</span><button id="ad-close" type="button" style="width:44px;height:44px;border-radius:999px;border:1px solid #cbd5e1;background:transparent;cursor:pointer">✕</button></div>
              <div style="font-size:16px;font-weight:700">${escapeHtmlBasic(dec.title)}</div>
              <div style="font-size:13px;opacity:0.85">${escapeHtmlBasic(dec.body)}</div>
              <div style="display:flex;justify-content:space-between;align-items:center;margin-top:4px"><span style="padding:4px 10px;border-radius:6px;background:#e2e8f0;color:#0f172a;font-size:11px;font-weight:700">Code: ${escapeHtmlBasic(dec.promoCode)}</span><a href="${escapeHtmlBasic(dec.landingUrl)}" style="padding:8px 16px;border-radius:999px;background:${escapeHtmlBasic(appSpec.tokens.ctaBg || '#2563eb')};color:#fff;font-weight:700;font-size:13px;text-decoration:none">${escapeHtmlBasic(dec.cta)}</a></div>
            </section>
          </main>
          <footer class="app-tab" id="app-tab"><span>Home</span><span>Discover</span><span>Wallet</span><span>Profile</span></footer>
        </body></html>`,
      );
      const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: process.platform === 'win32' && args.browser === 'chromium' ? 1 : 2 });
      const p = await ctx.newPage();
      try {
        await p.goto(`${proxy.proxyOrigin}${route}`, { waitUntil: 'networkidle' });
        const geom = await p.evaluate(() => {
          const r = (id) => document.getElementById(id).getBoundingClientRect();
          const hdr = r('app-header');
          const tab = r('app-tab');
          const ban = r('ad-banner');
          const nat = r('ad-native');
          const cls = r('ad-close');
          const banImg = document.querySelector('#ad-banner img');
          const overlap = (a, b) => !(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top);
          return {
            overflowPx: Math.max(0, document.documentElement.scrollWidth - window.innerWidth),
            imgDecoded: Boolean(banImg && banImg.complete && banImg.naturalWidth > 0),
            bannerHeight: Math.round(ban.height),
            closeW: Math.round(cls.width),
            closeH: Math.round(cls.height),
            headerOccluded: overlap(hdr, ban) || overlap(hdr, nat),
            tabOccluded: overlap(tab, ban) || overlap(tab, nat),
          };
        });
        const shotBuf = await p.screenshot({ type: 'png' });
        const banBuf = await p.locator('#ad-banner').screenshot({ type: 'png' });
        const sd = pngLumaStddev(shotBuf);
        const banSd = pngLumaStddev(banBuf);
        if (shotDir) fs.writeFileSync(path.join(shotDir, `host_ui_${appSpec.id}_2x.png`), shotBuf);
        const ok = geom.overflowPx === 0 && geom.imgDecoded && geom.bannerHeight === 50 && geom.closeW >= 44 && geom.closeH >= 44 && !geom.headerOccluded && !geom.tabOccluded && sd > 5 && banSd > 5;
        results[appSpec.id] = { ok, stddev: sd, adBannerStddev: banSd, ...geom };
      } finally {
        await ctx.close();
      }
    }

    // 3. Cocos Creator 1280x720 @2x Game HUD <canvas> + Banner + Rewarded Modal Restoration
    {
      const dec = pickDecision('cocos');
      const bannerHtml = cocosBanner.renderCocosBannerHtml({
        ...dec,
        width: 320,
        height: 50,
        imageUrl: args.offlineFixture ? `${proxy.proxyOrigin}/assets/ad_320x50.png` : dec.imageUrl,
      });
      const svgRing = cocosCli.buildCircularProgressRingSvg(5, 3, '#f59e0b');
      const route = '/__runner/host-cocos-hud.html';
      proxy.registerLocalPage(
        route,
        `<!DOCTYPE html><html><head><meta charset="utf-8">
        <style>
          *{box-sizing:border-box} body{margin:0;background:#020617;overflow:hidden;font-family:system-ui,sans-serif}
          #game-stage{position:relative;width:1280px;height:720px;overflow:hidden}
          #game-canvas{display:block;width:1280px;height:720px}
          .hud-top{position:absolute;top:16px;left:20px;right:20px;height:52px;display:flex;justify-content:space-between;align-items:center;pointer-events:none}
          .hud-pill{pointer-events:auto;background:rgba(15,23,42,0.82);border:1px solid rgba(148,163,184,0.35);color:#f8fafc;border-radius:12px;padding:8px 14px;font-weight:700;display:flex;align-items:center;gap:10px}
          .hud-bottom{position:absolute;bottom:16px;left:20px;display:flex;gap:12px}
          .skill-btn{padding:12px 18px;border-radius:12px;border:1px solid #38bdf8;background:rgba(14,165,233,0.22);color:#f8fafc;font-weight:700;cursor:pointer}
          #cocos-banner-slot{position:absolute;bottom:16px;right:20px;width:320px;height:50px}
          #cocos-rewarded-modal{position:absolute;inset:0;background:rgba(2,6,23,0.72);display:flex;align-items:center;justify-content:center;z-index:50}
          .rew-card{width:380px;background:#0f172a;color:#f8fafc;border-radius:16px;padding:20px;border:1px solid #334155;display:flex;flex-direction:column;gap:12px;position:relative}
        </style></head><body>
          <div id="game-stage">
            <canvas id="game-canvas" width="1280" height="720"></canvas>
            <div class="hud-top">
              <div class="hud-pill" id="hud-hp">HP 92/100 · SCORE 18,450</div>
              <button class="hud-pill" id="hud-pause-btn" type="button">⏸ Pause</button>
            </div>
            <div class="hud-bottom">
              <button class="skill-btn" id="hud-skill-1" type="button">⚡ Nova Strike</button>
              <button class="skill-btn" id="hud-skill-2" type="button">🛡 Aegis Shield</button>
            </div>
            <div id="cocos-banner-slot">${bannerHtml}</div>
            <div id="cocos-rewarded-modal">
              <div class="rew-card">
                <div style="display:flex;justify-content:space-between;align-items:center">
                  <span style="background:#f59e0b;color:#0f172a;font-weight:800;font-size:12px;padding:4px 10px;border-radius:999px">+500 Gems Unlocked ✓</span>
                  <div style="display:flex;align-items:center;gap:8px">${svgRing}<button id="cocos-modal-close" type="button" style="width:44px;height:44px;border-radius:999px;border:0;background:#1e293b;color:#fff;font-size:18px;cursor:pointer">✕</button></div>
                </div>
                <div style="font-size:18px;font-weight:800">${escapeHtmlBasic(dec.title)}</div>
                <div style="font-size:13px;color:#cbd5e1">${escapeHtmlBasic(dec.body)}</div>
                <a href="${escapeHtmlBasic(dec.landingUrl)}" style="text-align:center;padding:12px;border-radius:10px;background:#2563eb;color:#fff;font-weight:700;text-decoration:none">${escapeHtmlBasic(dec.cta)}</a>
              </div>
            </div>
          </div>
          <script>
            const c = document.getElementById('game-canvas').getContext('2d');
            const g = c.createLinearGradient(0, 0, 1280, 720);
            g.addColorStop(0, '#0f172a'); g.addColorStop(0.5, '#1e3a5f'); g.addColorStop(1, '#312e81');
            c.fillStyle = g; c.fillRect(0, 0, 1280, 720);
            for (let i = 0; i < 60; i++) { c.fillStyle = 'rgba(248,250,252,0.7)'; c.beginPath(); c.arc((i*97)%1280, (i*53)%540, (i%3)+1, 0, Math.PI*2); c.fill(); }
            c.fillStyle = '#0ea5e9'; c.fillRect(0, 560, 1280, 160);
            document.getElementById('cocos-modal-close').addEventListener('click', () => {
              document.getElementById('cocos-rewarded-modal').style.display = 'none';
            });
          </script>
        </body></html>`,
      );
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: process.platform === 'win32' && args.browser === 'chromium' ? 1 : 2 });
      const p = await ctx.newPage();
      try {
        await p.goto(`${proxy.proxyOrigin}${route}`, { waitUntil: 'networkidle' });
        const modalShot = await p.screenshot({ type: 'png' });
        if (shotDir) fs.writeFileSync(path.join(shotDir, 'host_ui_cocos_game_rewarded_2x.png'), modalShot);
        await p.locator('#cocos-modal-close').click();
        await p.waitForTimeout(100);
        const hudGeom = await p.evaluate(() => {
          const hitId = (id) => {
            const r = document.getElementById(id).getBoundingClientRect();
            const el = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
            return Boolean(el && (el.id === id || el.closest(`#${id}`)));
          };
          const banner = document.getElementById('cocos-banner-slot').getBoundingClientRect();
          const skill1 = document.getElementById('hud-skill-1').getBoundingClientRect();
          const hp = document.getElementById('hud-hp').getBoundingClientRect();
          const overlap = (a, b) => !(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top);
          return {
            pauseClickable: hitId('hud-pause-btn'),
            skill1Clickable: hitId('hud-skill-1'),
            skill2Clickable: hitId('hud-skill-2'),
            bannerOverlapsHud: overlap(banner, skill1) || overlap(banner, hp),
          };
        });
        const hudShot = await p.screenshot({ type: 'png' });
        const hudBanShot = await p.locator('#cocos-banner-slot').screenshot({ type: 'png' });
        const sd = pngLumaStddev(hudShot);
        const banSd = pngLumaStddev(hudBanShot);
        if (shotDir) fs.writeFileSync(path.join(shotDir, 'host_ui_cocos_game_hud_2x.png'), hudShot);
        const ok = hudGeom.pauseClickable && hudGeom.skill1Clickable && hudGeom.skill2Clickable && !hudGeom.bannerOverlapsHud && sd > 5 && banSd > 5;
        results.cocos_game_hud = { ok, stddev: sd, adBannerStddev: banSd, ...hudGeom };
      } finally {
        await ctx.close();
      }
    }

    // 4. Offerwall Mobile Task Hall (Light & Dark, 390x844 @2x)
    for (const theme of ['light', 'dark']) {
      const dec = pickDecision('offerwall');
      const owHtml = renderOfferwallHtml(
        [
          {
            id: 'ow_host_1',
            taskId: 'task_host_1',
            brandName: dec.sponsor,
            title: dec.title,
            subtitle: dec.body,
            rewardAmount: dec.rewardPolicy?.rewardAmount || 500,
            currency: dec.rewardPolicy?.rewardItem || 'Gems',
            steps: ['1. Install App', '2. Open & Complete Tutorial'],
            status: 'available',
            promoCode: dec.promoCode,
            landingUrl: dec.landingUrl,
            compliance: dec.compliance,
          },
        ],
        { balance: 1250, currency: dec.rewardPolicy?.rewardItem || 'Gems', theme },
      );
      const route = `/__runner/host-offerwall-${theme}.html`;
      proxy.registerLocalPage(
        route,
        `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
        <style>body{margin:0;padding:12px;background:${theme === 'dark' ? '#020617' : '#f1f5f9'};font-family:system-ui,sans-serif}</style>
        </head><body>${owHtml}</body></html>`,
      );
      const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: process.platform === 'win32' && args.browser === 'chromium' ? 1 : 2 });
      const p = await ctx.newPage();
      try {
        await p.goto(`${proxy.proxyOrigin}${route}`, { waitUntil: 'networkidle' });
        const geom = await p.evaluate(() => ({
          overflowPx: Math.max(0, document.documentElement.scrollWidth - window.innerWidth),
          hasOfferwall: Boolean(document.querySelector('[data-adsos-offerwall="1"]')),
        }));
        const shotBuf = await p.screenshot({ type: 'png' });
        const sd = pngLumaStddev(shotBuf);
        if (shotDir) fs.writeFileSync(path.join(shotDir, `host_ui_offerwall_${theme}_2x.png`), shotBuf);
        results[`offerwall_${theme}`] = { ok: geom.overflowPx === 0 && geom.hasOfferwall && sd > 5, stddev: sd, ...geom };
      } finally {
        await ctx.close();
      }
    }

    const allOk = Object.values(results).every((r) => r.ok);
    record('realistic_multi_sdk_host_uis', allOk, results);
  } catch (err) {
    record('realistic_multi_sdk_host_uis', false, { error: String(err.message || err), partial: results });
  } finally {
    await browser.close();
  }
}

async function main() {
  const args = parseArgs(process.argv);
  if (args.selfTestPixelGate) {
    runPixelGateSelfTest();
    return;
  }
  if (args.selfTestM03) {
    runM03FailClosedSelfTest();
    return;
  }
  if (args.auditNativePng) {
    const spec = args.specJson ? JSON.parse(args.specJson) : {};
    const audit = auditNativeHostPng(args.auditNativePng, spec);
    console.log(`[${audit.ok ? 'PASS' : 'FAIL'}] [native-pixel-gate] ${spec.platform || 'native'}: ${JSON.stringify(audit)}`);
    if (args.mergeWireReport && fs.existsSync(args.mergeWireReport)) {
      const wr = JSON.parse(fs.readFileSync(args.mergeWireReport, 'utf8'));
      wr.render_engine_class = audit.render_engine_class;
      if (audit.render_engine_detail) wr.render_engine_detail = audit.render_engine_detail;
      wr.visual_audit = audit;
      if (!audit.ok) wr.ok = false;
      fs.writeFileSync(args.mergeWireReport, JSON.stringify(wr, null, 2) + '\n', 'utf8');
    }
    if (!audit.ok) {
      throw new Error(`Native host PNG pixel gate failed for ${args.auditNativePng}: ${audit.failures.join('; ')}`);
    }
    return;
  }
  if (args.allowPartialSkipBrowser && !args.offlineFixture) {
    throw new Error('M03 fail-closed: --allow-partial-skip-browser is only permitted with --offline-fixture --skip-browser (never in live mode)');
  }
  let fixture = null;
  let upstreamOrigin = args.liveDisplayOrigin;
  if (args.offlineFixture) {
    fixture = await startOfflineDisplayFixture();
    upstreamOrigin = fixture.origin;
  }

  const proxy = await startWireContractProxy({
    upstreamOrigin,
    upstreamCaFile: args.upstreamCa || undefined,
    expectCdnOrigin: args.expectCdnOrigin || undefined,
    expectClickOrigin: args.expectClickOrigin || undefined,
    rewriteOrigin: true,
  });

  const nativeFetch = createNativeNodeFetch(args.upstreamCa || undefined);
  const report = {
    schema_version: 'real-multi-sdk-live-runner/v1',
    mode: args.offlineFixture ? 'offline-fixture' : 'live-display',
    upstream_origin: upstreamOrigin,
    proxy_origin: proxy.proxyOrigin,
    expect_cdn_origin: args.expectCdnOrigin,
    expect_click_origin: args.expectClickOrigin,
    site_id: args.siteId,
    zone_id: args.zoneId,
    vast_zone_id: args.vastZoneId,
    brand_id: args.brandId || 'default',
    timestamp: new Date().toISOString(),
    sdks: {},
    skipped_sdks: [],
    overall_status: 'PASS',
    ok: true,
    strict_pass: true,
  };

  function record(name, ok, detail) {
    const isSkipped = Boolean(detail && detail.skipped === true) || String((detail && detail.status) || '').toUpperCase() === 'SKIP';
    const effOk = Boolean(ok) && !isSkipped;
    const status = isSkipped ? 'SKIP' : (effOk ? 'PASS' : 'FAIL');
    report.sdks[name] = { ok: effOk, passed: effOk, status, ...detail };
    if (isSkipped) {
      report.skipped_sdks.push(name);
      report.strict_pass = false;
      report.ok = false;
    } else if (!effOk) {
      report.strict_pass = false;
      report.ok = false;
    }
    console.log(`[${status}] [multi-sdk] ${name}: ${JSON.stringify(detail)}`);
  }

  try {
    // Explicit budget-lease preflight warmup before asserting 200 fills
    const warm = await warmBudgetLease(nativeFetch, proxy.proxyOrigin, args);
    report.budget_warmup = warm;
    // Reset proxy counters only? NO — keep warmup transactions audited too so nothing escapes inspection!

    const capturedDecisions = {};
    await runWebSdkInPlaywrightThroughProxy(proxy, nativeFetch, args, record);
    await runMiniProgramRealSdks(proxy.proxyOrigin, nativeFetch, args, record, capturedDecisions);
    await runOfferwallRealSdk(proxy.proxyOrigin, nativeFetch, args, record, capturedDecisions);
    await runUniAppRealSdk(proxy.proxyOrigin, nativeFetch, args, record, capturedDecisions);
    await runReactNativeRealSdk(proxy.proxyOrigin, nativeFetch, args, record, capturedDecisions);
    await runCocosRealSdks(proxy.proxyOrigin, nativeFetch, args, record, capturedDecisions);
    await runCoppaAndLog01NegativeCheck(proxy.proxyOrigin, nativeFetch, args, record);
    await runRealisticMultiSdkHostUiChecks(proxy, args, capturedDecisions, record);

    const proxyReport = proxy.getReport();
    report.proxy_contract_diff = {
      ok: proxyReport.ok,
      total_requests: proxyReport.total_requests,
      unknown_client_fields: proxyReport.unknown_client_fields,
      unexpanded_macros: proxyReport.unexpanded_macros,
      leaked_internal_reasons: proxyReport.leaked_internal_reasons,
      pipl_consent_violations: proxyReport.pipl_consent_violations,
      domain_origin_violations: proxyReport.domain_origin_violations,
      server_5xx_errors: proxyReport.server_5xx_errors,
      routes_exercised: proxyReport.routes_exercised,
      violations: proxyReport.violations,
    };
    if (!proxyReport.ok) {
      report.ok = false;
      report.strict_pass = false;
      console.error('[FAIL] Wire-contract proxy violations:', JSON.stringify(proxyReport.violations, null, 2));
    } else {
      console.log(
        `[PASS] [wire-proxy] requests=${proxyReport.total_requests} unknown_client_fields=0 unexpanded_macros=0 leaked_internal_reasons=0 pipl_consent_violations=0 domain_origin_violations=0`,
      );
    }

    const failedNonSkipped = Object.entries(report.sdks)
      .filter(([, v]) => !v.ok && v.status !== 'SKIP')
      .map(([k]) => k);
    const allowPartialOfflineSkip = Boolean(
      args.offlineFixture &&
        args.skipBrowser &&
        args.allowPartialSkipBrowser &&
        failedNonSkipped.length === 0 &&
        proxyReport.ok &&
        report.skipped_sdks.length > 0,
    );

    if (!proxyReport.ok || failedNonSkipped.length > 0) {
      report.ok = false;
      report.strict_pass = false;
      report.overall_status = 'FAIL';
    } else if (report.skipped_sdks.length > 0) {
      report.ok = false;
      report.strict_pass = false;
      report.overall_status = allowPartialOfflineSkip ? 'PARTIAL_PASS' : 'INCOMPLETE';
    } else {
      report.ok = true;
      report.strict_pass = true;
      report.overall_status = 'PASS';
    }

    if (args.proxyReportOut) {
      proxy.writeReport(args.proxyReportOut);
    }
    fs.mkdirSync(path.dirname(path.resolve(args.reportOut)), { recursive: true });
    fs.writeFileSync(args.reportOut, JSON.stringify(report, null, 2) + '\n', 'utf8');
    console.log(`Wrote real multi-SDK live report to ${args.reportOut}`);

    if (allowPartialOfflineSkip) {
      console.log(
        `[PARTIAL_PASS] [multi-sdk] Offline non-browser wire-contract subset passed ` +
          `(skipped=[${report.skipped_sdks.join(',')}], strict_pass=false, ok=false; explicit --allow-partial-skip-browser)`,
      );
      return;
    }

    if (!report.ok) {
      const failedSdks = Object.entries(report.sdks)
        .filter(([, v]) => !v.ok)
        .map(([k]) => k);
      throw new Error(
        `Real Multi-SDK Live Runner failed (sdks=[${failedSdks.join(',')}], proxy_ok=${proxyReport.ok}, ` +
          `unknown_fields=${proxyReport.unknown_client_fields}, unexpanded_macros=${proxyReport.unexpanded_macros}, ` +
          `leaked_reasons=${proxyReport.leaked_internal_reasons}, pipl_violations=${proxyReport.pipl_consent_violations}, ` +
          `domain_origin_violations=${proxyReport.domain_origin_violations})`,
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
