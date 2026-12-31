#!/usr/bin/env node
/**
 * AdsOS 4.1 Real Safari (macOS safaridriver W3C WebDriver) 24-Web-Style E2E Verifier (T04).
 *
 * Drives REAL Apple Safari.app via `/usr/bin/safaridriver` (NOT Playwright WebKit!)
 * against an offline distinct-origin publisher + ad fixture server, verifying all 24
 * `web_h5` styles (display, real Safari PNG screenshot pixel variance, click, and
 * tracked impression/click events) with zero external npm dependencies.
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const assetsRoot = path.join(repoRoot, 'v4', 'websdk', 'assets');

const WEB_24_STYLES = [
  { style: '300x250', mode: 'slot', w: 300, h: 250, pres: 'banner' },
  { style: '336x280', mode: 'slot', w: 336, h: 280, pres: 'banner' },
  { style: '728x90', mode: 'slot', w: 728, h: 90, pres: 'banner' },
  { style: '970x250', mode: 'slot', w: 970, h: 250, pres: 'banner' },
  { style: '970x90', mode: 'slot', w: 970, h: 90, pres: 'banner' },
  { style: '320x50', mode: 'slot', w: 320, h: 50, pres: 'banner' },
  { style: '320x100', mode: 'slot', w: 320, h: 100, pres: 'banner' },
  { style: '160x600', mode: 'slot', w: 160, h: 600, pres: 'banner' },
  { style: '300x600', mode: 'slot', w: 300, h: 600, pres: 'banner' },
  { style: 'native', mode: 'slot', w: 560, h: 200, pres: 'native_widget' },
  { style: 'interstitial', mode: 'slot', w: 320, h: 480, pres: 'interstitial' },
  { style: 'sticky_bar', mode: 'slot', w: 320, h: 50, pres: 'sticky_bar' },
  { style: 'anchor', mode: 'slot', w: 320, h: 50, pres: 'anchor' },
  { style: 'in_page_push', mode: 'slot', w: 340, h: 100, pres: 'in_page_push' },
  { style: 'popunder', mode: 'slot', w: 300, h: 250, pres: 'popunder' },
  { style: 'smartlink', mode: 'smartlink', w: 320, h: 180, pres: 'smartlink' },
  { style: 'parallax', mode: 'slot', w: 320, h: 280, pres: 'parallax' },
  { style: 'interscroller', mode: 'slot', w: 320, h: 280, pres: 'interscroller' },
  { style: 'expandable', mode: 'slot', w: 320, h: 120, pres: 'expandable' },
  { style: 'carousel', mode: 'slot', w: 460, h: 260, pres: 'carousel' },
  { style: 'skin_wallpaper', mode: 'slot', w: 640, h: 240, pres: 'skin_wallpaper' },
  { style: 'vast', mode: 'vast', w: 480, h: 270, pres: 'in_stream' },
  { style: 'vmap', mode: 'vmap', w: 480, h: 270, pres: 'in_stream' },
  { style: 'rewarded', mode: 'slot', w: 320, h: 480, pres: 'rewarded_card' },
];

const CRC32_TABLE = (() => {
  const tbl = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    tbl[n] = c >>> 0;
  }
  return tbl;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC32_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const t = Buffer.from(type, 'ascii');
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
  return Buffer.concat([len, t, data, crc]);
}

function makePatternPng(w, h) {
  const stride = w * 4;
  const raw = Buffer.alloc((stride + 1) * h);
  for (let y = 0; y < h; y++) {
    const row = y * (stride + 1);
    raw[row] = 0;
    for (let x = 0; x < w; x++) {
      const p = row + 1 + x * 4;
      const band = ((x >> 4) + (y >> 4)) % 3;
      raw[p] = band === 0 ? 37 : band === 1 ? 248 : 15;
      raw[p + 1] = band === 0 ? 99 : band === 1 ? 250 : 23;
      raw[p + 2] = band === 0 ? 235 : band === 1 ? 252 : 42;
      raw[p + 3] = 255;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

// Deterministic 160x90 0.4s H.264 SMPTE color-bar MP4 clip (decodes natively in Real Apple Safari).
const TINY_SMPTE_MP4 = Buffer.from(
  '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',
  'base64',
);

function pngPixelStddev(buf, cropRect = null) {
  assert.ok(buf.length > 33, 'PNG too small');
  let off = 8;
  let w = 0;
  let h = 0;
  let ct = 6;
  const idats = [];
  while (off + 8 <= buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.subarray(off + 4, off + 8).toString('ascii');
    if (type === 'IHDR') {
      w = buf.readUInt32BE(off + 8);
      h = buf.readUInt32BE(off + 12);
      ct = buf[off + 17];
    } else if (type === 'IDAT') {
      idats.push(buf.subarray(off + 8, off + 8 + len));
    } else if (type === 'IEND') {
      break;
    }
    off += 12 + len;
  }
  const bpp = ct === 6 ? 4 : 3;
  const stride = w * bpp;
  const data = zlib.inflateSync(Buffer.concat(idats));
  const recon = Buffer.alloc(h * stride);
  for (let y = 0; y < h; y++) {
    const f = data[y * (stride + 1)];
    for (let x = 0; x < stride; x++) {
      const raw = data[y * (stride + 1) + 1 + x];
      const a = x >= bpp ? recon[y * stride + x - bpp] : 0;
      const b = y > 0 ? recon[(y - 1) * stride + x] : 0;
      const c = x >= bpp && y > 0 ? recon[(y - 1) * stride + x - bpp] : 0;
      let v = raw;
      if (f === 1) v = (raw + a) & 0xff;
      else if (f === 2) v = (raw + b) & 0xff;
      else if (f === 3) v = (raw + ((a + b) >> 1)) & 0xff;
      else if (f === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        v = (raw + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c)) & 0xff;
      }
      recon[y * stride + x] = v;
    }
  }
  let x0 = 0;
  let y0 = 0;
  let x1 = w;
  let y1 = h;
  if (cropRect) {
    if (!cropRect.width || !cropRect.height || cropRect.width < 20 || cropRect.height < 20) {
      return 0;
    }
    const sx = cropRect.viewportW > 0 ? w / cropRect.viewportW : (cropRect.dpr || 1);
    const sy = cropRect.viewportH > 0 ? h / cropRect.viewportH : (cropRect.dpr || 1);
    x0 = Math.max(0, Math.min(w - 1, Math.floor(cropRect.x * sx)));
    y0 = Math.max(0, Math.min(h - 1, Math.floor(cropRect.y * sy)));
    x1 = Math.max(x0 + 1, Math.min(w, Math.ceil((cropRect.x + cropRect.width) * sx)));
    y1 = Math.max(y0 + 1, Math.min(h, Math.ceil((cropRect.y + cropRect.height) * sy)));
    if (x1 - x0 < 10 || y1 - y0 < 10) return 0;
  }
  let sumLum = 0;
  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  const n = (x1 - x0) * (y1 - y0);
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const idx = y * stride + x * bpp;
      const r = recon[idx];
      const g = recon[idx + 1];
      const b = recon[idx + 2];
      sumR += r;
      sumG += g;
      sumB += b;
      sumLum += 0.299 * r + 0.587 * g + 0.114 * b;
    }
  }
  const meanLum = sumLum / Math.max(1, n);
  const meanR = sumR / Math.max(1, n);
  const meanG = sumG / Math.max(1, n);
  const meanB = sumB / Math.max(1, n);
  let varLum = 0;
  let varR = 0;
  let varG = 0;
  let varB = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const idx = y * stride + x * bpp;
      const r = recon[idx];
      const g = recon[idx + 1];
      const b = recon[idx + 2];
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      varLum += (lum - meanLum) * (lum - meanLum);
      varR += (r - meanR) * (r - meanR);
      varG += (g - meanG) * (g - meanG);
      varB += (b - meanB) * (b - meanB);
    }
  }
  const lumStd = Math.sqrt(varLum / Math.max(1, n));
  const rgbStd = Math.max(Math.sqrt(varR / Math.max(1, n)), Math.sqrt(varG / Math.max(1, n)), Math.sqrt(varB / Math.max(1, n)));
  return Math.max(lumStd, rgbStd);
}

function startFixtureServers() {
  const recorded = { events: [], vastEvents: [] };
  const adServer = http.createServer((req, res) => {
    const origin = req.headers.origin;
    if (origin) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-AdsOS-Brand-ID, Idempotency-Key');
    }
    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }
    const adOrigin = `http://127.0.0.1:${adServer.address().port}`;
    const u = new URL(req.url || '/', adOrigin);
    if (u.pathname.startsWith('/sdk/')) {
      const f = path.join(assetsRoot, path.basename(u.pathname));
      if (fs.existsSync(f)) {
        res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
        res.end(fs.readFileSync(f));
        return;
      }
    }
    const mPng = u.pathname.match(/^\/assets\/creative-(\d+)x(\d+)\.png$/);
    if (mPng) {
      res.writeHead(200, { 'Content-Type': 'image/png' });
      res.end(makePatternPng(Number(mPng[1]), Number(mPng[2])));
      return;
    }
    if (u.pathname === '/assets/ad.mp4') {
      const rangeHdr = req.headers.range;
      if (rangeHdr) {
        const m = String(rangeHdr).match(/bytes=(\d+)-(\d*)/);
        const start = m ? Math.min(TINY_SMPTE_MP4.length - 1, parseInt(m[1], 10)) : 0;
        const end = m && m[2] ? Math.min(TINY_SMPTE_MP4.length - 1, parseInt(m[2], 10)) : TINY_SMPTE_MP4.length - 1;
        res.writeHead(206, {
          'Content-Type': 'video/mp4',
          'Accept-Ranges': 'bytes',
          'Content-Range': `bytes ${start}-${end}/${TINY_SMPTE_MP4.length}`,
          'Content-Length': String(end - start + 1),
          'Cache-Control': 'no-store',
        });
        res.end(TINY_SMPTE_MP4.subarray(start, end + 1));
        return;
      }
      res.writeHead(200, {
        'Content-Type': 'video/mp4',
        'Accept-Ranges': 'bytes',
        'Content-Length': String(TINY_SMPTE_MP4.length),
        'Cache-Control': 'no-store',
      });
      res.end(TINY_SMPTE_MP4);
      return;
    }
    if (u.pathname === '/v1/sdk/config') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, policy_version: 1 }));
      return;
    }
    if (u.pathname === '/v1/vmap') {
      res.writeHead(200, { 'Content-Type': 'application/xml; charset=utf-8' });
      res.end(`<?xml version="1.0" encoding="UTF-8"?><vmap:VMAP xmlns:vmap="http://www.iab.net/videosuite/vmap" version="1.0"><vmap:AdBreak timeOffset="start" breakType="linear" breakId="pre_1"><vmap:AdSource id="s1"><vmap:AdTagURI templateType="vast3"><![CDATA[${adOrigin}/v1/vast?zone=zone_vmap]]></vmap:AdTagURI></vmap:AdSource></vmap:AdBreak></vmap:VMAP>`);
      return;
    }
    if (u.pathname === '/v1/vast') {
      res.writeHead(200, { 'Content-Type': 'application/xml; charset=utf-8' });
      res.end(`<?xml version="1.0" encoding="UTF-8"?><VAST version="4.2"><Ad id="safari_vast"><InLine><AdSystem>AdsOS 4.1</AdSystem><AdTitle>Safari VAST</AdTitle><Impression><![CDATA[${adOrigin}/v1/vast/event?ev=impression]]></Impression><Creatives><Creative><Linear><Duration>00:00:15</Duration><TrackingEvents><Tracking event="start"><![CDATA[${adOrigin}/v1/vast/event?ev=start]]></Tracking></TrackingEvents><VideoClicks><ClickThrough><![CDATA[${adOrigin}/v1/click?rid=safari_vast]]></ClickThrough><ClickTracking><![CDATA[${adOrigin}/v1/vast/event?ev=click]]></ClickTracking></VideoClicks><MediaFiles><MediaFile delivery="progressive" type="video/mp4" width="160" height="90"><![CDATA[${adOrigin}/assets/ad.mp4]]></MediaFile></MediaFiles></Linear></Creative></Creatives></InLine></VAST>`);
      return;
    }
    if (u.pathname === '/v1/vast/event') {
      recorded.vastEvents.push(u.searchParams.get('ev') || 'event');
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{"ok":true}');
      return;
    }
    if (u.pathname.startsWith('/v1/go/')) {
      recorded.events.push({ event_type: 'impression', via: 'smartlink' });
      recorded.events.push({ event_type: 'click', via: 'smartlink' });
      res.writeHead(302, { Location: `${adOrigin}/smartlink-landing` });
      res.end();
      return;
    }
    if (u.pathname === '/smartlink-landing') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<!DOCTYPE html><html><body style="background:linear-gradient(135deg,#0f172a,#2563eb);color:#fff;padding:32px;font-family:-apple-system,sans-serif"><h1 id="landed">SmartLink Reached in Real Safari</h1></body></html>');
      return;
    }
    if (u.pathname === '/v1/click' || u.pathname === '/v1/imp' || u.pathname === '/v1/view') {
      const et = u.pathname.includes('click') ? 'click' : u.pathname.includes('imp') ? 'impression' : 'viewability';
      recorded.events.push({ event_type: et, rid: u.searchParams.get('rid') || '' });
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('ok');
      return;
    }
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      let body = {};
      try { body = JSON.parse(raw || '{}'); } catch (_) {}
      if (u.pathname === '/v1/events/batch') {
        for (const ev of body.events || []) recorded.events.push(ev);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, accepted: (body.events || []).length }));
        return;
      }
      if (u.pathname === '/v1/ad/request') {
        const z = body.zoneId || body.zone_id || '300x250';
        const spec = WEB_24_STYLES.find((s) => s.style === z) || WEB_24_STYLES[0];
        const rid = `saf_${spec.style}_${Date.now()}`;
        const decision = {
          requestId: rid,
          auctionId: `auc_${rid}`,
          campaignId: 'cmp_safari',
          creativeId: `cre_${spec.style}`,
          billingModel: 'CPM',
          presentation: spec.pres,
          format: spec.style,
          width: spec.w,
          height: spec.h,
          kind: spec.style === 'native' ? 'native_assets' : spec.style === 'carousel' ? 'dpa' : 'image',
          imageUrl: `${adOrigin}/assets/creative-${spec.w}x${spec.h}.png`,
          title: `Safari ${spec.style}`,
          body: 'Real Safari WebDriver verification creative',
          cta: 'Learn More',
          sponsor: 'AdsOS',
          sandbox: true,
          landingUrl: `${adOrigin}/v1/click?rid=${rid}`,
          products: spec.style === 'carousel'
            ? [
                { sku: 'S1', title: 'Item 1', priceMicros: 99000000, imageUrl: `${adOrigin}/assets/creative-200x150.png`, landingUrl: `${adOrigin}/v1/click?rid=${rid}` },
                { sku: 'S2', title: 'Item 2', priceMicros: 129000000, imageUrl: `${adOrigin}/assets/creative-200x150.png`, landingUrl: `${adOrigin}/v1/click?rid=${rid}` },
              ]
            : undefined,
          rewardPolicy: spec.style === 'rewarded' ? { rewardItem: 'Gems', rewardAmount: 100, verifyMode: 'client_timer' } : undefined,
          compliance: { ad_label_required: true, ad_label_text: 'Ad', one_click_close_required: true },
          trackers: {
            impression: `${adOrigin}/v1/imp?rid=${rid}&exp=1999999999&sig=s`,
            viewability: `${adOrigin}/v1/view?rid=${rid}&exp=1999999999&sig=s`,
            click: `${adOrigin}/v1/click?rid=${rid}&exp=1999999999&sig=s`,
          },
        };
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, requestId: rid, decision }));
        return;
      }
      res.writeHead(404);
      res.end('not found');
    });
  });

  const pubServer = http.createServer((req, res) => {
    const adOrigin = `http://127.0.0.1:${adServer.address().port}`;
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>Safari 24-Style E2E</title>
      <script src="${adOrigin}/sdk/adsos.js"></script>
      <script src="${adOrigin}/sdk/adsos-vast.js"></script>
      </head><body style="margin:0;padding:16px;background:#f8fafc">
      <div id="host" style="position:relative"></div>
      <div id="vast-card" style="display:none;width:480px;height:270px;background:#0f172a;color:#fff;padding:16px"></div>
      </body></html>`);
  });

  return { adServer, pubServer, recorded };
}

async function wd(base, method, endpoint, body) {
  const r = await fetch(`${base}${endpoint}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) {
    throw new Error(`WebDriver ${method} ${endpoint} HTTP ${r.status}: ${JSON.stringify(data)}`);
  }
  return data.value;
}

async function main() {
  let reportOut = '';
  let screenshotsDir = '';
  for (let i = 2; i < process.argv.length; i++) {
    if (process.argv[i] === '--web24-report-out' && process.argv[i + 1]) reportOut = process.argv[++i];
    else if (process.argv[i] === '--screenshots-dir' && process.argv[i + 1]) screenshotsDir = process.argv[++i].trim();
  }
  if (screenshotsDir) fs.mkdirSync(path.resolve(screenshotsDir), { recursive: true });

  const { adServer, pubServer, recorded } = startFixtureServers();
  await new Promise((r) => adServer.listen(0, '127.0.0.1', r));
  await new Promise((r) => pubServer.listen(0, '127.0.0.1', r));
  const adOrigin = `http://127.0.0.1:${adServer.address().port}`;
  const pubOrigin = `http://127.0.0.1:${pubServer.address().port}`;

  const wdPort = 4444;
  const wdBase = `http://127.0.0.1:${wdPort}`;
  const driver = spawn('/usr/bin/safaridriver', ['-p', String(wdPort)], { stdio: ['ignore', 'pipe', 'pipe'] });
  let driverLogs = '';
  driver.stdout.on('data', (d) => (driverLogs += d.toString()));
  driver.stderr.on('data', (d) => (driverLogs += d.toString()));

  let sessionId = '';
  try {
    // Wait for safaridriver readiness
    const readyDeadline = Date.now() + 15000;
    let ready = false;
    while (Date.now() < readyDeadline) {
      try {
        const res = await fetch(`${wdBase}/status`);
        if (res.ok) { ready = true; break; }
      } catch (_) {}
      await new Promise((r) => setTimeout(r, 250));
    }
    assert.ok(ready, `safaridriver did not become ready: ${driverLogs}`);

    const sess = await wd(wdBase, 'POST', '/session', { capabilities: { alwaysMatch: { browserName: 'safari' } } });
    sessionId = sess.sessionId;
    const browserVersion = (sess.capabilities && sess.capabilities.browserVersion) || 'safari';
    await wd(wdBase, 'POST', `/session/${sessionId}/window/rect`, { width: 1280, height: 900 });

    const report = {
      schema_version: 'adsos41.traffic_style_evidence.v1',
      traffic_type: 'web_h5',
      render_engine_class: 'real_browser_engine',
      browser: 'safari',
      channel: 'safari-real-safaridriver',
      browser_version: browserVersion,
      platform: `${process.platform}/${process.arch}`,
      evidence_mode: 'real',
      generated_at: new Date().toISOString(),
      styles_total: WEB_24_STYLES.length,
      styles_passed: 0,
      styles: {},
    };
    const failures = [];

    const saveShot = (styleName, buf) => {
      if (!screenshotsDir) return '';
      const fn = `web24_safari_real_${styleName}.png`;
      fs.writeFileSync(path.join(path.resolve(screenshotsDir), fn), buf);
      return fn;
    };

    const getElementCropRect = async (selectors) => {
      return await wd(wdBase, 'POST', `/session/${sessionId}/execute/sync`, {
        script: `
          const sels = arguments[0];
          const isVis = (el) => {
            if (!el || !el.getBoundingClientRect) return false;
            const cs = getComputedStyle(el);
            if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity || '1') <= 0.01) return false;
            const r = el.getBoundingClientRect();
            return r.width >= 20 && r.height >= 20;
          };
          for (const sel of sels) {
            for (const el of document.querySelectorAll(sel)) {
              if (!isVis(el)) continue;
              const r = el.getBoundingClientRect();
              return {
                x: r.left,
                y: r.top,
                width: r.width,
                height: r.height,
                dpr: window.devicePixelRatio || 1,
                viewportW: window.innerWidth,
                viewportH: window.innerHeight,
              };
            }
          }
          return null;
        `,
        args: [selectors],
      });
    };

    for (const spec of WEB_24_STYLES) {
      const evStart = recorded.events.length;
      const vastStart = recorded.vastEvents.length;
      if (spec.mode === 'smartlink') {
        await wd(wdBase, 'POST', `/session/${sessionId}/url`, { url: `${adOrigin}/v1/go/smartlink` });
        await new Promise((r) => setTimeout(r, 300));
        const cropRect = await getElementCropRect(['#landed']);
        const shotBuf = Buffer.from(await wd(wdBase, 'GET', `/session/${sessionId}/screenshot`), 'base64');
        const shotFile = saveShot(spec.style, shotBuf);
        const stddev = pngPixelStddev(shotBuf, cropRect);
        const slice = recorded.events.slice(evStart);
        const ok = Boolean(cropRect) && stddev > 5 && slice.some((e) => e.event_type === 'click');
        report.styles[spec.style] = {
          status: ok ? 'PASS' : 'FAIL',
          rendered: Boolean(cropRect) && stddev > 5,
          clicked: slice.some((e) => e.event_type === 'click'),
          events_count: slice.length,
          pixel_stddev: Number(stddev.toFixed(2)),
          ...(shotFile ? { screenshot: shotFile } : {}),
        };
        if (ok) report.styles_passed++; else failures.push(`${spec.style}: stddev=${stddev.toFixed(2)} crop=${JSON.stringify(cropRect)}`);
      } else if (spec.mode === 'vast' || spec.mode === 'vmap') {
        await wd(wdBase, 'POST', `/session/${sessionId}/url`, { url: `${pubOrigin}/` });
        const info = await wd(wdBase, 'POST', `/session/${sessionId}/execute/async`, {
          script: `
            const [ep, mode, done] = arguments;
            (async () => {
              let vastXml = '';
              let breaks = 0;
              if (mode === 'vmap') {
                const vmapRaw = await (await fetch(window.AdsOSVast.buildVmapUrl(ep, { siteId: 'site_s', zoneId: 'vmap' }))).text();
                const parsed = window.AdsOSVast.parseVmapXml(vmapRaw);
                breaks = parsed.length;
                vastXml = await (await fetch(parsed[0].adTagUri)).text();
              } else {
                vastXml = await (await fetch(window.AdsOSVast.buildVastUrl(ep, 'site_s', 'vast', 'in_stream'))).text();
              }
              const resolved = await window.AdsOSVast.resolveVastXml(vastXml);
              const mediaFiles = resolved.mediaFiles || [];
              const mp4 = mediaFiles.find((m) => String(m.type || '').includes('mp4')) || mediaFiles[0];
              if (!mp4 || !mp4.url) throw new Error('VAST missing real video/mp4 MediaFile');
              const card = document.getElementById('vast-card');
              card.style.display = 'block';
              card.style.position = 'relative';
              card.style.padding = '0';
              card.innerHTML = '<video id="vast-video" muted playsinline width="480" height="270" style="display:block;width:480px;height:270px;background:#000"></video>';
              const video = document.getElementById('vast-video');
              video.muted = true;
              video.playsInline = true;
              video.src = mp4.url;
              video.load();
              window.AdsOSVast.bindVideoPlayer(video, resolved, (u) => fetch(u), {
                endpoint: ep,
                controlsContainer: card,
              });
              await Promise.race([
                new Promise((resolve) => {
                  if (video.readyState >= 2) return resolve();
                  video.addEventListener('loadeddata', resolve, { once: true });
                  video.addEventListener('error', resolve, { once: true });
                }),
                new Promise((r) => setTimeout(r, 3000)),
              ]);
              await Promise.race([video.play().catch(() => {}), new Promise((r) => setTimeout(r, 800))]);
              await new Promise((r) => setTimeout(r, 250));
              await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
              const qual = typeof video.getVideoPlaybackQuality === 'function' ? video.getVideoPlaybackQuality() : null;
              const decodedFrames = Number((qual && qual.totalVideoFrames) || video.webkitDecodedFrameCount || 0);
              const videoDecoded =
                Number(video.readyState || 0) >= 2 &&
                Number(video.videoWidth || 0) > 0 &&
                (Number(video.currentTime || 0) > 0 || Boolean(video.ended) || decodedFrames > 0);
              done({
                breaks,
                videoDecoded,
                readyState: Number(video.readyState || 0),
                videoWidth: Number(video.videoWidth || 0),
                currentTime: Number(video.currentTime || 0),
                decodedFrames,
                mediaType: mp4.type || '',
              });
            })().catch((e) => done({ error: String(e) }));
          `,
          args: [adOrigin, spec.mode],
        });
        const cropRect = await getElementCropRect(['#vast-video', '#vast-card']);
        let shotBuf = Buffer.from(await wd(wdBase, 'GET', `/session/${sessionId}/screenshot`), 'base64');
        let stddev = pngPixelStddev(shotBuf, cropRect);
        if (stddev <= 5) {
          await new Promise((r) => setTimeout(r, 400));
          shotBuf = Buffer.from(await wd(wdBase, 'GET', `/session/${sessionId}/screenshot`), 'base64');
          stddev = pngPixelStddev(shotBuf, cropRect);
        }
        const shotFile = saveShot(spec.style, shotBuf);
        // Perform real WebDriver click on the VAST IMA Learn More CTA (fail closed on click error!)
        const mainHandle = await wd(wdBase, 'GET', `/session/${sessionId}/window`);
        let clickError = '';
        try {
          const ctaEls = await wd(wdBase, 'POST', `/session/${sessionId}/elements`, {
            using: 'css selector',
            value: '#vast-card [data-adsos-vast-click="1"]',
          });
          if (!Array.isArray(ctaEls) || ctaEls.length === 0) {
            clickError = 'missing_vast_cta_button';
          } else {
            const elId = ctaEls[0]['element-6066-11e4-a52e-4f735466cecf'] || ctaEls[0].ELEMENT;
            if (!elId) throw new Error('missing_element_id_for_vast_cta');
            await wd(wdBase, 'POST', `/session/${sessionId}/element/${elId}/click`, {});
          }
        } catch (err) {
          clickError = String(err.message || err);
        }
        const vastClkDeadline = Date.now() + 2000;
        while (
          Date.now() < vastClkDeadline &&
          !recorded.events.slice(evStart).some((e) => e.event_type === 'click') &&
          !recorded.vastEvents.slice(vastStart).includes('click')
        ) {
          await new Promise((r) => setTimeout(r, 100));
        }
        const handles = await wd(wdBase, 'GET', `/session/${sessionId}/window/handles`).catch(() => []);
        if (Array.isArray(handles) && handles.length > 1) {
          for (const h of handles) {
            if (h !== mainHandle) {
              await wd(wdBase, 'POST', `/session/${sessionId}/window`, { handle: h }).catch(() => {});
              await wd(wdBase, 'DELETE', `/session/${sessionId}/window`).catch(() => {});
            }
          }
          await wd(wdBase, 'POST', `/session/${sessionId}/window`, { handle: mainHandle }).catch(() => {});
        }
        const slice = recorded.events.slice(evStart);
        const vastSlice = recorded.vastEvents.slice(vastStart);
        const hasClk = slice.some((e) => e.event_type === 'click') || vastSlice.includes('click');
        const ok =
          !info.error &&
          !clickError &&
          Boolean(info.videoDecoded) &&
          Boolean(cropRect) &&
          stddev > 5 &&
          hasClk &&
          vastSlice.length >= 1 &&
          (spec.mode !== 'vmap' || info.breaks >= 1);
        report.styles[spec.style] = {
          status: ok ? 'PASS' : 'FAIL',
          rendered: Boolean(cropRect) && stddev > 5,
          video_decoded: Boolean(info.videoDecoded),
          clicked: hasClk,
          events_count: slice.length + vastSlice.length,
          pixel_stddev: Number(stddev.toFixed(2)),
          ...(shotFile ? { screenshot: shotFile } : {}),
          ...(clickError ? { click_error: clickError } : {}),
        };
        if (ok) report.styles_passed++;
        else failures.push(`${spec.style}: ${JSON.stringify(info)} clickErr=${clickError} stddev=${stddev.toFixed(2)} hasClk=${hasClk}`);
      } else {
        await wd(wdBase, 'POST', `/session/${sessionId}/url`, { url: `${pubOrigin}/` });
        await wd(wdBase, 'POST', `/session/${sessionId}/execute/async`, {
          script: `
            const [ep, styleName, w, h, done] = arguments;
            (async () => {
              const host = document.getElementById('host');
              host.setAttribute('style', 'width:' + w + 'px;height:' + h + 'px;position:relative');
              await window.AdsOS.init({ endpoint: ep, siteId: 'site_safari', zoneId: styleName, slot: host });
              const deadline = Date.now() + 2500;
              const isPaintReady = () => {
                const roots = [host, ...Array.from(document.querySelectorAll('[data-adsos-format]'))];
                let sawImg = false;
                let allImgsLoaded = true;
                let sawOpaqueIframe = false;
                let sawVisibleContent = false;
                for (const root of roots) {
                  if (!root) continue;
                  for (const img of root.querySelectorAll('img')) {
                    sawImg = true;
                    if (!(img.complete && img.naturalWidth > 0)) allImgsLoaded = false;
                  }
                  for (const ifr of root.querySelectorAll('iframe')) {
                    const ir = ifr.getBoundingClientRect();
                    let doc = null;
                    try { doc = ifr.contentDocument; } catch (_) { doc = null; }
                    if (doc && doc.body) {
                      const fImgs = Array.from(doc.querySelectorAll('img'));
                      if (fImgs.length > 0) {
                        sawImg = true;
                        for (const fi of fImgs) {
                          if (!(fi.complete && fi.naturalWidth > 0)) allImgsLoaded = false;
                        }
                      } else if (ir.width > 10 && ir.height > 10 && (doc.body.innerText || doc.body.textContent || '').trim().length > 0) {
                        sawVisibleContent = true;
                      }
                    } else if (ir.width > 10 && ir.height > 10) {
                      sawOpaqueIframe = true;
                    }
                  }
                  const rr = root.getBoundingClientRect();
                  if (rr.width > 10 && rr.height > 10 && (root.innerText || root.textContent || '').trim().length > 0) {
                    sawVisibleContent = true;
                  }
                }
                const mediaAttrReady =
                  host.getAttribute('data-adsos-media-ready') === '1' ||
                  host.getAttribute('data-rendered') === '1';
                if (sawImg && allImgsLoaded && (!sawOpaqueIframe || mediaAttrReady)) return true;
                if (sawOpaqueIframe && mediaAttrReady) return true;
                if (!sawImg && !sawOpaqueIframe && sawVisibleContent) return true;
                return false;
              };
              while (Date.now() < deadline && !isPaintReady()) {
                await new Promise((r) => setTimeout(r, 50));
              }
              await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
              setTimeout(() => done({ ok: true }), 250);
            })().catch((e) => done({ error: String(e) }));
          `,
          args: [adOrigin, spec.style, spec.w, spec.h],
        });
        const cropRect = await getElementCropRect([
          '#host iframe',
          '[data-adsos-format] iframe',
          '[data-adsos-format]',
          '#host',
        ]);
        let shotBuf = Buffer.from(await wd(wdBase, 'GET', `/session/${sessionId}/screenshot`), 'base64');
        let stddev = pngPixelStddev(shotBuf, cropRect);
        if (stddev <= 5) {
          await new Promise((r) => setTimeout(r, 400));
          shotBuf = Buffer.from(await wd(wdBase, 'GET', `/session/${sessionId}/screenshot`), 'base64');
          stddev = pngPixelStddev(shotBuf, cropRect);
        }
        const shotFile = saveShot(spec.style, shotBuf);
        // Perform a real W3C WebDriver click on an interactive ad element (NO body fallback, NO silent catch!).
        const mainHandle = await wd(wdBase, 'GET', `/session/${sessionId}/window`);
        let clickError = '';
        let switchedFrame = false;
        try {
          const iframes = await wd(wdBase, 'POST', `/session/${sessionId}/elements`, { using: 'css selector', value: 'iframe' });
          if (Array.isArray(iframes) && iframes.length > 0) {
            await wd(wdBase, 'POST', `/session/${sessionId}/frame`, { id: iframes[0] });
            switchedFrame = true;
            let clickedEl = null;
            for (const sel of ['#creative-cta, [data-adsos-cta], [data-adsos-native-cta], [data-adsos-push-cta], a[href]', 'img']) {
              const found = await wd(wdBase, 'POST', `/session/${sessionId}/elements`, { using: 'css selector', value: sel });
              if (Array.isArray(found) && found.length > 0) {
                clickedEl = found[0];
                break;
              }
            }
            if (!clickedEl) {
              throw new Error('no_clickable_creative_target_in_iframe');
            }
            const elId = clickedEl['element-6066-11e4-a52e-4f735466cecf'] || clickedEl.ELEMENT;
            if (!elId) throw new Error('missing_element_id_in_iframe');
            await wd(wdBase, 'POST', `/session/${sessionId}/element/${elId}/click`, {});
          } else {
            let clickedEl = null;
            for (const sel of [
              '[data-adsos-cta], [data-adsos-native-cta], [data-adsos-push-cta], [data-adsos-format] a[href], #host a[href]',
              '[data-adsos-format] img, #host img',
            ]) {
              const found = await wd(wdBase, 'POST', `/session/${sessionId}/elements`, { using: 'css selector', value: sel });
              if (Array.isArray(found) && found.length > 0) {
                clickedEl = found[0];
                break;
              }
            }
            if (!clickedEl) {
              throw new Error('no_clickable_creative_target_inline');
            }
            const elId = clickedEl['element-6066-11e4-a52e-4f735466cecf'] || clickedEl.ELEMENT;
            if (!elId) throw new Error('missing_element_id_inline');
            await wd(wdBase, 'POST', `/session/${sessionId}/element/${elId}/click`, {});
          }
        } catch (err) {
          clickError = String(err.message || err);
        } finally {
          if (switchedFrame) {
            await wd(wdBase, 'POST', `/session/${sessionId}/frame`, { id: null }).catch(() => {});
          }
        }
        // Wait briefly for tracked click + impression events; close any popup tab opened by click
        const clkDeadline = Date.now() + 1800;
        while (Date.now() < clkDeadline && !recorded.events.slice(evStart).some((e) => e.event_type === 'click')) {
          await new Promise((r) => setTimeout(r, 100));
        }
        const handles = await wd(wdBase, 'GET', `/session/${sessionId}/window/handles`).catch(() => []);
        if (Array.isArray(handles) && handles.length > 1) {
          for (const h of handles) {
            if (h !== mainHandle) {
              await wd(wdBase, 'POST', `/session/${sessionId}/window`, { handle: h }).catch(() => {});
              await wd(wdBase, 'DELETE', `/session/${sessionId}/window`).catch(() => {});
            }
          }
          await wd(wdBase, 'POST', `/session/${sessionId}/window`, { handle: mainHandle }).catch(() => {});
        }
        const slice = recorded.events.slice(evStart);
        const hasImp = slice.some((e) => e.event_type === 'impression' || e.event_type === 'impression_get' || e.event_type === 'viewability');
        const hasClk = slice.some((e) => e.event_type === 'click');
        const ok = !clickError && Boolean(cropRect) && stddev > 5 && hasImp && hasClk;
        report.styles[spec.style] = {
          status: ok ? 'PASS' : 'FAIL',
          rendered: Boolean(cropRect) && stddev > 5,
          clicked: hasClk,
          impression_recorded: hasImp,
          events_count: slice.length,
          pixel_stddev: Number(stddev.toFixed(2)),
          ...(shotFile ? { screenshot: shotFile } : {}),
          ...(clickError ? { click_error: clickError } : {}),
        };
        if (ok) report.styles_passed++;
        else failures.push(`${spec.style}: crop=${JSON.stringify(cropRect)} stddev=${stddev.toFixed(2)} imp=${hasImp} clk=${hasClk} clickErr=${clickError}`);
      }
    }

    if (reportOut) {
      fs.mkdirSync(path.dirname(path.resolve(reportOut)), { recursive: true });
      fs.writeFileSync(reportOut, JSON.stringify(report, null, 2) + '\n', 'utf8');
    }
    assert.equal(failures.length, 0, `Real Safari 24-style audit failed:\n  - ${failures.join('\n  - ')}`);
    console.log(`[PASS] [safari/${browserVersion}] Real Safari (safaridriver) 24/24 Web styles verified!`);
  } finally {
    if (sessionId) await wd(wdBase, 'DELETE', `/session/${sessionId}`).catch(() => {});
    driver.kill('SIGTERM');
    adServer.close();
    pubServer.close();
  }
}

main().catch((err) => {
  console.error('FAIL:', err);
  process.exit(1);
});
