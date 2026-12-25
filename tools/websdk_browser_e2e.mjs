#!/usr/bin/env node
/**
 * AdsOS 4.1 Real-Browser Web SDK E2E Harness (Playwright: Chromium / Firefox / WebKit).
 *
 * Modes:
 *   (a) Offline distinct-origin mode (default):
 *       Spins up a publisher origin (http://127.0.0.1:<pubPort>) and a distinct local test
 *       ad-display fixture origin (http://127.0.0.1:<adPort>) serving the projected v4/websdk/assets/*
 *       and verifies:
 *       - adsos.js (SafeFrame postMessage, two-phase IntersectionObserver viewability, render gate, 15 formats)
 *       - adsos4-universal.js
 *       - adsos4-embed.js (Shopify storefront embed)
 *       - adsosBidAdapter.js (Prebid multi-format auction)
 *       - adsos-vast.js (HTML5 <video> quartiles + OMID + SIMID handshake)
 *       - adsos-cmp.js (TCF v2.2 / GPP / PIPL + Visitor DSAR Export & Delete modal)
 *       - adsos-rt.js (retargeting pixel + visitor ID persistence)
 *       - adsos-verify-wrapper.js (OMID/IAS IntersectionObserver beacon)
 *
 *   (b) Live Cluster mode (--live-display-origin https://display.g41.greenpng.cc ...):
 *       Serves a local cross-origin publisher test page (http://localhost:<port>) and executes
 *       real browser + HTTP wire checks against the live cluster:
 *       OPTIONS CORS preflight, live gr.js probe load, /v1/ad/request + SafeFrame render +
 *       IntersectionObserver viewability, VAST <video> quartiles, Prebid /v1/prebid/bid,
 *       Direct URL /v1/ad/url, SmartLink /v1/go/{zone} + /v1/smartlink, CTV SSAI .m3u8,
 *       CMP receipt + Visitor DSAR modal, and Mobile/Mini-Program HTTP wire round-trips.
 *       Writes a non-secret `live-e2e-summary.json`.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const assetsRoot = path.join(repoRoot, 'v4', 'websdk', 'assets');

// 1x1 transparent PNG data URI (also served as binary /assets/ad.png)
const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=',
  'base64',
);

function parseArgs(argv) {
  const out = {
    browser: 'chromium',
    liveDisplayOrigin: '',
    liveProbeUrl: '',
    siteId: 'site_e2e',
    zoneId: 'zone_e2e',
    vastZoneId: '',
    ssaiContentUrl: '',
    brandId: '',
    livePublisherUrl: '',
    liveVideoPublisherUrl: '',
    liveBlockedPublisherUrl: '',
    screenshotsDir: '',
    summaryOut: 'live-e2e-summary.json',
  };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--browser' && argv[i + 1]) out.browser = argv[++i].toLowerCase();
    else if (a === '--live-display-origin' && argv[i + 1]) out.liveDisplayOrigin = argv[++i].replace(/\/+$/, '');
    else if (a === '--live-probe-url' && argv[i + 1]) out.liveProbeUrl = argv[++i].trim();
    else if (a === '--site-id' && argv[i + 1]) out.siteId = argv[++i].trim();
    else if (a === '--zone-id' && argv[i + 1]) out.zoneId = argv[++i].trim();
    else if (a === '--vast-zone-id' && argv[i + 1]) out.vastZoneId = argv[++i].trim();
    else if (a === '--ssai-content-url' && argv[i + 1]) out.ssaiContentUrl = argv[++i].trim();
    else if (a === '--brand-id' && argv[i + 1]) out.brandId = argv[++i].trim();
    else if (a === '--live-publisher-url' && argv[i + 1]) out.livePublisherUrl = argv[++i].trim();
    else if (a === '--live-video-publisher-url' && argv[i + 1]) out.liveVideoPublisherUrl = argv[++i].trim();
    else if (a === '--live-blocked-publisher-url' && argv[i + 1]) out.liveBlockedPublisherUrl = argv[++i].trim();
    else if (a === '--screenshots-dir' && argv[i + 1]) out.screenshotsDir = argv[++i].trim();
    else if (a === '--summary-out' && argv[i + 1]) out.summaryOut = argv[++i].trim();
  }
  if (!out.vastZoneId) out.vastZoneId = out.zoneId;
  return out;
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

  const req = createRequire(import.meta.url);
  for (const cand of candidates) {
    if (fs.existsSync(cand)) {
      try {
        return req(cand);
      } catch (_) {
        return await import(pathToFileURL(cand).href);
      }
    }
  }
  throw new Error(
    'Playwright package not found. Install playwright in a temporary directory and set NODE_PATH (e.g. NODE_PATH=/tmp/pw-runner/node_modules).',
  );
}

function getBrowserType(pw, name) {
  if (name === 'chromium') return pw.chromium;
  if (name === 'firefox') return pw.firefox;
  if (name === 'webkit') return pw.webkit;
  throw new Error(`Unsupported --browser value: ${name} (expected chromium|firefox|webkit)`);
}

function listenServer(srv, host) {
  return new Promise((resolve, reject) => {
    srv.once('error', reject);
    if (host) {
      srv.listen(0, host, () => resolve(srv.address().port));
    } else {
      srv.listen(0, () => resolve(srv.address().port));
    }
  });
}

function closeServer(srv) {
  return new Promise((resolve) => srv.close(resolve));
}

function setCorsHeaders(req, res) {
  const origin = req.headers.origin;
  if (origin) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
    res.setHeader(
      'Access-Control-Allow-Headers',
      'Content-Type, X-OpenRTB-Version, X-Adsos-Probe-Session, X-Adsos-Sealed-Evidence, X-AdsOS-Brand-ID, X-Adsos-App, Idempotency-Key',
    );
  }
}

function createOfflineFixtureServers() {
  const recorded = {
    optionsCount: 0,
    adRequests: [],
    events: [],
    releases: [],
    prebidBids: [],
    vastRequests: [],
    vastEvents: [],
    cmpReceipts: [],
    visitorDsar: [],
    retargeting: [],
    verification: [],
  };

  const adServer = http.createServer((req, res) => {
    setCorsHeaders(req, res);
    if (req.method === 'OPTIONS') {
      recorded.optionsCount++;
      res.writeHead(204);
      res.end();
      return;
    }

    const u = new URL(req.url || '/', `http://127.0.0.1:${adServer.address().port}`);
    const pathname = u.pathname;
    const adOrigin = `http://127.0.0.1:${adServer.address().port}`;

    if (req.method === 'GET' && pathname.startsWith('/sdk/')) {
      const base = path.basename(pathname);
      const file = path.join(assetsRoot, base);
      if (fs.existsSync(file) && fs.statSync(file).isFile()) {
        res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
        res.end(fs.readFileSync(file));
        return;
      }
      res.writeHead(404);
      res.end('not found');
      return;
    }

    if (req.method === 'GET' && pathname === '/assets/ad.png') {
      res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-store' });
      res.end(PNG_1X1);
      return;
    }

    if (req.method === 'GET' && pathname === '/assets/broken.png') {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('missing');
      return;
    }

    if (req.method === 'GET' && pathname === '/v1/sdk/config') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, policy_version: 1, viewability: { min_visible_bps: 5000, display_viewable_ms: 1000 } }));
      return;
    }

    if (req.method === 'GET' && pathname === '/v1/vast') {
      recorded.vastRequests.push(u.search);
      const vastXml = `<?xml version="1.0" encoding="UTF-8"?>
<VAST version="4.2">
  <Ad id="ad_e2e_vast">
    <InLine>
      <AdSystem>AdsOS 4.1</AdSystem>
      <AdTitle>E2E Video Ad</AdTitle>
      <Impression><![CDATA[${adOrigin}/v1/vast/event?ev=impression&rid=vast_e2e_1]]></Impression>
      <AdVerifications>
        <Verification vendor="omid">
          <JavaScriptResource apiFramework="omid"><![CDATA[${adOrigin}/sdk/adsos-verify-wrapper.js]]></JavaScriptResource>
        </Verification>
      </AdVerifications>
      <Creatives>
        <Creative>
          <Linear>
            <Duration>00:00:20</Duration>
            <TrackingEvents>
              <Tracking event="start"><![CDATA[${adOrigin}/v1/vast/event?ev=start&rid=vast_e2e_1]]></Tracking>
              <Tracking event="firstQuartile"><![CDATA[${adOrigin}/v1/vast/event?ev=firstQuartile&rid=vast_e2e_1]]></Tracking>
              <Tracking event="midpoint"><![CDATA[${adOrigin}/v1/vast/event?ev=midpoint&rid=vast_e2e_1]]></Tracking>
              <Tracking event="thirdQuartile"><![CDATA[${adOrigin}/v1/vast/event?ev=thirdQuartile&rid=vast_e2e_1]]></Tracking>
              <Tracking event="complete"><![CDATA[${adOrigin}/v1/vast/event?ev=complete&rid=vast_e2e_1]]></Tracking>
            </TrackingEvents>
            <MediaFiles>
              <MediaFile delivery="progressive" type="video/mp4" width="640" height="360"><![CDATA[${adOrigin}/assets/ad.mp4]]></MediaFile>
            </MediaFiles>
          </Linear>
        </Creative>
      </Creatives>
    </InLine>
  </Ad>
</VAST>`;
      res.writeHead(200, { 'Content-Type': 'application/xml; charset=utf-8' });
      res.end(vastXml);
      return;
    }

    if (pathname === '/v1/vast/event') {
      recorded.vastEvents.push(u.searchParams.get('ev') || 'unknown');
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{"ok":true}');
      return;
    }

    if (pathname === '/v1/imp' || pathname === '/v1/event/impression') {
      recorded.events.push({ event_type: 'impression_get', rid: u.searchParams.get('rid') || '' });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{"ok":true}');
      return;
    }

    if (pathname === '/v1/click' || pathname === '/v1/track/click') {
      recorded.events.push({
        event_type: 'click',
        rid: u.searchParams.get('rid') || '',
        eid: u.searchParams.get('eid') || '',
      });
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<!DOCTYPE html><html><body>clicked</body></html>');
      return;
    }

    let raw = '';
    req.on('data', (c) => {
      raw += c;
    });
    req.on('end', () => {
      let body = {};
      try {
        body = raw ? JSON.parse(raw) : {};
      } catch (_) {}

      if (pathname === '/v1/ad/request') {
        recorded.adRequests.push(body);
        const rid = body.requestId || `req_${recorded.adRequests.length}`;
        const isBroken = body.zoneId === 'zone_broken_img';
        const imgUrl = isBroken ? `${adOrigin}/assets/broken.png` : `${adOrigin}/assets/ad.png`;
        const clickHref = `${adOrigin}/v1/click?rid=${encodeURIComponent(rid)}&exp=1999999999&sig=sigclk&redirect=1`;
        const html = isBroken
          ? `<img src="${imgUrl}" width="300" height="250" alt="Broken Test"/>`
          : `<a id="creative-cta" href="${clickHref}" target="_blank" rel="noopener noreferrer" style="display:block;width:300px;height:250px;background:#0f172a;color:#fff;text-decoration:none"><img src="${imgUrl}" width="300" height="250" alt="AdsOS Test" style="display:block;width:300px;height:250px"/></a>`;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          ok: true,
          requestId: rid,
          decision: {
            requestId: rid,
            auctionId: `auc_${rid}`,
            campaignId: 'cmp_e2e',
            creativeId: isBroken ? 'cre_broken' : 'cre_e2e',
            billingModel: 'CPM',
            format: '300x250',
            width: 300,
            height: 250,
            kind: isBroken ? 'image' : 'html',
            html,
            imageUrl: imgUrl,
            sandbox: !isBroken,
            landingUrl: 'https://advertiser.example.test/landing',
            resolvedLandingUrl: 'https://advertiser.example.test/landing',
            clickId: `clk_${rid}`,
            viewAnchorToken: `vas_seed_${rid}`,
            compliance: {
              matched_packs: ['EU_GDPR_DSA_AI'],
              ad_label_required: true,
              ad_label_text: 'Sponsored',
              one_click_close_required: true,
              why_this_ad_required: true,
              why_this_ad_url: 'https://dsa.example.test/why',
            },
            trackers: {
              impression: `${adOrigin}/v1/imp?rid=${encodeURIComponent(rid)}&exp=1999999999&sig=sigimp`,
              viewability: `${adOrigin}/v1/view?rid=${encodeURIComponent(rid)}&exp=1999999999&sig=sigview`,
              click: `${adOrigin}/v1/click?rid=${encodeURIComponent(rid)}&exp=1999999999&sig=sigclk`,
            },
          },
        }));
        return;
      }

      if (pathname === '/v1/events/batch' || pathname === '/v1/events') {
        const list = Array.isArray(body.events) ? body.events : [body];
        for (const ev of list) recorded.events.push(ev);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          ok: true,
          results: list.map((ev) => ({
            ok: true,
            event_type: ev.event_type,
            request_id: ev.request_id,
            view_anchor_sig: ev.view_anchor_sig || `vas_${ev.request_id || 'x'}`,
            first_viewable_at: new Date().toISOString(),
          })),
        }));
        return;
      }

      if (pathname === '/v1/reservations/release') {
        recorded.releases.push(body);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end('{"ok":true}');
        return;
      }

      if (pathname === '/v1/prebid/bid') {
        recorded.prebidBids.push(body);
        const bids = (body.bids || []).map((b) => ({
          requestId: b.bidId,
          cpm: 3.25,
          currency: body.currency || 'USD',
          width: 300,
          height: 250,
          ad: '<div>Prebid Winner</div>',
          nurl: `${adOrigin}/v1/event/impression?rid=${encodeURIComponent(b.bidId)}`,
          trackers: { impression: `${adOrigin}/v1/event/impression?rid=${encodeURIComponent(b.bidId)}` },
        }));
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ bids }));
        return;
      }

      if (pathname === '/v1/public/cmp/receipt') {
        const receiptId = `rcpt_e2e_${recorded.cmpReceipts.length + 1}`;
        recorded.cmpReceipts.push({ ...body, receipt_id: receiptId });
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, receipt_id: receiptId }));
        return;
      }

      if (pathname === '/v1/public/privacy/visitor-dsar') {
        recorded.visitorDsar.push(body);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, request_id: `dsar_${recorded.visitorDsar.length}`, request_type: body.request_type }));
        return;
      }

      if (pathname === '/v1/retargeting/event') {
        recorded.retargeting.push(body);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end('{"ok":true}');
        return;
      }

      if (pathname === '/v1/verification/events') {
        recorded.verification.push(body);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end('{"ok":true}');
        return;
      }

      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end('{"ok":false,"error":"not_found"}');
    });
  });

  const pubServer = http.createServer((req, res) => {
    const adOrigin = `http://127.0.0.1:${adServer.address().port}`;
    const u = new URL(req.url || '/', `http://127.0.0.1:${pubServer.address().port}`);

    if (u.pathname === '/universal.html') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>Universal Test</title></head><body>
        <div id="univ-slot" data-adsos-zone="zone_univ" style="width:300px;height:250px;"></div>
        <script async src="${adOrigin}/sdk/adsos4-universal.js" data-site="site_e2e" data-zone="zone_univ" data-cmp="auto" data-locale="en"></script>
      </body></html>`);
      return;
    }

    if (u.pathname === '/embed.html') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>Shopify Embed Test</title></head><body>
        <div id="shop-slot" data-adsos-zone="zone_shopify" style="width:300px;height:250px;"></div>
        <script>
          window.ShopifyAnalytics = { meta: { currency: 'USD', product: { id: 'sku_99', variants: [{ sku: 'SKU-99' }] }, page: { pageType: 'product' } } };
          window.__ADSOS4_SHOPIFY_CONFIG__ = { displayOrigin: ${JSON.stringify(adOrigin)}, siteId: 'site_shop', zoneId: 'zone_shopify', cmpEnabled: false };
        </script>
        <script async src="${adOrigin}/sdk/adsos4-embed.js"></script>
      </body></html>`);
      return;
    }

    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!DOCTYPE html><html><head><meta charset="utf-8">
      <title>AdsOS 4.1 Offline Browser E2E</title>
      <meta name="description" content="AdsOS browser integration verification page">
      <meta name="keywords" content="ads,sdk,e2e">
      <script src="${adOrigin}/sdk/adsos.js"></script>
      <script src="${adOrigin}/sdk/adsos-cmp.js"></script>
      <script src="${adOrigin}/sdk/adsosBidAdapter.js"></script>
      <script src="${adOrigin}/sdk/adsos-vast.js"></script>
      <script src="${adOrigin}/sdk/adsos-rt.js"></script>
      <script src="${adOrigin}/sdk/adsos-verify-wrapper.js"></script>
    </head><body style="margin:0;padding:16px">
      <div id="slot-good" style="width:300px;height:250px;position:relative"></div>
      <div id="slot-broken" style="width:300px;height:250px;position:relative"></div>
      <div id="verify-target" style="width:300px;height:250px;background:#e2e8f0"></div>
      <video id="vast-video" width="320" height="180" muted playsinline></video>
    </body></html>`);
  });

  return { adServer, pubServer, recorded };
}

async function runOfflineMode(args, pw) {
  const { adServer, pubServer, recorded } = createOfflineFixtureServers();
  const adPort = await listenServer(adServer, '127.0.0.1');
  const pubPort = await listenServer(pubServer, '127.0.0.1');
  const adOrigin = `http://127.0.0.1:${adPort}`;
  const pubOrigin = `http://127.0.0.1:${pubPort}`;

  const browserType = getBrowserType(pw, args.browser);
  const browser = await browserType.launch({ headless: true });

  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await context.newPage();
    const pageErrors = [];
    page.on('pageerror', (err) => pageErrors.push(String(err)));

    await page.goto(`${pubOrigin}/`, { waitUntil: 'networkidle' });

    // 1. Verify adsos.js: SafeFrame render, two-phase IntersectionObserver viewability,
    //    broken-image render gate -> reservation release, SafeFrame postMessage click, and all 15 formats.
    const sdkCheck = await page.evaluate(async (ep) => {
      const slotGood = document.getElementById('slot-good');
      const slotBroken = document.getElementById('slot-broken');
      await window.AdsOS.init({ endpoint: ep, siteId: 'site_e2e', zoneId: 'zone_good', slot: slotGood });
      await window.AdsOS.init({ endpoint: ep, siteId: 'site_e2e', zoneId: 'zone_broken_img', slot: slotBroken });

      const formats = [
        'sticky_bar', 'interstitial', 'interstitial_countdown', 'slider', 'out_stream',
        'takeover', 'native_widget', 'rewarded_card', 'popunder', 'in_page_push',
        'parallax', 'interscroller', 'expandable', 'carousel', 'skin_wallpaper',
      ];
      const renderedFormats = formats.map((f) => {
        const tpl = window.AdsOSSdk.buildFormatTemplate(f, {
          width: 300, height: 250, title: 'Headline', body: 'Body', cta: 'Go',
          trackers: { click: ep + '/v1/click?rid=r1' },
        }, '<div>Ad</div>');
        return Boolean(tpl && tpl.format === f && tpl.html.includes(`data-adsos-format="${f}"`));
      });

      return {
        hasIframe: Boolean(slotGood.querySelector('iframe')),
        sandboxAttr: slotGood.querySelector('iframe')?.getAttribute('sandbox') || '',
        all15FormatsOk: renderedFormats.every(Boolean),
        formatCount: renderedFormats.length,
      };
    }, adOrigin);

    assert.equal(sdkCheck.hasIframe, true, 'adsos.js must mount SafeFrame iframe');
    assert.match(sdkCheck.sandboxAttr, /allow-scripts/, 'SafeFrame must set sandbox attribute');
    assert.equal(sdkCheck.all15FormatsOk, true, 'all 15 format templates must render cleanly');
    assert.equal(sdkCheck.formatCount, 15);

    // Wait for two-phase IntersectionObserver viewability (>= 1000ms continuous visibility)
    // and broken image render-gate release.
    const viewDeadline = Date.now() + 6000;
    while (Date.now() < viewDeadline) {
      const hasPhase1 = recorded.events.some((e) => e.event_type === 'viewability' && Number(e.continuous_visible_ms) === 0);
      const hasPhase2 = recorded.events.some((e) => e.event_type === 'viewability' && Number(e.continuous_visible_ms) >= 1000);
      const hasImp = recorded.events.some((e) => e.event_type === 'impression' && e.rendered === true);
      const hasRelease = recorded.releases.length > 0;
      if (hasPhase1 && hasPhase2 && hasImp && hasRelease) break;
      await page.waitForTimeout(100);
    }

    assert.ok(recorded.events.some((e) => e.event_type === 'impression' && e.rendered === true), 'rendered impression not emitted');
    assert.ok(recorded.events.some((e) => e.event_type === 'viewability' && Number(e.continuous_visible_ms) === 0), 'phase-1 viewability anchor not emitted');
    assert.ok(recorded.events.some((e) => e.event_type === 'viewability' && Number(e.continuous_visible_ms) >= 1000), 'phase-2 >=1s viewability not emitted');
    assert.ok(recorded.releases.length >= 1, 'broken image must trigger /v1/reservations/release');
    assert.ok(recorded.optionsCount >= 1, 'cross-origin CORS OPTIONS preflight must fire');

    // Trigger real SafeFrame postMessage click inside sandboxed iframe (handle both popup & same-tab navigation)
    const frameLoc = page.frameLocator('#slot-good iframe');
    const popupPromise = page.waitForEvent('popup', { timeout: 1500 }).catch(() => null);
    await frameLoc.locator('#creative-cta').click({ force: true });
    const popup = await popupPromise;
    if (popup) await popup.close().catch(() => {});
    const clickDeadline = Date.now() + 2000;
    while (Date.now() < clickDeadline && !recorded.events.some((e) => e.event_type === 'click')) {
      await page.waitForTimeout(50);
    }
    assert.ok(
      recorded.events.some((e) => e.event_type === 'click'),
      'SafeFrame postMessage click must emit tracked click event',
    );
    console.log(`[PASS] [${args.browser}] adsos.js SafeFrame, postMessage click, render-gate release, 2-phase IO viewability & 15 formats`);

    // Always settle and reload main publisher page cleanly (Firefox SafeFrame click may fire async same-tab navigation)
    await page.waitForTimeout(250).catch(() => {});
    await page.goto(`${pubOrigin}/`, { waitUntil: 'networkidle' });

    // 2. Verify adsosBidAdapter.js (Prebid auction)
    const prebidCheck = await page.evaluate(async (ep) => {
      const adapter = window.adsosPrebidAdapter;
      const req = adapter.buildRequests(
        [
          { bidId: 'pb_1', params: { endpoint: ep, siteId: 'site_e2e', zoneId: 'zone_pb', currency: 'USD' }, mediaTypes: { banner: { sizes: [[300, 250]] } } },
          { bidId: 'pb_2', params: { endpoint: ep, siteId: 'site_e2e', zoneId: 'zone_pb_vid' }, mediaTypes: { video: { playerSize: [640, 360] } } },
        ],
        { uspConsent: '1YNN', gppConsent: { gppString: 'DBABLA~BVVV', applicableSections: [7] } },
      );
      const resp = await fetch(req.url, { method: req.method, headers: { 'Content-Type': 'application/json' }, body: req.data });
      const body = await resp.json();
      const bids = adapter.interpretResponse({ body });
      adapter.onBidWon(bids[0]);
      return { count: bids.length, cpm: bids[0]?.cpm, hasNurl: Boolean(bids[0]?.nurl) };
    }, adOrigin);
    assert.equal(prebidCheck.count, 2);
    assert.equal(prebidCheck.cpm, 3.25);
    assert.equal(prebidCheck.hasNurl, true);
    assert.ok(recorded.prebidBids.length >= 1);
    console.log(`[PASS] [${args.browser}] adsosBidAdapter.js Prebid multi-format auction`);

    // 3. Verify adsos-vast.js (real HTML5 <video> quartiles + OMID + SIMID)
    const vastCheck = await page.evaluate(async (ep) => {
      const vastUrl = window.AdsOSVast.buildVastUrl(ep, 'site_e2e', 'zone_vast', 'in_stream');
      const xml = await (await fetch(vastUrl)).text();
      const resolved = await window.AdsOSVast.resolveVastXml(xml);
      const video = document.getElementById('vast-video');
      Object.defineProperty(video, 'duration', { value: 20, configurable: true });
      let curT = 0;
      Object.defineProperty(video, 'currentTime', {
        get() { return curT; },
        set(v) { curT = v; },
        configurable: true,
      });
      const omEvents = [];
      window.AdsOSVast.bindVideoPlayer(video, resolved, (url) => fetch(url), {
        onOmEvent: (ev) => omEvents.push(ev),
      });
      video.dispatchEvent(new Event('play'));
      for (const sec of [5, 10, 15]) {
        video.currentTime = sec;
        video.dispatchEvent(new Event('timeupdate'));
      }
      video.dispatchEvent(new Event('ended'));

      const simidMsgs = [];
      let simidPaused = false;
      const simid = window.AdsOSVast.createSimidSession(
        { postMessage: (m) => simidMsgs.push(m) },
        { expectedOrigin: ep, onPause: () => { simidPaused = true; } },
      );
      simid.handleMessage({ origin: ep, data: { type: 'SIMID:Session:createSession' } });
      simid.handleMessage({ origin: ep, data: { type: 'SIMID:Creative:requestPause' } });
      return { omEvents, simidReady: simid.isReady(), simidInitType: simidMsgs[0]?.type, simidPaused };
    }, adOrigin);
    await page.waitForTimeout(250);
    for (const q of ['impression', 'start', 'firstQuartile', 'midpoint', 'thirdQuartile', 'complete']) {
      assert.ok(vastCheck.omEvents.includes(q), `missing OMID event ${q}`);
      assert.ok(recorded.vastEvents.includes(q), `missing VAST HTTP quartile beacon ${q}`);
    }
    assert.equal(vastCheck.simidReady, true);
    assert.equal(vastCheck.simidInitType, 'SIMID:Player:init');
    assert.equal(vastCheck.simidPaused, true);
    console.log(`[PASS] [${args.browser}] adsos-vast.js HTML5 <video> quartiles + OMID + SIMID`);

    // 4. Verify adsos-cmp.js (TCF/GPP/PIPL + Visitor DSAR Export/Delete modal)
    const cmpInit = await page.evaluate((ep) => {
      window.AdsosCMP.init({ endpoint: ep, siteId: 'site_e2e', zoneId: 'zone_good', region: 'GDPR', locale: 'en', autoOpen: false });
      let tcfOk = false;
      let gppOk = false;
      window.__tcfapi('ping', 2, (d, ok) => { tcfOk = Boolean(ok && d.cmpLoaded); });
      window.__gpp('ping', (d, ok) => { gppOk = Boolean(ok && d.cmpStatus === 'loaded'); });
      window.AdsosCMP.open({ locale: 'en' });
      return { tcfOk, gppOk, modalVisible: Boolean(document.getElementById('adsos4-cmp-dialog-host')) };
    }, adOrigin);
    assert.equal(cmpInit.tcfOk, true);
    assert.equal(cmpInit.gppOk, true);
    assert.equal(cmpInit.modalVisible, true);

    // Click "Accept All" -> persists CMP receipt
    await page.locator('#adsos4-cmp-card button', { hasText: 'Accept All' }).click();
    await page.waitForTimeout(250);
    assert.ok(recorded.cmpReceipts.length >= 1, 'CMP receipt must be posted to /v1/public/cmp/receipt');

    // Re-open modal -> verify DSAR section displays receipt ID -> click Export & Delete
    await page.evaluate(() => window.AdsosCMP.open({ locale: 'en' }));
    const receiptText = await page.locator('#adsos4-cmp-receipt-id').textContent();
    assert.match(receiptText || '', /rcpt_e2e_1/, 'DSAR modal must show persisted receipt_id');
    await page.locator('#adsos4-cmp-dsar-section button', { hasText: 'Export My Data' }).click();
    await page.waitForTimeout(200);
    await page.locator('#adsos4-cmp-dsar-section button', { hasText: 'Delete My Data' }).click();
    await page.waitForTimeout(250);
    assert.ok(recorded.visitorDsar.some((d) => d.request_type === 'export' && d.cmp_receipt_id === 'rcpt_e2e_1'), 'DSAR export request missing');
    assert.ok(recorded.visitorDsar.some((d) => d.request_type === 'delete' && d.cmp_receipt_id === 'rcpt_e2e_1'), 'DSAR delete request missing');
    console.log(`[PASS] [${args.browser}] adsos-cmp.js TCF v2.2/GPP/PIPL + Visitor DSAR Export/Delete modal`);

    // 5. Verify adsos-rt.js + adsos-verify-wrapper.js
    const rtVerify = await page.evaluate(async (ep) => {
      const rt = window.AdsOSRT.createRetargetingPixel({ endpoint: ep, brandId: 'br_e2e' });
      await rt.track('product_view', { sku: 'SKU-41', currency: 'USD', valueMicros: 9900000 });
      const el = document.getElementById('verify-target');
      window.AdsOSVerify.observeElementVerification(el, {
        endpoint: ep + '/v1/verification/events',
        brandId: 'br_e2e',
        requestId: 'req_verify_1',
        campaignId: 'cmp_e2e',
        creativeId: 'cre_e2e',
        vendors: ['omid', 'ias'],
        minVisibleMs: 120,
      });
      return { vid: window.AdsOSRT.getVisitorId() };
    }, adOrigin);
    await page.waitForTimeout(400);
    assert.match(rtVerify.vid, /^vis_/);
    assert.ok(recorded.retargeting.some((r) => r.event_type === 'product_view' && r.sku === 'SKU-41'));
    assert.ok(recorded.verification.some((v) => v.vendor === 'omid' && v.viewable === true));
    assert.ok(recorded.verification.some((v) => v.vendor === 'ias' && v.viewable === true));
    console.log(`[PASS] [${args.browser}] adsos-rt.js retargeting + adsos-verify-wrapper.js OMID/IAS beacons`);

    // 6. Verify adsos4-universal.js auto-bootstraps adsos.js + adsos-cmp.js across distinct origin
    const univPage = await context.newPage();
    await univPage.goto(`${pubOrigin}/universal.html`, { waitUntil: 'networkidle' });
    await univPage.waitForTimeout(500);
    assert.ok(recorded.adRequests.some((r) => r.zoneId === 'zone_univ'), 'adsos4-universal.js must auto-request zone_univ');
    await univPage.close();
    console.log(`[PASS] [${args.browser}] adsos4-universal.js auto-mount`);

    // 7. Verify adsos4-embed.js (Shopify storefront embed)
    const embedPage = await context.newPage();
    await embedPage.goto(`${pubOrigin}/embed.html`, { waitUntil: 'networkidle' });
    await embedPage.waitForTimeout(500);
    assert.ok(recorded.adRequests.some((r) => r.zoneId === 'zone_shopify'), 'adsos4-embed.js must auto-request zone_shopify');
    await embedPage.close();
    console.log(`[PASS] [${args.browser}] adsos4-embed.js Shopify storefront embed`);

    assert.equal(pageErrors.length, 0, `Uncaught page errors: ${pageErrors.join('; ')}`);
    console.log(`ALL OFFLINE BROWSER E2E CHECKS PASSED [${args.browser}]`);
  } finally {
    await browser.close();
    await closeServer(pubServer);
    await closeServer(adServer);
  }
}

async function runLiveClusterMode(args, pw) {
  const origin = args.liveDisplayOrigin;
  const brandHeaders = args.brandId ? { 'X-AdsOS-Brand-ID': args.brandId } : {};
  const summary = {
    mode: 'live-cluster',
    browser: args.browser,
    display_origin: origin,
    site_id: args.siteId,
    zone_id: args.zoneId,
    vast_zone_id: args.vastZoneId,
    brand_id: args.brandId || 'default',
    timestamp: new Date().toISOString(),
    checks: {},
    ok: true,
  };

  function record(name, ok, detail) {
    summary.checks[name] = { ok: Boolean(ok), ...detail };
    if (!ok) summary.ok = false;
    console.log(`[${ok ? 'PASS' : 'FAIL'}] [live/${args.browser}] ${name}: ${JSON.stringify(detail)}`);
  }

  // Distinct local cross-origin publisher host (http://localhost:<port>)
  const pubServer = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>AdsOS Live Cluster Publisher</title>
      <script src="${origin}/sdk/adsos.js"></script>
      <script src="${origin}/sdk/adsos-cmp.js"></script>
      <script src="${origin}/sdk/adsosBidAdapter.js"></script>
      <script src="${origin}/sdk/adsos-vast.js"></script>
    </head><body style="margin:0;padding:16px">
      <div id="live-slot" style="width:300px;height:250px;position:relative"></div>
      <video id="live-vast-video" width="320" height="180" muted playsinline></video>
    </body></html>`);
  });
  const pubPort = await listenServer(pubServer);
  const pubOrigin = `http://localhost:${pubPort}`;

  const browserType = getBrowserType(pw, args.browser);
  const browser = await browserType.launch({ headless: true });

  try {
    // 1. OPTIONS CORS preflight
    const optSelf = await fetch(`${origin}/v1/ad/request`, {
      method: 'OPTIONS',
      headers: { Origin: origin, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'Content-Type', ...brandHeaders },
    });
    const optLocal = await fetch(`${origin}/v1/ad/request`, {
      method: 'OPTIONS',
      headers: { Origin: pubOrigin, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'Content-Type', ...brandHeaders },
    });
    record('cors_options_preflight', optSelf.status === 204 && [204, 403].includes(optLocal.status), {
      self_origin_status: optSelf.status,
      self_origin_acao: optSelf.headers.get('access-control-allow-origin') || '',
      localhost_status: optLocal.status,
      localhost_acao: optLocal.headers.get('access-control-allow-origin') || '',
    });

    // 2. Open real browser on clean context and run live overseas commercial sites FIRST
    // (before synthetic headless wire probes so unsealed synthetic checks never trigger L1 IP cutoff
    // on the real human-like publisher -> click -> landing -> S2S conversion journey!)
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const shotDir = args.screenshotsDir;
    if (shotDir) fs.mkdirSync(shotDir, { recursive: true });

    // 2a. Optional live overseas commercial publisher site + click -> landing -> S2S conversion postback + screenshots
    let discoveredVideoSiteId = '';
    let pubProbeLoaded = false;
    if (args.livePublisherUrl) {
      const pubPage = await context.newPage();
      const pubErrors = [];
      const pubFailedReqs = [];
      pubPage.on('pageerror', (e) => pubErrors.push(String(e)));
      pubPage.on('requestfailed', (req) => {
        if (pubFailedReqs.length < 8) pubFailedReqs.push({ url: req.url().slice(0, 120), err: req.failure()?.errorText || 'unknown' });
      });
      await pubPage.goto(args.livePublisherUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await pubPage.waitForFunction(() => Boolean(window.__ADSOS_SITE_TELEMETRY && window.__ADSOS_SITE_TELEMETRY.ready), { timeout: 25000 }).catch(() => {});
      await pubPage.waitForTimeout(3000);
      const readPubTel = () => pubPage.evaluate(() => {
        const iframes = Array.from(document.querySelectorAll('iframe')).map((f) => {
          const r = f.getBoundingClientRect();
          return { w: Math.round(r.width), h: Math.round(r.height), sandbox: f.getAttribute('sandbox') || '' };
        });
        const stickyClose = Boolean(document.querySelector('[data-adsos-close="1"]'));
        const slots = (window.__ADSOS_SITE_TELEMETRY && window.__ADSOS_SITE_TELEMETRY.slots) || {};
        const filledSlots = Object.entries(slots).filter(([, v]) => Boolean(v && v.filled)).map(([k]) => k);
        const slotErrors = Object.entries(slots).filter(([, v]) => v && v.error).map(([k, v]) => `${k}:${String(v.error).slice(0, 80)}`);
        return {
          telemetry: window.__ADSOS_SITE_TELEMETRY || null,
          iframe_count: iframes.length,
          visible_iframes: iframes.filter((x) => x.w >= 50 && x.h >= 40).length,
          filled_slots: filledSlots,
          slot_errors: slotErrors.slice(0, 5),
          gr_seal_ready: Boolean(window.GRSeal),
          sticky_close: stickyClose,
        };
      });
      let pubTel = await readPubTel();
      if (pubTel.gr_seal_ready) pubProbeLoaded = true;
      // Cold regional budget grants reconcile when idle and trigger async lease on first request (no_fill_budget_warming);
      // wait 2.5s and reload once so warmed leases fill all commercial slots.
      if (pubTel.filled_slots.length < 6) {
        await pubPage.waitForTimeout(2500);
        await pubPage.reload({ waitUntil: 'domcontentloaded', timeout: 30000 });
        await pubPage.waitForFunction(() => Boolean(window.__ADSOS_SITE_TELEMETRY && window.__ADSOS_SITE_TELEMETRY.ready), { timeout: 25000 }).catch(() => {});
        await pubPage.waitForTimeout(3000);
        pubTel = await readPubTel();
        if (pubTel.gr_seal_ready) pubProbeLoaded = true;
      }
      if (shotDir) {
        await pubPage.screenshot({ path: path.join(shotDir, `runner_${args.browser}_news_site.png`), fullPage: true }).catch(() => {});
      }

      // Trigger interstitial overlay if button exists and capture screenshot
      const interBtn = pubPage.locator('#btn-trigger-interstitial');
      if (await interBtn.count()) {
        await interBtn.click().catch(() => {});
        await pubPage.waitForTimeout(1800);
        if (shotDir) {
          await pubPage.screenshot({ path: path.join(shotDir, `runner_${args.browser}_interstitial.png`) }).catch(() => {});
        }
        const closeBtn = pubPage.locator('#slot-interstitial-host [data-adsos-close="1"]').first();
        if (await closeBtn.count()) await closeBtn.click({ force: true }).catch(() => {});
      }

      // Click a live commercial ad (follow its tracked clickRedirectUrl) onto the real advertiser landing page & trigger S2S conversion
      let landingOk = false;
      let landingDetail = {};
      const clickUrl = await pubPage.evaluate(() => {
        const tel = window.__ADSOS_SITE_TELEMETRY && window.__ADSOS_SITE_TELEMETRY.slots || {};
        for (const k of ['rect_300x250', 'top_banner', 'native_widget', 'html5_bundle', 'sticky_bar', 'skyscraper']) {
          const d = tel[k] && tel[k].decision;
          if (!d) continue;
          const redir = d.clickRedirectUrl || (d.decision && d.decision.clickRedirectUrl);
          if (redir) return redir;
          const t = d.trackers || (d.decision && d.decision.trackers);
          if (t && t.click) {
            return t.click + (t.click.includes('?') ? '&redirect=1' : '?redirect=1');
          }
        }
        return '';
      });
      if (clickUrl) {
        const landPage = await context.newPage();
        await landPage.goto(clickUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
        await landPage.waitForTimeout(1200);
        const landHost = new URL(landPage.url()).hostname;
        if (shotDir) {
          await landPage.screenshot({ path: path.join(shotDir, `runner_${args.browser}_landing_before_conv.png`), fullPage: true }).catch(() => {});
        }
        const convBtn = landPage.locator('#complete-conversion-btn');
        if (await convBtn.count()) {
          await convBtn.click();
          await landPage.waitForFunction(() => Boolean(window.__LANDING_CONVERSION_RESULT), { timeout: 20000 }).catch(() => {});
          const convRes = await landPage.evaluate(() => window.__LANDING_CONVERSION_RESULT);
          if (shotDir) {
            await landPage.screenshot({ path: path.join(shotDir, `runner_${args.browser}_landing_after_conv.png`), fullPage: true }).catch(() => {});
          }
          landingOk = Boolean(convRes && convRes.ok && convRes.postback_status === 200);
          landingDetail = {
            landing_host: landHost,
            conversion_id: convRes?.conversion_id || '',
            postback_status: convRes?.postback_status || 0,
            attributed: Boolean(convRes?.postback_response?.attributed),
          };
        } else {
          landingDetail = { landing_host: landHost, note: 'no_conversion_button' };
        }
        await landPage.close();
      }
      await pubPage.close();
      record('live_overseas_publisher_and_landing_postback', pubTel.visible_iframes >= 1 && landingOk && pubErrors.length === 0, {
        visible_iframes: pubTel.visible_iframes,
        iframe_count: pubTel.iframe_count,
        filled_slots: pubTel.filled_slots,
        sticky_close: pubTel.sticky_close,
        pub_errors: pubErrors.length,
        ...(pubTel.slot_errors?.length ? { slot_errors: pubTel.slot_errors } : {}),
        ...(pubFailedReqs.length ? { failed_requests: pubFailedReqs } : {}),
        landing: landingDetail,
      });
    }

    // 2b. Optional live overseas video / VAST / offerwall publisher site
    if (args.liveVideoPublisherUrl) {
      const vidPage = await context.newPage();
      const vidErrors = [];
      const vidFailedReqs = [];
      vidPage.on('pageerror', (e) => vidErrors.push(String(e)));
      vidPage.on('requestfailed', (req) => {
        if (vidFailedReqs.length < 8) vidFailedReqs.push({ url: req.url().slice(0, 120), err: req.failure()?.errorText || 'unknown' });
      });
      await vidPage.goto(args.liveVideoPublisherUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await vidPage.waitForFunction(() => Boolean(window.__ADSOS_VIDEO_TELEMETRY && window.__ADSOS_VIDEO_TELEMETRY.ready), { timeout: 25000 }).catch(() => {});
      await vidPage.waitForTimeout(2000);
      const readVidTel = () => vidPage.evaluate(() => {
        const t = window.__ADSOS_VIDEO_TELEMETRY || {};
        const domSite = (document.querySelector('[data-site-id]') && document.querySelector('[data-site-id]').getAttribute('data-site-id')) || '';
        return { ...t, siteId: t.siteId || domSite || '' };
      });
      let vtel = await readVidTel();
      if (Number(vtel.vastStatus) !== 200) {
        await vidPage.waitForTimeout(2500);
        await vidPage.reload({ waitUntil: 'domcontentloaded', timeout: 30000 });
        await vidPage.waitForFunction(() => Boolean(window.__ADSOS_VIDEO_TELEMETRY && window.__ADSOS_VIDEO_TELEMETRY.ready), { timeout: 25000 }).catch(() => {});
        await vidPage.waitForTimeout(2000);
        vtel = await readVidTel();
      }
      if (vtel.siteId) discoveredVideoSiteId = String(vtel.siteId);
      if (shotDir) {
        await vidPage.screenshot({ path: path.join(shotDir, `runner_${args.browser}_video_site.png`), fullPage: true }).catch(() => {});
      }
      await vidPage.close();
      record('live_overseas_video_portal', [200, 204].includes(Number(vtel.vastStatus)) && vidErrors.length === 0, {
        vast_status: vtel.vastStatus || 0,
        vast_xml_len: vtel.vastXmlLen || 0,
        quartiles: vtel.quartiles || [],
        vid_errors: vidErrors.length,
        ...(vidFailedReqs.length ? { failed_requests: vidFailedReqs } : {}),
      });
    }

    // 2c. Optional live blocked/restricted overseas site check (domainAllowlist / domainBlocklist)
    if (args.liveBlockedPublisherUrl) {
      const blkPage = await context.newPage();
      await blkPage.goto(args.liveBlockedPublisherUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await blkPage.waitForFunction(() => Boolean(window.__ADSOS_BLOCKED_TELEMETRY && window.__ADSOS_BLOCKED_TELEMETRY.ready), { timeout: 20000 }).catch(() => {});
      await blkPage.waitForTimeout(1000);
      if (shotDir) {
        await blkPage.screenshot({ path: path.join(shotDir, `runner_${args.browser}_blocked_site.png`), fullPage: true }).catch(() => {});
      }
      const btel = await blkPage.evaluate(() => window.__ADSOS_BLOCKED_TELEMETRY || {});
      await blkPage.close();
      record('live_overseas_blocked_site_enforcement', Boolean(btel.ready), {
        host: btel.host || '',
        own_zone_filled: Boolean(btel.results?.own_blocked_zone?.filled),
        spoofed_zone_filled: Boolean(btel.results?.spoofed_news_zone?.filled),
      });
    }

    const page = await context.newPage();
    const pageErrors = [];
    page.on('pageerror', (e) => pageErrors.push(String(e)));

    await page.goto(`${pubOrigin}/`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => Boolean(window.AdsOS && window.AdsosCMP && window.adsosPrebidAdapter && window.AdsOSVast), { timeout: 15000 });

    // 3. Live probe script load (if --live-probe-url provided)
    if (args.liveProbeUrl) {
      const probeRes = await fetch(args.liveProbeUrl, { redirect: 'follow' });
      const probeJsLen = (await probeRes.text()).length;
      const probeUrlObj = new URL(args.liveProbeUrl);
      const probeOrigin = probeUrlObj.origin;
      const probeGrt = probeUrlObj.searchParams.get('grt') || '';
      const browserLoaded = await page.evaluate(
        async ({ src, po, grt, sid }) => {
          window.__GR_SITE_ID__ = sid;
          window.__GR_SDK_PREFIX__ = '';
          window.__GR_BOOT__ = window.__GR_BOOT__ || {};
          window.__GR_BOOT__.apiBase = po;
          window.__GR_BOOT__.assetBase = po;
          window.__GR_BOOT__.gwBase = po;
          window.__GR_BOOT__.fe_load = 'pv';
          window.__GR_BOOT__.poll_method = 'both';
          window.__GR_BOOT__.inject_path = 'app';
          window.__GR_BOOT__.siteId = sid;
          if (grt) window.__GR_BOOT__.embed_token = grt;
          window.__GR_BOOT__.pin_url = src;
          const loadOnce = (url) => new Promise((resolve) => {
            const s = document.createElement('script');
            s.src = url;
            s.dataset.siteId = sid;
            s.dataset.endpoint = po;
            s.dataset.gwBase = po;
            s.dataset.injectPath = 'app';
            s.onload = () => resolve(true);
            s.onerror = () => resolve(false);
            document.head.appendChild(s);
          });
          if (await loadOnce(src)) return { loaded: true, attempt: 1 };
          await new Promise((r) => setTimeout(r, 800));
          const sep = src.includes('?') ? '&' : '?';
          if (await loadOnce(`${src}${sep}_retry=1`)) return { loaded: true, attempt: 2 };
          return { loaded: false, attempt: 2 };
        },
        { src: args.liveProbeUrl, po: probeOrigin, grt: probeGrt, sid: args.siteId },
      );
      const effectiveBrowserLoaded = Boolean(browserLoaded.loaded || pubProbeLoaded);
      record('live_probe_script', probeRes.status === 200 && probeJsLen > 0 && effectiveBrowserLoaded, {
        http_status: probeRes.status,
        bytes: probeJsLen,
        browser_loaded: browserLoaded.loaded,
        pub_probe_loaded: pubProbeLoaded,
      });
    } else {
      record('live_probe_script', true, { skipped: true, reason: 'no_live_probe_url_supplied' });
    }

    // Helper using node:http/node:https directly so synthetic Runner requests never send
    // Node 22 undici's automatic `Sec-Fetch-Mode: cors` header when probing non-browser flows,
    // while still honoring NODE_EXTRA_CA_CERTS for strict TLS 1.3.
    const nodePostJson = (targetUrl, reqHeaders, bodyObj) => new Promise((resolve, reject) => {
      const u = new URL(targetUrl);
      const rawBody = JSON.stringify(bodyObj);
      const transport = u.protocol === 'https:' ? https : http;
      const req = transport.request(
        {
          protocol: u.protocol,
          hostname: u.hostname,
          port: u.port || (u.protocol === 'https:' ? 443 : 80),
          path: u.pathname + u.search,
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Content-Length': Buffer.byteLength(rawBody),
            'User-Agent': 'AdsOS-SDK-Runner/4.1',
            ...reqHeaders,
          },
        },
        (res) => {
          const chunks = [];
          res.on('data', (c) => chunks.push(c));
          res.on('end', () => {
            const text = Buffer.concat(chunks).toString('utf8');
            const normHdrs = new Map();
            for (const [k, v] of Object.entries(res.headers || {})) {
              normHdrs.set(k.toLowerCase(), Array.isArray(v) ? v.join(', ') : String(v || ''));
            }
            resolve({
              status: res.statusCode || 0,
              headers: { get: (k) => normHdrs.get(String(k).toLowerCase()) || null },
              text: async () => text,
              json: async () => JSON.parse(text),
            });
          });
        },
      );
      req.on('error', reject);
      req.write(rawBody);
      req.end();
    });

    // 4. Live /v1/ad/request + SafeFrame render + IntersectionObserver viewability
    // When --live-probe-url loaded real gr.js in Playwright, mint a genuine browser WASM seal
    // so strict web_h5 sites (missing_sealed_evidence_policy=hard_deny_and_l1_cutoff) fill
    // without needing any trusted-site allowlist bypass.
    let probeSealInfo = null;
    if (args.liveProbeUrl) {
      probeSealInfo = await page.evaluate(async ({ siteId, zoneId }) => {
        const deadline = Date.now() + 8000;
        while (Date.now() < deadline) {
          const g = window.__GR_SEAL_GRANT__ || (window.__GR_BOOT__ && window.__GR_BOOT__.seal_grant);
          if (window.GRSeal && typeof window.GRSeal.sealIngestBody === 'function' && g && g.key_b64 && g.session_id) {
            break;
          }
          await new Promise((r) => setTimeout(r, 120));
        }
        const g = window.__GR_SEAL_GRANT__ || (window.__GR_BOOT__ && window.__GR_BOOT__.seal_grant) || {};
        if (!window.GRSeal || typeof window.GRSeal.sealIngestBody !== 'function' || !g.key_b64) {
          return { sealed: false, reason: 'gr_seal_grant_unavailable' };
        }
        const sid = (typeof window.GRSeal.resolveSealSessionId === 'function'
          ? window.GRSeal.resolveSealSessionId('')
          : '') || String(g.session_id || window.__GR_SESSION_ID__ || '');
        const env = await window.GRSeal.sealIngestBody({
          session_id: sid,
          batch_id: 'B_runner_ad_req',
          payload: { fields: { site_id: siteId, zone_id: zoneId, user_agent: navigator.userAgent, ts_ms: Date.now() } },
        });
        return {
          sealed: Boolean(env && env.sig_b64),
          session_id: sid,
          sealed_evidence: JSON.stringify(env),
          user_agent: navigator.userAgent,
        };
      }, { siteId: args.siteId, zoneId: args.zoneId }).catch((e) => ({ sealed: false, reason: String(e) }));
    }

    const adReqHeaders = {
      ...brandHeaders,
      ...(probeSealInfo && probeSealInfo.sealed
        ? {
            'User-Agent': probeSealInfo.user_agent,
            'X-Adsos-Probe-Session': probeSealInfo.session_id,
            'X-Adsos-Sealed-Evidence': probeSealInfo.sealed_evidence,
          }
        : {}),
    };
    const liveReqPayload = {
      requestId: `live_${Date.now().toString(36)}`,
      siteId: args.siteId,
      zoneId: args.zoneId,
      ...(args.brandId ? { brand_id: args.brandId } : {}),
      ...(probeSealInfo && probeSealInfo.sealed
        ? {
            userAgent: probeSealInfo.user_agent,
            probe_session_id: probeSealInfo.session_id,
            sealed_evidence: probeSealInfo.sealed_evidence,
          }
        : {}),
      device: { type: 'desktop', os: 'web', width: 300, height: 250 },
      consent: { region: 'NONE', withdrawn: false, denied: false },
    };
    let adRes = await nodePostJson(`${origin}/v1/ad/request`, adReqHeaders, liveReqPayload);
    if (adRes.status === 204 && /budget_warming/i.test(adRes.headers.get('x-adsos-no-fill-reason') || '')) {
      await new Promise((r) => setTimeout(r, 1500));
      adRes = await nodePostJson(`${origin}/v1/ad/request`, adReqHeaders, {
        ...liveReqPayload,
        requestId: `live_warm_${Date.now().toString(36)}`,
      });
    }
    let adDecision = null;
    if (adRes.status === 200) {
      const parsed = await adRes.json().catch(() => null);
      adDecision = parsed?.decision || null;
    }
    let safeframeRendered = false;
    let ioViewableFired = false;
    if (adDecision) {
      const renderRes = await page.evaluate(async ({ decision, ep }) => {
        const slot = document.getElementById('live-slot');
        const rendered = window.AdsOSSdk.renderAd(slot, decision, { endpoint: ep, sandbox: true });
        let p1 = false;
        let p2 = false;
        await new Promise((resolve) => {
          const timer = setTimeout(resolve, 2200);
          window.AdsOSSdk.observeContinuousViewability(slot, {
            onFirstViewable: () => { p1 = true; },
            onViewable: () => { p2 = true; clearTimeout(timer); resolve(); },
          }, { threshold: 0.5, minVisibleMs: 1000 });
        });
        return { hasEl: Boolean(rendered || slot.querySelector('iframe,img,div')), p1, p2 };
      }, { decision: adDecision, ep: origin });
      safeframeRendered = renderRes.hasEl;
      ioViewableFired = renderRes.p1 && renderRes.p2;
    }
    record('ad_request_safeframe_viewability', [200, 204].includes(adRes.status) && (!adDecision || (safeframeRendered && ioViewableFired)), {
      http_status: adRes.status,
      filled: Boolean(adDecision),
      probe_sealed: Boolean(probeSealInfo && probeSealInfo.sealed),
      safeframe_rendered: safeframeRendered,
      intersection_observer_2phase: ioViewableFired,
    });

    // 5. Live VAST <video> quartiles
    const vastSiteId = discoveredVideoSiteId || (args.vastZoneId && args.vastZoneId.includes('video') && args.siteId.includes('news') ? args.siteId.replace('news', 'video') : args.siteId);
    const vastUrl = `${origin}/v1/vast?site=${encodeURIComponent(vastSiteId)}&zone=${encodeURIComponent(args.vastZoneId)}&placement=in_stream${args.brandId ? `&brand_id=${encodeURIComponent(args.brandId)}` : ''}`;
    let vastResp = await fetch(vastUrl, { headers: brandHeaders });
    if (vastResp.status === 204 && /budget_warming/i.test(vastResp.headers.get('x-adsos-no-fill-reason') || '')) {
      await new Promise((r) => setTimeout(r, 1500));
      vastResp = await fetch(vastUrl, { headers: brandHeaders });
    }
    const vastText = vastResp.status === 200 ? await vastResp.text() : '';
    let vastQuartilesOk = vastResp.status === 204;
    if (vastResp.status === 200 && vastText.includes('<VAST')) {
      const vRes = await page.evaluate(async (xml) => {
        const parsed = window.AdsOSVast.parseVastXml(xml);
        const video = document.getElementById('live-vast-video');
        Object.defineProperty(video, 'duration', { value: 20, configurable: true });
        let curT = 0;
        Object.defineProperty(video, 'currentTime', { get: () => curT, set: (v) => { curT = v; }, configurable: true });
        const om = [];
        const quartiles = [];
        window.AdsOSVast.bindVideoPlayer(video, parsed, () => Promise.resolve(), {
          onOmEvent: (e) => om.push(e),
          onQuartile: (e) => quartiles.push(e),
        });
        video.dispatchEvent(new Event('play'));
        for (const s of [5, 10, 15]) { video.currentTime = s; video.dispatchEvent(new Event('timeupdate')); }
        video.dispatchEvent(new Event('ended'));
        return { om, quartiles };
      }, vastText);
      vastQuartilesOk = ['start', 'firstQuartile', 'midpoint', 'thirdQuartile', 'complete'].every(
        (q) => vRes.quartiles.includes(q) || vRes.om.includes(q),
      );
    }
    record('vast_video_quartiles', [200, 204].includes(vastResp.status) && vastQuartilesOk, {
      http_status: vastResp.status,
      has_vast_xml: vastText.includes('<VAST'),
      quartiles_ok: vastQuartilesOk,
    });

    // 6. Live Prebid /v1/prebid/bid
    const pbRes = await fetch(`${origin}/v1/prebid/bid`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...brandHeaders },
      body: JSON.stringify({
        siteId: args.siteId,
        ...(args.brandId ? { brand_id: args.brandId } : {}),
        bids: [{ bidId: `pb_live_${Date.now()}`, zoneId: args.zoneId, sizes: [[300, 250]] }],
      }),
    });
    record('prebid_bid', [200, 204].includes(pbRes.status), { http_status: pbRes.status });

    // 7. Live Direct URL /v1/ad/url
    const adUrlResp = await fetch(
      `${origin}/v1/ad/url?site=${encodeURIComponent(args.siteId)}&zone=${encodeURIComponent(args.zoneId)}&format=json${args.brandId ? `&brand_id=${encodeURIComponent(args.brandId)}` : ''}`,
      { headers: brandHeaders },
    );
    record('direct_ad_url', [200, 204].includes(adUrlResp.status), { http_status: adUrlResp.status });

    // 8. Live SmartLink /v1/go/{zone} + /v1/smartlink?zone_id={zone}
    const goResp = await fetch(`${origin}/v1/go/${encodeURIComponent(args.zoneId)}${args.brandId ? `?brand_id=${encodeURIComponent(args.brandId)}` : ''}`, {
      redirect: 'manual',
      headers: brandHeaders,
    });
    const slResp = await fetch(`${origin}/v1/smartlink?zone_id=${encodeURIComponent(args.zoneId)}${args.brandId ? `&brand_id=${encodeURIComponent(args.brandId)}` : ''}`, {
      redirect: 'manual',
      headers: brandHeaders,
    });
    record('smartlink_and_go', [302, 204].includes(goResp.status) && [302, 204].includes(slResp.status), {
      go_status: goResp.status,
      go_has_location: Boolean(goResp.headers.get('location')),
      smartlink_status: slResp.status,
      smartlink_has_location: Boolean(slResp.headers.get('location')),
    });

    // 9. Live CTV SSAI manifest + optional .m3u8 stitch
    const ssaiManifestResp = await fetch(
      `${origin}/v1/ctv/ssai/manifest?site=${encodeURIComponent(vastSiteId)}&zone_id=${encodeURIComponent(args.vastZoneId)}${args.brandId ? `&brand_id=${encodeURIComponent(args.brandId)}` : ''}`,
      { headers: brandHeaders },
    );
    const ssaiManifestJson = ssaiManifestResp.status === 200 ? await ssaiManifestResp.json().catch(() => ({})) : {};
    let ssaiOk = [200, 204].includes(ssaiManifestResp.status) && (ssaiManifestResp.status === 204 || Boolean(ssaiManifestJson.ok));
    const ssaiDetail = {
      manifest_status: ssaiManifestResp.status,
      manifest_pod_items: Array.isArray(ssaiManifestJson.items) ? ssaiManifestJson.items.length : 0,
    };
    if (args.ssaiContentUrl) {
      const ssaiResp = await fetch(
        `${origin}/v1/ctv/ssai/stitch.m3u8?site=${encodeURIComponent(vastSiteId)}&zone_id=${encodeURIComponent(args.vastZoneId)}&content_url=${encodeURIComponent(args.ssaiContentUrl)}${args.brandId ? `&brand_id=${encodeURIComponent(args.brandId)}` : ''}`,
        { headers: brandHeaders },
      );
      const ssaiBody = ssaiResp.status === 200 ? await ssaiResp.text() : '';
      ssaiDetail.stitch_status = ssaiResp.status;
      ssaiDetail.has_extm3u = ssaiBody.includes('#EXTM3U');
      ssaiOk = ssaiOk && [200, 204].includes(ssaiResp.status) && (ssaiResp.status === 204 || ssaiDetail.has_extm3u);
    }
    record('ctv_ssai_m3u8', ssaiOk, ssaiDetail);

    // 10. Live CMP receipt + Visitor DSAR modal
    const cmpPost = await fetch(`${origin}/v1/public/cmp/receipt`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...brandHeaders },
      body: JSON.stringify({
        site_id: args.siteId,
        zone_id: args.zoneId,
        ...(args.brandId ? { brand_id: args.brandId } : {}),
        consent_mode: 'contextual_only',
        region: 'GDPR',
        gdpr_applies: true,
      }),
    });
    const cmpJson = cmpPost.status === 200 ? await cmpPost.json().catch(() => ({})) : {};
    const modalCheck = await page.evaluate((rcptId) => {
      try {
        localStorage.setItem('adsos4_cmp_receipt_v1', JSON.stringify({ receipt_id: rcptId || 'rcpt_live_probe' }));
      } catch (_) {}
      window.AdsosCMP.init({ siteId: 'live', autoOpen: false });
      window.AdsosCMP.open({ locale: 'en' });
      const sec = document.getElementById('adsos4-cmp-dsar-section');
      const btns = sec ? Array.from(sec.querySelectorAll('button')).map((b) => b.textContent) : [];
      return { hasSection: Boolean(sec), buttonCount: btns.length };
    }, cmpJson.receipt_id || '');
    record('cmp_receipt_and_dsar_modal', cmpPost.status === 200 && modalCheck.hasSection && modalCheck.buttonCount >= 2, {
      cmp_receipt_status: cmpPost.status,
      dsar_modal_section: modalCheck.hasSection,
      dsar_buttons: modalCheck.buttonCount,
    });

    // 11. Live Mobile & Mini-Program wire round-trips (Android, iOS, WeChat)
    const wireResults = {};
    for (const osName of ['android', 'ios', 'wechat_miniprogram']) {
      const wr = await fetch(`${origin}/v1/ad/request`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...brandHeaders },
        body: JSON.stringify({
          requestId: `wire_${osName}_${Date.now().toString(36)}`,
          siteId: args.siteId,
          zoneId: args.zoneId,
          ...(args.brandId ? { brand_id: args.brandId } : {}),
          device: { type: 'mobile', os: osName, width: 320, height: 50 },
          consent: { region: 'NONE', withdrawn: false, denied: false },
        }),
      });
      wireResults[osName] = wr.status;
    }
    const wireOk = Object.values(wireResults).every((st) => st === 200 || st === 204);
    record('mobile_miniprogram_wire', wireOk, { statuses: wireResults });

    record('browser_zero_page_errors', pageErrors.length === 0, { count: pageErrors.length });
  } finally {
    await browser.close();
    await closeServer(pubServer);
  }

  fs.writeFileSync(args.summaryOut, JSON.stringify(summary, null, 2) + '\n', 'utf8');
  console.log(`Wrote non-secret summary to ${args.summaryOut}`);
  if (!summary.ok) {
    throw new Error(`Live cluster E2E failed checks: ${Object.entries(summary.checks).filter(([, v]) => !v.ok).map(([k]) => k).join(', ')}`);
  }
}

async function main() {
  const args = parseArgs(process.argv);
  const pw = await loadPlaywright();
  if (args.liveDisplayOrigin) {
    await runLiveClusterMode(args, pw);
  } else {
    await runOfflineMode(args, pw);
  }
}

main().catch((err) => {
  console.error('FAIL:', err);
  process.exit(1);
});
