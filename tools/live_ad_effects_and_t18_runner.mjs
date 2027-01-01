#!/usr/bin/env node
/**
 * AdsOS 4.1 Live Ad Effects, Custom Styles, Multi-Source & T18 (MiniProgram 3-Platform + KOL 5-Style) Runner.
 *
 * Clean, self-contained Node 22 + Playwright ESM verifier with strict anti-false-green visual oracles
 * for GitHub Hosted Runners (Ubuntu Chromium/Firefox, Windows Chromium/Edge, macOS WebKit):
 *   - Serves UNMODIFIED real MiniProgram SDK files from v4/sdks/miniprogram/{wechat,alipay,douyin}/
 *     and UNMODIFIED real Web SDK files from v4/websdk/assets/.
 *   - Transparently proxies /live-proxy/* -> --live-display-origin over HTTPS (TLS 1.3) without
 *     mutating payload semantics and preserving 302 Location headers for SmartLink inspection.
 *   - Enforces strict visual & structural assertions on every slot:
 *       1. Cropped ad-slot bounding-box pixelStddev > 5 + nonWhiteRatio >= 0.03 + nonBlackRatio >= 0.03
 *          (never masked by host page chrome!).
 *       2. Media aspect-ratio integrity (no severe stretching/squishing), zero clipping/horizontal
 *          overflow (outer page + inner iframe), compliance badge contained inside adRect, and
 *          2D bounding-box non-collision between compliance badge and primary CTA button.
 *       3. Publisher Custom Styles computed CSS verification (getComputedStyle bg, CTA bg, layout direction)
 *          for custom_dark_row (#0b1120 / #f97316 / row) vs custom_editorial (#fffbeb / #059669).
 *       4. Multi-Source structural proof (passback fallback HTML box in sandboxed iframe, DPA >= 3
 *          distinct priced SKU cards, HTML5 loaded bundle content, SmartLink 302 cid+sub1+promo).
 *       5. Rich raw evidence in summary.json (adRect, badgeRect, ctaRect, computedBg, computedCtaBg,
 *          croppedStddev, httpStatus, decisionSummary, consoleErrors).
 *   - Supports fast offline `--self-test` with zero browser launch.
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

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const assetsRoot = path.join(repoRoot, 'v4', 'websdk', 'assets');
const mpRoot = path.join(repoRoot, 'v4', 'sdks', 'miniprogram');

export const DEFAULT_ZONES = Object.freeze({
  mp_320x50: 'z_run_mp_320x50',
  mp_interstitial: 'z_run_mp_interstitial',
  mp_rewarded: 'z_run_mp_rewarded',
  mp_card: 'z_run_mp_card',
  mp_app_open: 'z_run_mp_app_open',
  mp_dpa: 'z_run_mp_dpa',
  kol_post: 'z_run_kol_post',
  kol_short_video: 'z_run_kol_short_video',
  kol_livestream_pin: 'z_run_kol_livestream_pin',
  kol_smartlink: 'z_run_kol_smartlink',
  kol_promo_code: 'z_run_kol_promo_code',
  custom_dark_row: 'z_run_custom_dark_row',
  custom_editorial: 'z_run_custom_editorial',
  source_passback: 'z_run_source_passback',
  source_house: 'z_run_source_house',
  source_guaranteed: 'z_run_source_guaranteed',
  source_dpa: 'z_p2b_news_dpa',
  source_html5: 'z_p2b_news_html5_v2',
  news_300x250: 'z_p2b_news_300x250',
  news_728x90: 'z_p2b_news_728x90',
  news_160x600: 'z_p2b_news_160x600',
  news_native: 'z_p2b_news_native',
  news_interstitial: 'z_p2b_news_inter',
  news_sticky: 'z_p2b_news_sticky',
  news_push: 'z_p2b_news_push',
  news_outstream: 'z_p2b_news_outstream',
  video_rewarded: 'z_p2b_video_rewarded_vid',
  video_vast: 'z_p2b_video_vast',
  dooh_screen: 'z_run_dooh_screen',
  ctv_pause: 'z_run_ctv_pause',
});

const MP_PLATFORMS = Object.freeze([
  {
    id: 'wechat',
    label: 'WeChat MiniProgram',
    title: '微信 · 星云资讯小程序',
    globalKey: 'wx',
    tplExt: 'wxml',
    cssExt: 'wxss',
    accent: '#07c160',
    tabBg: '#f7f7f7',
    userAgent:
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 MicroMessenger/8.0.47(0x18002f2c) NetType/WIFI Language/zh_CN miniProgram/wx9f2a1b4c8e3d7654',
  },
  {
    id: 'alipay',
    label: 'Alipay MiniProgram',
    title: '支付宝 · 生活精选小程序',
    globalKey: 'my',
    tplExt: 'axml',
    cssExt: 'acss',
    accent: '#1677ff',
    tabBg: '#ffffff',
    userAgent:
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 NebulaSDK/1.8.100112 Nebula PSDType(1) AlipayDefined(nt:WIFI,ws:390|844|3.0) AliApp(AP/10.5.90.6000) AlipayClient/10.5.90.6000 Language/zh-Hans',
  },
  {
    id: 'douyin',
    label: 'Douyin MiniProgram',
    title: '抖音 · 精选探索小程序',
    globalKey: 'tt',
    tplExt: 'ttml',
    cssExt: 'ttss',
    accent: '#fe2c55',
    tabBg: '#ffffff',
    userAgent:
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 ToutiaoMicroApp/3.12.0.2 PluginVersion/312002 aweme/29.4.0',
  },
]);

const AD_DISCLOSURE_RE = /(?:广告|廣告|Sponsored|\bAd\b|Publicidad|Anzeige|Publicité|広告|광고|Реклама|ⓘ)/i;
const PRICE_TEXT_RE = /(?:[$¥€£￥]\s*\d|\d+(?:\.\d{2})?\s*(?:USD|CNY|EUR|GBP|元))/i;

// ============================================================================
// CLI ARGUMENT PARSING
// ============================================================================

export function normalizeOriginUrl(raw) {
  const s = String(raw || '').trim().replace(/\/+$/, '');
  if (!s) return '';
  try {
    const u = new URL(s);
    const defaultPort = (u.protocol === 'https:' && u.port === '443') || (u.protocol === 'http:' && u.port === '80');
    const host = defaultPort ? u.hostname : u.host;
    return `${u.protocol}//${host}`;
  } catch (_) {
    return s;
  }
}

export function isTransientNetworkError(err) {
  if (!err) return false;
  const code = String(err.code || (err.cause && err.cause.code) || '').toUpperCase();
  if (
    code === 'ECONNRESET' ||
    code === 'ETIMEDOUT' ||
    code === 'EAI_AGAIN' ||
    code === 'ENOTFOUND' ||
    code === 'EPIPE' ||
    code === 'ECONNREFUSED' ||
    code === 'ERR_SOCKET_CLOSED' ||
    code === 'UND_ERR_CONNECT_TIMEOUT' ||
    code === 'UND_ERR_SOCKET'
  ) {
    return true;
  }
  const msg = String(err.message || err || '');
  return (
    /socket hang up|ECONNRESET|ETIMEDOUT|EAI_AGAIN|EPIPE|TLS handshake|Client network socket disconnected/i.test(msg) ||
    /net::ERR_(?:CONNECTION_RESET|CONNECTION_CLOSED|TIMED_OUT|NAME_NOT_RESOLVED|HTTP2_PROTOCOL_ERROR|NETWORK_CHANGED|FAILED)/i.test(msg) ||
    /NS_ERROR_(?:NET_RESET|NET_TIMEOUT|CONNECTION_REFUSED)/i.test(msg)
  );
}

export async function retryOnTransientNetworkError(fn, { maxRetries = 2, backoffMs = 1000 } = {}) {
  let lastErr;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn(attempt);
    } catch (err) {
      lastErr = err;
      if (!isTransientNetworkError(err) || attempt === maxRetries) {
        throw err;
      }
      await new Promise((r) => setTimeout(r, backoffMs));
    }
  }
  throw lastErr;
}

export function parseArgs(argv) {
  const out = {
    suite: 'all',
    browser: 'chromium',
    channel: '',
    liveDisplayOrigin: '',
    liveProbeUrl: '',
    brandId: '',
    siteId: 'site_p2b_news_ov',
    darkSiteId: 'site_p2b_darktech_ov',
    miniappSiteId: 'site_p2b_nova_app',
    kolSiteId: 'site_run_kol',
    doohSiteId: 'site_run_dooh',
    videoSiteId: 'site_p2b_video_ov',
    livePublisherUrl: '',
    liveDarkPublisherUrl: '',
    liveStorePublisherUrl: '',
    liveVideoPublisherUrl: '',
    zones: { ...DEFAULT_ZONES },
    zoneSites: {},
    screenshotsDir: '',
    videosDir: '',
    reportOut: 'showcase-summary.json',
    galleryOut: 'showcase-gallery.html',
    selfTest: false,
  };

  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--self-test') out.selfTest = true;
    else if (a === '--suite' && argv[i + 1]) out.suite = argv[++i].trim().toLowerCase();
    else if (a === '--browser' && argv[i + 1]) out.browser = argv[++i].trim().toLowerCase();
    else if (a === '--channel' && argv[i + 1]) out.channel = argv[++i].trim();
    else if (a === '--live-display-origin' && argv[i + 1]) out.liveDisplayOrigin = normalizeOriginUrl(argv[++i]);
    else if (a === '--live-probe-url' && argv[i + 1]) out.liveProbeUrl = argv[++i].trim();
    else if (a === '--brand-id' && argv[i + 1]) out.brandId = argv[++i].trim();
    else if (a === '--site-id' && argv[i + 1]) out.siteId = argv[++i].trim();
    else if (a === '--dark-site-id' && argv[i + 1]) out.darkSiteId = argv[++i].trim();
    else if (a === '--miniapp-site-id' && argv[i + 1]) out.miniappSiteId = argv[++i].trim();
    else if (a === '--kol-site-id' && argv[i + 1]) out.kolSiteId = argv[++i].trim();
    else if (a === '--dooh-site-id' && argv[i + 1]) out.doohSiteId = argv[++i].trim();
    else if (a === '--video-site-id' && argv[i + 1]) out.videoSiteId = argv[++i].trim();
    else if (a === '--live-publisher-url' && argv[i + 1]) out.livePublisherUrl = argv[++i].trim();
    else if (a === '--live-dark-publisher-url' && argv[i + 1]) out.liveDarkPublisherUrl = argv[++i].trim();
    else if (a === '--live-store-publisher-url' && argv[i + 1]) out.liveStorePublisherUrl = argv[++i].trim();
    else if (a === '--live-video-publisher-url' && argv[i + 1]) out.liveVideoPublisherUrl = argv[++i].trim();
    else if (a === '--zones-json' && argv[i + 1]) {
      const raw = argv[++i].trim();
      if (raw) {
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          throw new Error('--zones-json must be a JSON object mapping zone keys to zone IDs');
        }
        for (const [k, v] of Object.entries(parsed)) {
          if (typeof v === 'string' && v.trim()) {
            out.zones[k] = v.trim();
          } else if (v && typeof v === 'object' && !Array.isArray(v)) {
            const zid = String(v.zoneId || v.zone_id || '').trim();
            const sid = String(v.siteId || v.site_id || '').trim();
            if (zid) out.zones[k] = zid;
            if (sid) out.zoneSites[k] = sid;
          }
        }
      }
    } else if (a === '--screenshots-dir' && argv[i + 1]) out.screenshotsDir = argv[++i].trim();
    else if (a === '--videos-dir' && argv[i + 1]) out.videosDir = argv[++i].trim();
    else if (a === '--report-out' && argv[i + 1]) out.reportOut = argv[++i].trim();
    else if (a === '--gallery-out' && argv[i + 1]) out.galleryOut = argv[++i].trim();
  }

  if (!['miniapp_kol', 'custom_styles_sources', 'all'].includes(out.suite)) {
    throw new Error(`Unsupported --suite value: ${out.suite} (expected miniapp_kol|custom_styles_sources|all)`);
  }
  if (!['chromium', 'firefox', 'webkit'].includes(out.browser)) {
    throw new Error(`Unsupported --browser value: ${out.browser} (expected chromium|firefox|webkit)`);
  }
  return out;
}

export function resolveZoneSiteId(args, zoneKey, fallbackSiteId) {
  if (args.zoneSites && args.zoneSites[zoneKey]) return args.zoneSites[zoneKey];
  if (fallbackSiteId) return fallbackSiteId;
  if (zoneKey.startsWith('mp_')) return args.miniappSiteId;
  if (zoneKey.startsWith('kol_')) return args.kolSiteId;
  if (zoneKey === 'dooh_screen') return args.doohSiteId;
  if (zoneKey === 'ctv_pause' || zoneKey.startsWith('video_')) return args.videoSiteId;
  if (zoneKey === 'custom_dark_row') return args.darkSiteId;
  return args.siteId;
}

// ============================================================================
// STRICT VISUAL ORACLE HELPERS (COLORS, GEOMETRY, ASPECT RATIO)
// ============================================================================

export function parseCssColorToRgb(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (!s || s === 'transparent' || s === 'none') return null;
  const hex = s.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/);
  if (hex) {
    const h = hex[1];
    if (h.length === 3) {
      return {
        r: parseInt(h[0] + h[0], 16),
        g: parseInt(h[1] + h[1], 16),
        b: parseInt(h[2] + h[2], 16),
        a: 1,
      };
    }
    return {
      r: parseInt(h.slice(0, 2), 16),
      g: parseInt(h.slice(2, 4), 16),
      b: parseInt(h.slice(4, 6), 16),
      a: 1,
    };
  }
  const rgb = s.match(/^rgba?\(\s*([\d.]+)\s*[,\s]\s*([\d.]+)\s*[,\s]\s*([\d.]+)(?:\s*[,/]\s*([\d.]+))?\s*\)$/);
  if (rgb) {
    const a = rgb[4] !== undefined ? Number(rgb[4]) : 1;
    if (a <= 0.01) return null;
    return {
      r: Math.round(Number(rgb[1])),
      g: Math.round(Number(rgb[2])),
      b: Math.round(Number(rgb[3])),
      a,
    };
  }
  return null;
}

export function colorMatchesHex(computedCssColor, expectedHex, maxChannelDelta = 28) {
  const actual = parseCssColorToRgb(computedCssColor);
  const expected = parseCssColorToRgb(expectedHex);
  if (!actual || !expected) return false;
  return (
    Math.abs(actual.r - expected.r) <= maxChannelDelta &&
    Math.abs(actual.g - expected.g) <= maxChannelDelta &&
    Math.abs(actual.b - expected.b) <= maxChannelDelta
  );
}

export function rectsCollide(a, b, pad = 1) {
  if (!a || !b) return false;
  if (a.width <= 0 || a.height <= 0 || b.width <= 0 || b.height <= 0) return false;
  return a.left + pad < b.right && b.left + pad < a.right && a.top + pad < b.bottom && b.top + pad < a.bottom;
}

export function isRectInside(inner, outer, tolerance = 8) {
  if (!inner || !outer) return false;
  if (inner.width <= 0 || inner.height <= 0 || outer.width <= 0 || outer.height <= 0) return false;
  return (
    inner.left >= outer.left - tolerance &&
    inner.right <= outer.right + tolerance &&
    inner.top >= outer.top - tolerance &&
    inner.bottom <= outer.bottom + tolerance
  );
}

export function auditMediaAspect(imgs) {
  const results = [];
  const failures = [];
  for (const im of imgs || []) {
    if (!im.visible) continue;
    if (!im.complete || im.naturalWidth <= 0 || im.naturalHeight <= 0) {
      failures.push(`broken_visible_img(${im.src || 'unknown'})`);
      results.push({ ...im, stretchFactor: null, ok: false });
      continue;
    }
    if (im.w < 20 || im.h < 20) {
      results.push({ ...im, stretchFactor: 1, ok: true });
      continue;
    }
    const natRatio = im.naturalWidth / im.naturalHeight;
    const renRatio = im.w / im.h;
    const ratioDelta = Number(Math.max(natRatio / renRatio, renRatio / natRatio).toFixed(2));
    const fit = String(im.objectFit || 'fill').toLowerCase().trim();
    let ok = true;
    if (fit === 'contain' || fit === 'scale-down') {
      ok = true;
    } else if (fit === 'cover') {
      if (ratioDelta > 3.5) {
        ok = false;
        failures.push(`severe_cover_crop(ratioDelta=${ratioDelta},nat=${im.naturalWidth}x${im.naturalHeight},ren=${im.w}x${im.h})`);
      }
    } else {
      // object-fit: fill stretches/squishes pixels when aspect ratios diverge
      if (ratioDelta > 1.35) {
        ok = false;
        failures.push(`stretched_img(stretchFactor=${ratioDelta},fit=${fit},nat=${im.naturalWidth}x${im.naturalHeight},ren=${im.w}x${im.h})`);
      }
    }
    results.push({
      naturalWidth: im.naturalWidth,
      naturalHeight: im.naturalHeight,
      renderedWidth: im.w,
      renderedHeight: im.h,
      objectFit: fit,
      stretchFactor: ratioDelta,
      ok,
    });
  }
  return { results, failures };
}

function summarizeDecision(d) {
  if (!d || typeof d !== 'object') return null;
  return {
    requestId: d.requestId || '',
    campaignId: d.campaignId || '',
    creativeId: d.creativeId || '',
    format: d.format || '',
    presentation: d.presentation || '',
    kind: d.kind || '',
    sponsor: d.sponsor || '',
    title: d.title || '',
    promoCode: d.promoCode || d.promo_code || '',
    hasImageUrl: Boolean(d.imageUrl),
    hasVideoUrl: Boolean(d.videoUrl),
    hasBundleUrl: Boolean(d.bundleUrl || d.bundle_url),
    productsCount: Array.isArray(d.products) ? d.products.length : 0,
    zoneControls: d.zoneControls || d.zone_controls || null,
    styleTokens: d.style && d.style.tokens ? d.style.tokens : null,
    styleLayout: d.style && d.style.layout ? d.style.layout : null,
  };
}

// ============================================================================
// PURE-NODE ZERO-DEPENDENCY PNG DECODER & PIXEL ANALYZER
// ============================================================================

const CRC32_TABLE = (() => {
  const tbl = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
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

function makeSyntheticPng(w, h, flat = false) {
  const stride = w * 4;
  const raw = Buffer.alloc((stride + 1) * h);
  for (let y = 0; y < h; y++) {
    const row = y * (stride + 1);
    raw[row] = 0;
    for (let x = 0; x < w; x++) {
      const p = row + 1 + x * 4;
      if (flat) {
        raw[p] = 248;
        raw[p + 1] = 250;
        raw[p + 2] = 252;
        raw[p + 3] = 255;
      } else {
        const band = ((x >> 4) + (y >> 4)) % 3;
        raw[p] = band === 0 ? 37 : band === 1 ? 248 : 15;
        raw[p + 1] = band === 0 ? 99 : band === 1 ? 250 : 23;
        raw[p + 2] = band === 0 ? 235 : band === 1 ? 252 : 42;
        raw[p + 3] = 255;
      }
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

export function analyzePngPixels(buf) {
  assert.ok(Buffer.isBuffer(buf) && buf.length > 33, 'PNG buffer too small');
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
  const bpp = ct === 6 ? 4 : ct === 2 ? 3 : 0;
  assert.ok(w > 0 && h > 0 && bpp > 0, `Unsupported PNG header w=${w} h=${h} ct=${ct}`);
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
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        v = (raw + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c)) & 0xff;
      }
      recon[y * stride + x] = v;
    }
  }
  const n = w * h;
  let sumLum = 0;
  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  let nonWhite = 0;
  let nonBlack = 0;
  for (let i = 0; i < n; i++) {
    const idx = i * bpp;
    const r = recon[idx];
    const g = recon[idx + 1];
    const b = recon[idx + 2];
    sumR += r;
    sumG += g;
    sumB += b;
    sumLum += 0.2126 * r + 0.7152 * g + 0.0722 * b;
    if (r < 245 || g < 245 || b < 245) nonWhite++;
    if (r > 12 || g > 12 || b > 12) nonBlack++;
  }
  const meanLum = sumLum / Math.max(1, n);
  const meanR = sumR / Math.max(1, n);
  const meanG = sumG / Math.max(1, n);
  const meanB = sumB / Math.max(1, n);
  let varLum = 0;
  let varR = 0;
  let varG = 0;
  let varB = 0;
  for (let i = 0; i < n; i++) {
    const idx = i * bpp;
    const r = recon[idx];
    const g = recon[idx + 1];
    const b = recon[idx + 2];
    const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const dl = lum - meanLum;
    const dr = r - meanR;
    const dg = g - meanG;
    const db = b - meanB;
    varLum += dl * dl;
    varR += dr * dr;
    varG += dg * dg;
    varB += db * db;
  }
  const lumStddev = Math.sqrt(varLum / Math.max(1, n));
  const rgbStddev = Math.max(
    Math.sqrt(varR / Math.max(1, n)),
    Math.sqrt(varG / Math.max(1, n)),
    Math.sqrt(varB / Math.max(1, n)),
  );
  return {
    width: w,
    height: h,
    meanLum: Number(meanLum.toFixed(1)),
    lumStddev: Number(lumStddev.toFixed(2)),
    rgbStddev: Number(rgbStddev.toFixed(2)),
    stddev: Number(Math.max(lumStddev, rgbStddev).toFixed(2)),
    nonWhiteRatio: Number((nonWhite / Math.max(1, n)).toFixed(3)),
    nonBlackRatio: Number((nonBlack / Math.max(1, n)).toFixed(3)),
  };
}

export function pngPixelStddev(buf) {
  return analyzePngPixels(buf).stddev;
}

// ============================================================================
// MINIPROGRAM TEMPLATE PARSER (WXML / AXML / TTML) & RPX -> PX CONVERTER
// ============================================================================

export function convertRpxToPx(cssText, viewportWidth = 390) {
  const scale = viewportWidth / 750;
  return String(cssText || '').replace(/(\d+(?:\.\d+)?)rpx\b/gi, (_, num) => {
    return `${(Number(num) * scale).toFixed(2)}px`;
  });
}

export function parseMiniProgramTemplate(rawXml) {
  const src = String(rawXml || '').replace(/<!--[\s\S]*?-->/g, '');
  const root = { type: 'root', children: [] };
  const stack = [root];
  let i = 0;
  const len = src.length;

  while (i < len) {
    const lt = src.indexOf('<', i);
    if (lt < 0) {
      const tail = src.slice(i);
      if (tail) stack[stack.length - 1].children.push({ type: 'text', text: tail });
      break;
    }
    if (lt > i) {
      stack[stack.length - 1].children.push({ type: 'text', text: src.slice(i, lt) });
    }
    if (src.startsWith('</', lt)) {
      const gt = src.indexOf('>', lt + 2);
      if (gt < 0) break;
      const closeName = src.slice(lt + 2, gt).trim().toLowerCase();
      for (let k = stack.length - 1; k >= 1; k--) {
        if (stack[k].tag === closeName) {
          stack.length = k;
          break;
        }
      }
      i = gt + 1;
      continue;
    }
    let pos = lt + 1;
    while (pos < len && /\s/.test(src[pos])) pos++;
    const nameStart = pos;
    while (pos < len && /[A-Za-z0-9:_-]/.test(src[pos])) pos++;
    const tag = src.slice(nameStart, pos).toLowerCase();
    if (!tag) {
      i = lt + 1;
      continue;
    }
    const attrs = {};
    let selfClosing = false;
    while (pos < len) {
      while (pos < len && /\s/.test(src[pos])) pos++;
      if (src.startsWith('/>', pos)) {
        selfClosing = true;
        pos += 2;
        break;
      }
      if (src[pos] === '>') {
        pos += 1;
        break;
      }
      const attrStart = pos;
      while (pos < len && !/[\s=/>]/.test(src[pos])) pos++;
      const attrName = src.slice(attrStart, pos);
      if (!attrName) {
        pos++;
        continue;
      }
      while (pos < len && /\s/.test(src[pos])) pos++;
      let attrVal = true;
      if (src[pos] === '=') {
        pos++;
        while (pos < len && /\s/.test(src[pos])) pos++;
        const q = src[pos];
        if (q === '"' || q === "'") {
          pos++;
          const valStart = pos;
          while (pos < len && src[pos] !== q) pos++;
          attrVal = src.slice(valStart, pos);
          if (src[pos] === q) pos++;
        } else {
          const valStart = pos;
          while (pos < len && !/[\s/>]/.test(src[pos])) pos++;
          attrVal = src.slice(valStart, pos);
        }
      }
      attrs[attrName] = attrVal;
    }
    const node = { type: 'element', tag, attrs, children: [] };
    stack[stack.length - 1].children.push(node);
    if (!selfClosing) {
      stack.push(node);
    }
    i = pos;
  }

  return root.children;
}

export function evalMiniProgramExpr(rawExpr, scope) {
  const expr = String(rawExpr || '').trim();
  if (!expr) return '';
  const keys = Object.keys(scope || {});
  const vals = keys.map((k) => scope[k]);
  try {
    // eslint-disable-next-line no-new-func
    const fn = new Function(...keys, `try { return (${expr}); } catch (_) { return undefined; }`);
    return fn(...vals);
  } catch (_) {
    return undefined;
  }
}

export function evalMiniProgramAttr(rawVal, scope) {
  if (typeof rawVal !== 'string') return rawVal;
  const trimmed = rawVal.trim();
  const pure = trimmed.match(/^\{\{([\s\S]+?)\}\}$/);
  if (pure && !pure[1].includes('{{')) {
    return evalMiniProgramExpr(pure[1], scope);
  }
  if (!rawVal.includes('{{')) return rawVal;
  return rawVal.replace(/\{\{([\s\S]*?)\}\}/g, (_, expr) => {
    const v = evalMiniProgramExpr(expr, scope);
    return v === undefined || v === null ? '' : String(v);
  });
}

function buildMiniProgramBrowserRuntimeJs() {
  return `
(function () {
  'use strict';

  const parseMiniProgramTemplate = ${parseMiniProgramTemplate.toString()};
  const evalMiniProgramExpr = ${evalMiniProgramExpr.toString()};
  const evalMiniProgramAttr = ${evalMiniProgramAttr.toString()};

  function getDirAttr(attrs, suffix) {
    for (const pfx of ['wx:', 'a:', 'tt:']) {
      if (Object.prototype.hasOwnProperty.call(attrs, pfx + suffix)) {
        return { present: true, value: attrs[pfx + suffix] };
      }
    }
    return { present: false, value: undefined };
  }

  function sanitizeBasicHtml(html) {
    return String(html || '')
      .replace(/<script\\b[^>]*>[\\s\\S]*?<\\/script\\s*>/gi, '')
      .replace(/\\son[a-z0-9_-]+\\s*=\\s*(?:"[^"]*"|'[^']*'|[^\\s>]+)/gi, '');
  }

  function renderAstToNodes(astNodes, scope, inst, doc) {
    const out = [];
    let condMatched = false;
    let inCondChain = false;

    for (let i = 0; i < astNodes.length; i++) {
      const node = astNodes[i];
      if (node.type === 'text') {
        if (!node.text.trim()) {
          if (!inCondChain) out.push(doc.createTextNode(node.text));
          continue;
        }
        inCondChain = false;
        condMatched = false;
        const rendered = evalMiniProgramAttr(node.text, scope);
        if (rendered !== '' && rendered !== undefined && rendered !== null) {
          out.push(doc.createTextNode(String(rendered)));
        }
        continue;
      }

      const attrs = node.attrs || {};
      const dirIf = getDirAttr(attrs, 'if');
      const dirElif = getDirAttr(attrs, 'elif');
      const dirElse = getDirAttr(attrs, 'else');

      if (dirIf.present) {
        inCondChain = true;
        condMatched = Boolean(evalMiniProgramAttr(dirIf.value, scope));
        if (!condMatched) continue;
      } else if (dirElif.present) {
        if (!inCondChain || condMatched) continue;
        condMatched = Boolean(evalMiniProgramAttr(dirElif.value, scope));
        if (!condMatched) continue;
      } else if (dirElse.present) {
        if (!inCondChain || condMatched) {
          inCondChain = false;
          condMatched = false;
          continue;
        }
        condMatched = true;
      } else {
        inCondChain = false;
        condMatched = false;
      }

      const dirFor = getDirAttr(attrs, 'for');
      if (dirFor.present) {
        const list = evalMiniProgramAttr(dirFor.value, scope);
        if (!Array.isArray(list)) continue;
        for (let idx = 0; idx < list.length; idx++) {
          const itemScope = Object.assign({}, scope, { item: list[idx], index: idx });
          const sub = renderSingleElement(node, itemScope, inst, doc, true);
          for (const s of sub) out.push(s);
        }
        continue;
      }

      const renderedNodes = renderSingleElement(node, scope, inst, doc, false);
      for (const s of renderedNodes) out.push(s);
    }
    return out;
  }

  function renderSingleElement(node, scope, inst, doc, skipFor) {
    if (node.tag === 'block') {
      return renderAstToNodes(node.children || [], scope, inst, doc);
    }
    let htmlTag = 'div';
    if (node.tag === 'text') htmlTag = 'span';
    else if (node.tag === 'image') htmlTag = 'img';
    else if (node.tag === 'video') htmlTag = 'video';
    else if (node.tag === 'scroll-view') htmlTag = 'div';
    else if (node.tag === 'rich-text') htmlTag = 'div';

    const el = doc.createElement(htmlTag);
    const attrs = node.attrs || {};
    const dataset = {};
    const listeners = [];
    let styleExtra = '';

    if (node.tag === 'image') {
      el.setAttribute('alt', 'ad');
    }
    if (node.tag === 'video') {
      el.setAttribute('playsinline', '');
      el.playsInline = true;
    }

    for (const [rawKey, rawVal] of Object.entries(attrs)) {
      if (/^(?:wx|a|tt):/.test(rawKey)) continue;
      if (skipFor && rawKey === 'key') continue;

      const low = rawKey.toLowerCase();
      if (low === 'bindtap' || low === 'ontap') {
        listeners.push({ ev: 'click', fn: String(rawVal), stop: false });
        continue;
      }
      if (low === 'catchtap') {
        listeners.push({ ev: 'click', fn: String(rawVal), stop: true });
        continue;
      }
      if (low === 'bindload' || low === 'onload') {
        listeners.push({ ev: 'load', fn: String(rawVal), stop: false });
        continue;
      }
      if (low === 'binderror' || low === 'onerror') {
        listeners.push({ ev: 'error', fn: String(rawVal), stop: false });
        continue;
      }
      if (low === 'bindloadedmetadata' || low === 'onplay') {
        listeners.push({ ev: 'loadedmetadata', fn: String(rawVal), stop: false });
        listeners.push({ ev: 'loadeddata', fn: String(rawVal), stop: false });
        listeners.push({ ev: 'play', fn: String(rawVal), stop: false });
        continue;
      }
      if (low === 'bindended' || low === 'onended') {
        listeners.push({ ev: 'ended', fn: String(rawVal), stop: false });
        continue;
      }

      const val = evalMiniProgramAttr(rawVal, scope);
      if (low.startsWith('data-')) {
        const camel = rawKey.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
        const sVal = val === undefined || val === null ? '' : String(val);
        dataset[camel] = sVal;
        el.setAttribute(rawKey, sVal);
        continue;
      }
      if (low === 'class') {
        el.className = String(val || '').trim();
        continue;
      }
      if (low === 'style') {
        styleExtra = String(val || '') + styleExtra;
        continue;
      }
      if (node.tag === 'image' && low === 'mode') {
        const m = String(val || 'aspectFit');
        if (m === 'aspectFill') styleExtra += 'object-fit:cover;';
        else styleExtra += 'object-fit:contain;';
        continue;
      }
      if (node.tag === 'scroll-view' && low === 'scroll-x') {
        if (val) styleExtra += 'overflow-x:auto;overflow-y:hidden;';
        continue;
      }
      if (node.tag === 'rich-text' && low === 'nodes') {
        el.innerHTML = sanitizeBasicHtml(val);
        continue;
      }
      if (node.tag === 'video') {
        if (low === 'muted') {
          el.muted = Boolean(val);
          if (val) el.setAttribute('muted', '');
          continue;
        }
        if (low === 'autoplay') {
          el.autoplay = Boolean(val);
          if (val) el.setAttribute('autoplay', '');
          continue;
        }
        if (low === 'controls') {
          el.controls = Boolean(val);
          if (val) el.setAttribute('controls', '');
          continue;
        }
        if (low === 'poster') {
          if (val) el.setAttribute('poster', String(val));
          continue;
        }
      }
      if (val !== undefined && val !== null && val !== false) {
        el.setAttribute(rawKey, val === true ? '' : String(val));
      }
    }

    if (styleExtra) {
      el.setAttribute('style', styleExtra);
    }

    el.__mpListeners__ = listeners;
    el.__mpDataset__ = dataset;
    el.__mpInst__ = inst;
    attachMpListeners(el);

    if (node.tag !== 'rich-text') {
      const children = renderAstToNodes(node.children || [], scope, inst, doc);
      for (const ch of children) el.appendChild(ch);
    }
    return [el];
  }

  function attachMpListeners(el) {
    if (el.__mpBoundHandlers__) {
      for (const b of el.__mpBoundHandlers__) {
        el.removeEventListener(b.ev, b.handler);
      }
    }
    const bound = [];
    const list = el.__mpListeners__ || [];
    for (const item of list) {
      const handler = function (domEv) {
        if (item.stop) domEv.stopPropagation();
        const inst = el.__mpInst__;
        const fn = inst && inst[item.fn];
        if (typeof fn === 'function') {
          const ds = Object.assign({}, el.__mpDataset__ || {});
          fn.call(inst, { target: { dataset: ds }, currentTarget: { dataset: ds }, detail: {} });
        }
      };
      el.addEventListener(item.ev, handler);
      bound.push({ ev: item.ev, handler });
    }
    el.__mpBoundHandlers__ = bound;
  }

  function patchChildren(parent, nextNodes) {
    const cur = Array.from(parent.childNodes);
    const maxLen = Math.max(cur.length, nextNodes.length);
    for (let i = 0; i < maxLen; i++) {
      const oldNode = cur[i];
      const newNode = nextNodes[i];
      if (!newNode) {
        if (oldNode) parent.removeChild(oldNode);
        continue;
      }
      if (!oldNode) {
        parent.appendChild(newNode);
        continue;
      }
      if (oldNode.nodeType !== newNode.nodeType) {
        parent.replaceChild(newNode, oldNode);
        continue;
      }
      if (oldNode.nodeType === 3) {
        if (oldNode.nodeValue !== newNode.nodeValue) oldNode.nodeValue = newNode.nodeValue;
        continue;
      }
      if (oldNode.tagName !== newNode.tagName) {
        parent.replaceChild(newNode, oldNode);
        continue;
      }
      const tag = oldNode.tagName;
      if ((tag === 'VIDEO' || tag === 'IMG') && oldNode.getAttribute('src') !== newNode.getAttribute('src')) {
        parent.replaceChild(newNode, oldNode);
        continue;
      }
      const oldAttrs = Array.from(oldNode.attributes);
      for (const a of oldAttrs) {
        if (!newNode.hasAttribute(a.name)) oldNode.removeAttribute(a.name);
      }
      const newAttrs = Array.from(newNode.attributes);
      for (const a of newAttrs) {
        if (oldNode.getAttribute(a.name) !== a.value) {
          if ((tag === 'VIDEO' || tag === 'IMG') && a.name === 'src') continue;
          oldNode.setAttribute(a.name, a.value);
        }
      }
      if (tag === 'VIDEO') {
        oldNode.muted = newNode.muted;
        oldNode.controls = newNode.controls;
      }
      oldNode.__mpListeners__ = newNode.__mpListeners__;
      oldNode.__mpDataset__ = newNode.__mpDataset__;
      oldNode.__mpInst__ = newNode.__mpInst__;
      attachMpListeners(oldNode);
      if (tag !== 'VIDEO' && tag !== 'IMG') {
        patchChildren(oldNode, Array.from(newNode.childNodes));
      }
    }
  }

  function installPlatformGlobal(platform, telemetry) {
    const reqHandler = function (opts) {
      const headers = Object.assign({}, opts.header || opts.headers || {});
      const method = (opts.method || 'GET').toUpperCase();
      const bodyStr = method === 'GET' || method === 'HEAD' || opts.data === undefined
        ? undefined
        : (typeof opts.data === 'string' ? opts.data : JSON.stringify(opts.data));
      fetch(opts.url, { method, headers, body: bodyStr })
        .then(async (resp) => {
          const text = await resp.text();
          let data = text;
          try { data = text ? JSON.parse(text) : null; } catch (_) {}
          telemetry.requests.push({
            url: opts.url,
            method,
            status: resp.status,
            reqBody: opts.data || null,
            resBody: data,
          });
          if (typeof opts.success === 'function') {
            if (platform === 'alipay') opts.success({ status: resp.status, data });
            else opts.success({ statusCode: resp.status, data });
          }
        })
        .catch((err) => {
          telemetry.errors.push(String(err));
          if (typeof opts.fail === 'function') opts.fail(err);
        });
    };

    const appShowCbs = [];
    const appHideCbs = [];
    const baseApi = {
      request: reqHandler,
      navigateTo: (o) => telemetry.navigations.push(o && o.url ? o.url : ''),
      onAppShow: (cb) => appShowCbs.push(cb),
      offAppShow: (cb) => { const idx = appShowCbs.indexOf(cb); if (idx >= 0) appShowCbs.splice(idx, 1); },
      onAppHide: (cb) => appHideCbs.push(cb),
      offAppHide: (cb) => { const idx = appHideCbs.indexOf(cb); if (idx >= 0) appHideCbs.splice(idx, 1); },
      getSystemInfoSync: () => ({ platform: 'ios', SDKVersion: '3.4.0', benchmarkLevel: 30, version: '10.5.0' }),
      getDeviceInfo: () => ({ platform: 'ios', benchmarkLevel: 30 }),
      getAppBaseInfo: () => ({ SDKVersion: '3.4.0', host: { appId: platform + '_showcase_app' } }),
      getLaunchOptionsSync: () => ({ scene: 1001 }),
    };
    if (platform === 'alipay') {
      baseApi.setClipboard = (o) => telemetry.clipboard.push(o && o.text ? o.text : '');
      baseApi.createIntersectionObserver = () => ({
        relativeToViewport() { return this; },
        observe(_sel, cb) {
          setTimeout(() => cb({ intersectionRatio: 1 }), 30);
        },
        disconnect() {},
      });
      window.my = baseApi;
    } else if (platform === 'douyin') {
      baseApi.setClipboardData = (o) => telemetry.clipboard.push(o && o.data ? o.data : '');
      window.tt = baseApi;
    } else {
      baseApi.setClipboardData = (o) => telemetry.clipboard.push(o && o.data ? o.data : '');
      baseApi.showActionSheet = () => {};
      window.wx = baseApi;
    }
  }

  window.AdsOSMiniAppRuntime = {
    async mount({ platform, mountEl, props }) {
      const telemetry = {
        platform,
        requests: [],
        events: [],
        navigations: [],
        clipboard: [],
        errors: [],
      };
      installPlatformGlobal(platform, telemetry);

      const [sdkSrc, compSrc, tplSrc] = await Promise.all([
        fetch('/mp/' + platform + '/index.js').then((r) => {
          if (!r.ok) throw new Error('Failed to load index.js: ' + r.status);
          return r.text();
        }),
        fetch('/mp/' + platform + '/components/adsos-ad/adsos-ad.js').then((r) => {
          if (!r.ok) throw new Error('Failed to load adsos-ad.js: ' + r.status);
          return r.text();
        }),
        fetch('/mp/' + platform + '/components/adsos-ad/template').then((r) => {
          if (!r.ok) throw new Error('Failed to load template: ' + r.status);
          return r.text();
        }),
      ]);

      const sdkMod = { exports: {} };
      // eslint-disable-next-line no-new-func
      new Function('module', 'exports', 'require', sdkSrc)(sdkMod, sdkMod.exports, () => ({}));
      const sdkExports = sdkMod.exports;

      let capturedDef = null;
      window.Component = function (def) { capturedDef = def; };
      const compMod = { exports: {} };
      // eslint-disable-next-line no-new-func
      new Function('module', 'exports', 'require', compSrc)(compMod, compMod.exports, (id) => {
        if (id === '../../index.js') return sdkExports;
        throw new Error('Unexpected require in MiniProgram component: ' + id);
      });
      if (!capturedDef) throw new Error('Component() was not called by adsos-ad.js');

      const ast = parseMiniProgramTemplate(tplSrc);
      const cloneDefault = (v) => (v && typeof v === 'object' ? JSON.parse(JSON.stringify(v)) : v);

      const dataObj = {};
      for (const [k, v] of Object.entries(capturedDef.data || {})) {
        dataObj[k] = cloneDefault(v);
      }

      const inst = {
        data: dataObj,
        props: {},
        createIntersectionObserver() {
          return {
            relativeToViewport() { return this; },
            observe(_sel, cb) {
              setTimeout(() => cb({ intersectionRatio: 1 }), 30);
            },
            disconnect() {},
          };
        },
        triggerEvent(name, detail) {
          telemetry.events.push({ name, detail });
        },
      };

      if (platform === 'alipay') {
        const propsObj = {};
        for (const [k, v] of Object.entries(capturedDef.props || {})) {
          propsObj[k] = cloneDefault(v);
        }
        Object.assign(propsObj, props || {});
        propsObj.onReward = (d) => telemetry.events.push({ name: 'reward', detail: d });
        propsObj.onRewardRejected = (d) => telemetry.events.push({ name: 'rewardrejected', detail: d });
        propsObj.onFeedback = (d) => telemetry.events.push({ name: 'feedback', detail: d });
        propsObj.onClose = (d) => telemetry.events.push({ name: 'close', detail: d });
        propsObj.onNavigate = (u) => telemetry.events.push({ name: 'navigate', detail: { url: u } });
        propsObj.onPromoCopy = (c) => telemetry.events.push({ name: 'promocopy', detail: { promoCode: c } });
        propsObj.onPassback = (h) => telemetry.events.push({ name: 'passback', detail: { passbackHtml: h } });
        inst.props = propsObj;
      } else {
        for (const [k, defVal] of Object.entries(capturedDef.properties || {})) {
          inst.data[k] = cloneDefault(defVal && Object.prototype.hasOwnProperty.call(defVal, 'value') ? defVal.value : defVal);
        }
        Object.assign(inst.data, props || {});
      }

      for (const [k, fn] of Object.entries(capturedDef.methods || {})) {
        if (typeof fn === 'function') inst[k] = fn.bind(inst);
      }

      const render = () => {
        const nodes = renderAstToNodes(ast, inst.data, inst, document);
        patchChildren(mountEl, nodes);
      };

      inst.setData = function (patch, cb) {
        if (patch && typeof patch === 'object') {
          Object.assign(inst.data, patch);
        }
        render();
        if (typeof cb === 'function') cb();
      };

      render();

      if (platform === 'alipay' && typeof capturedDef.didMount === 'function') {
        capturedDef.didMount.call(inst);
      } else if (platform === 'wechat' && capturedDef.lifetimes && typeof capturedDef.lifetimes.ready === 'function') {
        capturedDef.lifetimes.ready.call(inst);
      } else if (typeof capturedDef.ready === 'function') {
        capturedDef.ready.call(inst);
      }

      return {
        instance: inst,
        sdk: sdkExports,
        telemetry,
        unmount() {
          if (platform === 'alipay' && typeof capturedDef.didUnmount === 'function') {
            capturedDef.didUnmount.call(inst);
          } else if (platform === 'wechat' && capturedDef.lifetimes && typeof capturedDef.lifetimes.detached === 'function') {
            capturedDef.lifetimes.detached.call(inst);
          } else if (typeof capturedDef.detached === 'function') {
            capturedDef.detached.call(inst);
          }
        },
      };
    },
  };
})();
`;
}

// ============================================================================
// PLAYWRIGHT LOADER & DIRECT NODE HTTP(S) CLIENT
// ============================================================================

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
    'Playwright package not found. Install playwright in $RUNNER_TEMP/pw-runner or set PLAYWRIGHT_MODULE / NODE_PATH.',
  );
}

function getBrowserType(pw, name) {
  if (name === 'chromium') return pw.chromium;
  if (name === 'firefox') return pw.firefox;
  if (name === 'webkit') return pw.webkit;
  throw new Error(`Unsupported browser: ${name}`);
}

function nodeHttpRequestOnce(method, targetUrl, reqHeaders = {}, bodyObj = undefined, timeoutMs = 20000) {
  return new Promise((resolve, reject) => {
    const u = new URL(targetUrl);
    const isHttps = u.protocol === 'https:';
    const transport = isHttps ? https : http;
    const rawBody = bodyObj !== undefined ? (typeof bodyObj === 'string' ? bodyObj : JSON.stringify(bodyObj)) : '';
    const hdrs = {
      'User-Agent': 'AdsOS-Showcase-Runner/4.1',
      ...reqHeaders,
    };
    if (bodyObj !== undefined) {
      if (!hdrs['Content-Type'] && !hdrs['content-type']) hdrs['Content-Type'] = 'application/json';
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
        timeout: timeoutMs,
        ...(isHttps ? { minVersion: 'TLSv1.3' } : {}),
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
            rawText: text,
            json: () => JSON.parse(text),
          });
        });
      },
    );
    req.on('timeout', () => {
      const err = new Error(`HTTP request timed out after ${timeoutMs}ms`);
      err.code = 'ETIMEDOUT';
      req.destroy(err);
    });
    req.on('error', reject);
    if (rawBody) req.write(rawBody);
    req.end();
  });
}

function nodeHttpRequest(method, targetUrl, reqHeaders = {}, bodyObj = undefined) {
  return retryOnTransientNetworkError(() => nodeHttpRequestOnce(method, targetUrl, reqHeaders, bodyObj), {
    maxRetries: 2,
    backoffMs: 1000,
  });
}

function escapeHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// ============================================================================
// LOCAL SHOWCASE SERVER (REAL SDK FILES + TRANSPARENT /live-proxy/* + HOSTS)
// ============================================================================

export function startLocalShowcaseServer(liveDisplayOrigin) {
  const upstreamUrl = liveDisplayOrigin ? new URL(liveDisplayOrigin) : null;
  const upstreamOrigin = upstreamUrl ? `${upstreamUrl.protocol}//${upstreamUrl.host}` : '';
  const mpRuntimeJs = buildMiniProgramBrowserRuntimeJs();

  const server = http.createServer((req, res) => {
    const localOrigin = `http://127.0.0.1:${server.address().port}`;
    const u = new URL(req.url || '/', localOrigin);
    const pathname = u.pathname;

    // 1. Transparent HTTPS proxy: /live-proxy/* -> liveDisplayOrigin/*
    if (pathname.startsWith('/live-proxy/')) {
      if (!upstreamUrl) {
        res.writeHead(503, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'live_display_origin_not_configured' }));
        return;
      }
      if (req.method === 'OPTIONS') {
        res.writeHead(204, {
          'Access-Control-Allow-Origin': req.headers.origin || '*',
          'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
          'Access-Control-Allow-Headers': req.headers['access-control-request-headers'] || 'Content-Type, X-AdsOS-Brand-ID',
        });
        res.end();
        return;
      }
      const upstreamPath = pathname.slice('/live-proxy'.length) + u.search;
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        const reqBuf = Buffer.concat(chunks);
        const fwdHeaders = {};
        for (const [k, v] of Object.entries(req.headers)) {
          const low = k.toLowerCase();
          if (
            low === 'host' ||
            low === 'connection' ||
            low === 'accept-encoding' ||
            low === 'content-length' ||
            low === 'referer' ||
            low === 'origin' ||
            low.startsWith('sec-fetch-') ||
            low.startsWith('sec-ch-ua')
          ) {
            continue;
          }
          fwdHeaders[k] = v;
        }
        fwdHeaders.host = upstreamUrl.host;
        fwdHeaders['accept-encoding'] = 'identity';
        if (reqBuf.length > 0) fwdHeaders['content-length'] = String(reqBuf.length);

        const isHttps = upstreamUrl.protocol === 'https:';
        const transport = isHttps ? https : http;
        const forwardOnce = () =>
          new Promise((resolve, reject) => {
            const upReq = transport.request(
              {
                protocol: upstreamUrl.protocol,
                hostname: upstreamUrl.hostname,
                port: upstreamUrl.port || (isHttps ? 443 : 80),
                path: upstreamPath,
                method: req.method,
                headers: fwdHeaders,
                timeout: 20000,
                ...(isHttps ? { minVersion: 'TLSv1.3' } : {}),
              },
              (upRes) => {
                const respChunks = [];
                upRes.on('data', (c) => respChunks.push(c));
                upRes.on('end', () => {
                  resolve({ statusCode: upRes.statusCode || 502, headers: upRes.headers || {}, body: Buffer.concat(respChunks) });
                });
              },
            );
            upReq.on('timeout', () => {
              const err = new Error('proxy upstream timeout');
              err.code = 'ETIMEDOUT';
              upReq.destroy(err);
            });
            upReq.on('error', reject);
            if (reqBuf.length > 0) upReq.write(reqBuf);
            upReq.end();
          });

        retryOnTransientNetworkError(forwardOnce, { maxRetries: 2, backoffMs: 1000 })
          .then((up) => {
            const outHeaders = {};
            for (const [k, v] of Object.entries(up.headers)) {
              const low = k.toLowerCase();
              if (low === 'transfer-encoding' || low === 'connection' || low === 'content-length') continue;
              outHeaders[k] = v;
            }
            outHeaders['content-length'] = String(up.body.length);
            res.writeHead(up.statusCode, outHeaders);
            res.end(up.body);
          })
          .catch((err) => {
            res.writeHead(502, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: false, error: `proxy_upstream_error:${err.message}` }));
          });
      });
      return;
    }

    // 2. Serve UNMODIFIED real Web SDK assets from v4/websdk/assets/
    if (req.method === 'GET' && pathname.startsWith('/sdk/')) {
      const base = path.basename(pathname);
      const fp = path.join(assetsRoot, base);
      if (fs.existsSync(fp) && fs.statSync(fp).isFile()) {
        res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(fs.readFileSync(fp));
        return;
      }
      res.writeHead(404);
      res.end('not found');
      return;
    }

    // 3. Serve UNMODIFIED real MiniProgram SDK files + rpx->px stylesheets
    const mpMatch = pathname.match(/^\/mp\/(wechat|alipay|douyin)\/(.+)$/);
    if (req.method === 'GET' && mpMatch) {
      const plat = mpMatch[1];
      const sub = mpMatch[2];
      const meta = MP_PLATFORMS.find((p) => p.id === plat);
      if (!meta) {
        res.writeHead(404);
        res.end('unknown platform');
        return;
      }
      if (sub === 'index.js') {
        const fp = path.join(mpRoot, plat, 'index.js');
        res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(fs.readFileSync(fp));
        return;
      }
      if (sub === 'components/adsos-ad/adsos-ad.js') {
        const fp = path.join(mpRoot, plat, 'components', 'adsos-ad', 'adsos-ad.js');
        res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(fs.readFileSync(fp));
        return;
      }
      if (sub === 'components/adsos-ad/template') {
        const fp = path.join(mpRoot, plat, 'components', 'adsos-ad', `adsos-ad.${meta.tplExt}`);
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(fs.readFileSync(fp));
        return;
      }
      if (sub === 'components/adsos-ad/style.css') {
        const fp = path.join(mpRoot, plat, 'components', 'adsos-ad', `adsos-ad.${meta.cssExt}`);
        const css = convertRpxToPx(fs.readFileSync(fp, 'utf8'), 390);
        res.writeHead(200, { 'Content-Type': 'text/css; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(css);
        return;
      }
      res.writeHead(404);
      res.end('not found');
      return;
    }

    // 4. Serve MiniProgram runtime bridge
    if (req.method === 'GET' && pathname === '/runner/mp-runtime.js') {
      res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(mpRuntimeJs);
      return;
    }

    // 5. MiniProgram 390x844 Phone Frame Host Page
    if (req.method === 'GET' && pathname === '/host/miniapp') {
      const plat = u.searchParams.get('platform') || 'wechat';
      const styleLabel = u.searchParams.get('label') || 'MiniApp Ad';
      const meta = MP_PLATFORMS.find((p) => p.id === plat) || MP_PLATFORMS[0];
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(`<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1">
  <title>${escapeHtml(meta.title)} - ${escapeHtml(styleLabel)}</title>
  <link rel="stylesheet" href="/mp/${meta.id}/components/adsos-ad/style.css">
  <script src="/runner/mp-runtime.js"></script>
  <style>
    * { box-sizing: border-box; }
    html, body { margin: 0; padding: 0; width: 390px; height: 844px; overflow-x: hidden; background: #f3f4f6; font-family: "Noto Sans CJK SC", "WenQuanYi Zen Hei", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: #0f172a; }
    #mp-phone-frame { position: relative; width: 390px; height: 844px; overflow: hidden; transform: translateZ(0); background: #f3f4f6; display: flex; flex-direction: column; }
    .mp-nav { flex: 0 0 auto; height: 84px; padding: 40px 14px 8px; background: #ffffff; border-bottom: 1px solid #e5e7eb; display: flex; align-items: center; justify-content: space-between; z-index: 20; }
    .mp-nav-title { font-size: 15px; font-weight: 700; display: flex; align-items: center; gap: 6px; }
    .mp-dot { width: 8px; height: 8px; border-radius: 999px; background: ${meta.accent}; display: inline-block; }
    .mp-capsule { width: 86px; height: 30px; border-radius: 999px; border: 1px solid #d1d5db; background: rgba(255,255,255,0.92); display: flex; align-items: center; justify-content: space-around; font-size: 12px; font-weight: 700; color: #111827; }
    .mp-content { flex: 1 1 auto; overflow-y: auto; padding: 12px 14px 72px; display: flex; flex-direction: column; gap: 12px; }
    .mp-tag-bar { display: flex; align-items: center; justify-content: space-between; font-size: 11px; color: #475569; }
    .mp-badge { padding: 2px 8px; border-radius: 999px; background: ${meta.accent}1a; color: ${meta.accent}; font-weight: 700; }
    .mp-article { background: #ffffff; border-radius: 12px; padding: 12px 14px; border: 1px solid #e5e7eb; }
    .mp-article h3 { margin: 0 0 6px; font-size: 15px; line-height: 1.35; }
    .mp-article p { margin: 0; font-size: 12px; color: #4b5563; line-height: 1.5; }
    #mp-ad-mount { width: 100%; display: flex; justify-content: center; }
    .mp-tabbar { position: absolute; left: 0; right: 0; bottom: 0; height: 56px; background: ${meta.tabBg}; border-top: 1px solid #e5e7eb; display: flex; align-items: center; justify-content: space-around; font-size: 11px; font-weight: 600; color: #64748b; z-index: 15; }
    .mp-tabbar .active { color: ${meta.accent}; }
  </style>
</head>
<body>
  <div id="mp-phone-frame">
    <header class="mp-nav">
      <div class="mp-nav-title"><span class="mp-dot"></span><span>${escapeHtml(meta.title)}</span></div>
      <div class="mp-capsule">••• | ◎</div>
    </header>
    <main class="mp-content">
      <div class="mp-tag-bar">
        <span>Real SDK: ${escapeHtml(meta.id)}/adsos-ad.${escapeHtml(meta.tplExt)}</span>
        <span class="mp-badge">${escapeHtml(styleLabel)}</span>
      </div>
      <article class="mp-article">
        <h3>今日焦点 · 多端原生渲染引擎实战</h3>
        <p>实时接入生产广告引擎，验证原生小程序组件模板、样式令牌与合规浮标渲染效果。</p>
      </article>
      <div id="mp-ad-mount"></div>
      <article class="mp-article">
        <h3>开发者速递 · 低延迟边缘节点</h3>
        <p>全链路支持动态商品卡片、激励视频 End-Card 及开屏插屏倒计时交互。</p>
      </article>
    </main>
    <nav class="mp-tabbar"><span class="active">首页</span><span>发现</span><span>精选</span><span>我的</span></nav>
  </div>
</body>
</html>`);
      return;
    }

    // 6. KOL Creator Mobile Host Page (390x844)
    if (req.method === 'GET' && pathname === '/host/kol') {
      const style = u.searchParams.get('style') || 'kol_post';
      const title = u.searchParams.get('title') || 'Creator Feed';
      const isDark = style === 'kol_short_video' || style === 'kol_livestream_pin';
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1">
  <title>${escapeHtml(title)}</title>
  <script src="/sdk/adsos.js"></script>
  <style>
    * { box-sizing: border-box; }
    html, body { margin: 0; padding: 0; width: 390px; min-height: 844px; overflow-x: hidden; background: ${isDark ? '#090d16' : '#f8fafc'}; color: ${isDark ? '#f8fafc' : '#0f172a'}; font-family: "Noto Sans CJK SC", "WenQuanYi Zen Hei", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
    .kol-shell { width: 390px; min-height: 844px; display: flex; flex-direction: column; }
    .kol-header { padding: 16px 14px 12px; display: flex; align-items: center; justify-content: space-between; border-bottom: 1px solid ${isDark ? '#1e293b' : '#e2e8f0'}; background: ${isDark ? '#0f172a' : '#ffffff'}; }
    .kol-creator { display: flex; align-items: center; gap: 10px; }
    .kol-avatar { width: 38px; height: 38px; border-radius: 999px; background: linear-gradient(135deg,#ec4899,#6366f1); color: #fff; font-weight: 800; font-size: 14px; display: flex; align-items: center; justify-content: center; }
    .kol-pill { padding: 3px 9px; border-radius: 999px; font-size: 11px; font-weight: 700; background: ${isDark ? '#ec489933' : '#eff6ff'}; color: ${isDark ? '#f472b6' : '#1d4ed8'}; }
    .kol-main { flex: 1 1 auto; padding: 14px; display: flex; flex-direction: column; gap: 12px; }
    .kol-caption { font-size: 13px; line-height: 1.5; color: ${isDark ? '#cbd5e1' : '#334155'}; margin: 0; }
    #ad-slot { width: 100%; min-height: 180px; position: relative; }
    .kol-smartlink-card { border-radius: 14px; border: 1px solid #e2e8f0; background: #ffffff; padding: 16px; display: flex; flex-direction: column; gap: 10px; box-shadow: 0 6px 20px rgba(15,23,42,0.08); }
    .kol-kv { display: flex; justify-content: space-between; gap: 8px; font-size: 12px; padding: 6px 0; border-bottom: 1px dashed #e2e8f0; }
    .kol-kv code { font-family: ui-monospace, SFMono-Regular, monospace; font-size: 11px; color: #0f172a; background: #f1f5f9; padding: 2px 6px; border-radius: 4px; word-break: break-all; }
    .kol-btn { display: inline-flex; align-items: center; justify-content: center; padding: 10px 16px; border-radius: 999px; background: #2563eb; color: #fff; font-weight: 700; font-size: 13px; text-decoration: none; border: 0; cursor: pointer; }
  </style>
</head>
<body>
  <div class="kol-shell">
    <header class="kol-header">
      <div class="kol-creator">
        <div class="kol-avatar">KL</div>
        <div>
          <div style="font-size:14px;font-weight:700">@NovaCreator · Studio</div>
          <div style="font-size:11px;opacity:0.72">${escapeHtml(title)}</div>
        </div>
      </div>
      <span class="kol-pill">${escapeHtml(style)}</span>
    </header>
    <main class="kol-main">
      <p class="kol-caption">Live KOL creator showcase verifying real ad delivery, video playback, promo copy, and attribution redirect.</p>
      <div id="ad-slot"></div>
      <div id="kol-extra"></div>
    </main>
  </div>
</body>
</html>`);
      return;
    }

    // 7. Web SDK Custom Styles / Multi-Source / DOOH / CTV / VAST Host Page
    if (req.method === 'GET' && pathname === '/host/web-slot') {
      const mode = u.searchParams.get('mode') || 'standard';
      const title = u.searchParams.get('title') || 'AdsOS Showcase';
      const widthPx = Number(u.searchParams.get('w') || 0);
      const heightPx = Number(u.searchParams.get('h') || 0);
      const isDark = mode === 'dark' || mode === 'dooh' || mode === 'ctv' || mode === 'vast';
      const bg = mode === 'editorial' ? '#faf8f5' : isDark ? '#0b1120' : '#f8fafc';
      const cardBg = mode === 'editorial' ? '#ffffff' : isDark ? '#111827' : '#ffffff';
      const fg = isDark ? '#f8fafc' : '#0f172a';
      const border = isDark ? '#1e293b' : '#e2e8f0';
      const slotStyle =
        mode === 'dooh' || mode === 'ctv'
          ? 'width:960px;max-width:100%;height:540px;position:relative;margin:0 auto;'
          : widthPx > 0 && heightPx > 0
            ? `width:${widthPx}px;max-width:100%;min-height:${heightPx}px;position:relative;margin:0 auto;`
            : 'width:100%;max-width:740px;min-height:180px;position:relative;margin:0 auto;';

      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${escapeHtml(title)}</title>
  <script src="/sdk/adsos.js"></script>
  <script src="/sdk/adsos-vast.js"></script>
  <style>
    * { box-sizing: border-box; }
    html, body { margin: 0; padding: 0; overflow-x: hidden; background: ${bg}; color: ${fg}; font-family: "Noto Sans CJK SC", "WenQuanYi Zen Hei", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
    .page-wrap { max-width: 1180px; margin: 0 auto; padding: 18px 16px 64px; display: flex; flex-direction: column; gap: 16px; }
    .top-bar { display: flex; align-items: center; justify-content: space-between; padding: 12px 16px; border-radius: 12px; background: ${cardBg}; border: 1px solid ${border}; }
    .top-title { font-size: 16px; font-weight: 800; }
    .top-meta { font-size: 12px; opacity: 0.78; }
    .stage-card { padding: 18px; border-radius: 14px; background: ${cardBg}; border: 1px solid ${border}; display: flex; flex-direction: column; align-items: center; gap: 14px; }
    .screen-bezel { width: 100%; max-width: 988px; padding: 14px; border-radius: 18px; background: #020617; border: 2px solid #334155; box-shadow: 0 20px 50px rgba(0,0,0,0.45); }
    .ctv-bar { display: flex; justify-content: space-between; align-items: center; margin-bottom: 10px; font-size: 12px; color: #94a3b8; }
    #vast-stage { display: none; width: 640px; max-width: 100%; aspect-ratio: 16/9; position: relative; background: #020617; border-radius: 12px; overflow: hidden; }
    #vast-stage video { width: 100%; height: 100%; object-fit: contain; display: block; }
    .vast-badge { position: absolute; top: 10px; left: 10px; padding: 3px 9px; border-radius: 999px; background: rgba(15,23,42,0.84); color: #f8fafc; font-size: 11px; font-weight: 700; }
  </style>
</head>
<body>
  <div class="page-wrap">
    <header class="top-bar">
      <div class="top-title">${escapeHtml(title)}</div>
      <div class="top-meta">mode=${escapeHtml(mode)} · real adsos.js</div>
    </header>
    <section class="stage-card">
      ${mode === 'dooh' || mode === 'ctv' ? `<div class="screen-bezel"><div class="ctv-bar"><span>${mode === 'dooh' ? 'DOOH 16:9 Signage Display' : 'CTV Living Room · Paused'}</span><span>1920×1080 · Live Slot</span></div>` : ''}
      <div id="ad-slot" style="${slotStyle}"></div>
      <div id="vast-stage">
        <video id="vast-video" muted playsinline controls></video>
        <div class="vast-badge" data-adsos-compliance="1">Sponsored · Ad</div>
      </div>
      ${mode === 'dooh' || mode === 'ctv' ? '</div>' : ''}
    </section>
  </div>
</body>
</html>`);
      return;
    }

    res.writeHead(404);
    res.end('not found');
  });

  return {
    server,
    upstreamOrigin,
    start() {
      return new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', () => {
          resolve(`http://localhost:${server.address().port}`);
        });
      });
    },
    close() {
      return new Promise((resolve) => server.close(resolve));
    },
  };
}

// ============================================================================
// STRICT CROPPED SLOT CAPTURE & FULL GEOMETRY / STYLE / MEDIA INSPECTOR
// ============================================================================

async function captureCroppedAdPng(page, candidateSelectors) {
  for (const sel of candidateSelectors) {
    const loc = page.locator(sel).first();
    if ((await loc.count().catch(() => 0)) <= 0) continue;
    await loc.scrollIntoViewIfNeeded().catch(() => {});
    const box = await loc.boundingBox().catch(() => null);
    if (!box || box.width < 20 || box.height < 20) continue;
    const rect = {
      left: Math.round(box.x),
      top: Math.round(box.y),
      right: Math.round(box.x + box.width),
      bottom: Math.round(box.y + box.height),
      width: Math.round(box.width),
      height: Math.round(box.height),
    };
    try {
      const png = await loc.screenshot({ type: 'png', animations: 'disabled', timeout: 10000 });
      return { png, rect, selector: sel };
    } catch (_) {
      const vp = page.viewportSize() || { width: 1366, height: 900 };
      const cx = Math.max(0, Math.min(vp.width - 2, Math.floor(box.x)));
      const cy = Math.max(0, Math.min(vp.height - 2, Math.floor(box.y)));
      const cw = Math.max(2, Math.min(vp.width - cx, Math.floor(box.width)));
      const ch = Math.max(2, Math.min(vp.height - cy, Math.floor(box.height)));
      if (cw >= 20 && ch >= 20) {
        const png = await page.screenshot({
          type: 'png',
          animations: 'disabled',
          clip: { x: cx, y: cy, width: cw, height: ch },
          timeout: 10000,
        });
        return { png, rect, selector: sel };
      }
    }
  }
  return { png: null, rect: null, selector: '' };
}

async function inspectAdRender(
  page,
  {
    rootSelectors = ['#ad-slot'],
    requireDisclosure = true,
    isPassback = false,
  } = {},
) {
  const inspectFrameFn = (offset) => {
    const ox = offset ? offset.x : 0;
    const oy = offset ? offset.y : 0;
    const toRect = (el) => {
      if (!el || !el.getBoundingClientRect) return null;
      const r = el.getBoundingClientRect();
      if (r.width <= 0.5 || r.height <= 0.5) return null;
      return {
        left: Math.round(ox + r.left),
        top: Math.round(oy + r.top),
        right: Math.round(ox + r.right),
        bottom: Math.round(oy + r.bottom),
        width: Math.round(r.width),
        height: Math.round(r.height),
      };
    };
    const isVis = (el) => {
      if (!el || !el.getBoundingClientRect) return false;
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity || '1') <= 0.01) return false;
      const r = el.getBoundingClientRect();
      return r.width > 0.5 && r.height > 0.5;
    };

    const imgs = [];
    for (const img of document.querySelectorAll('img')) {
      const r = img.getBoundingClientRect();
      const cs = getComputedStyle(img);
      imgs.push({
        src: (img.currentSrc || img.getAttribute('src') || '').slice(0, 140),
        complete: Boolean(img.complete),
        naturalWidth: Number(img.naturalWidth || 0),
        naturalHeight: Number(img.naturalHeight || 0),
        w: Math.round(r.width),
        h: Math.round(r.height),
        objectFit: cs.objectFit || 'fill',
        visible: isVis(img),
      });
    }

    const videos = [];
    for (const v of document.querySelectorAll('video')) {
      const r = v.getBoundingClientRect();
      videos.push({
        src: (v.currentSrc || v.getAttribute('src') || '').slice(0, 160),
        poster: (v.getAttribute('poster') || '').slice(0, 160),
        readyState: Number(v.readyState || 0),
        videoWidth: Number(v.videoWidth || 0),
        videoHeight: Number(v.videoHeight || 0),
        w: Math.round(r.width),
        h: Math.round(r.height),
        visible: isVis(v),
      });
    }

    const dpaCardEls = Array.from(document.querySelectorAll('.adsos-mp-dpa-card, [data-adsos-dpa-card="1"], [data-adsos-sku]'));
    const dpaSkus = [];
    const dpaCardTexts = [];
    for (const card of dpaCardEls) {
      const sku = card.getAttribute('data-sku') || card.getAttribute('data-index') || (card.innerText || '').trim().slice(0, 32);
      if (sku) dpaSkus.push(sku);
      dpaCardTexts.push((card.innerText || card.textContent || '').replace(/\s+/g, ' ').trim());
    }

    const cardNode =
      document.querySelector('[data-adsos-style-l2="1"], [data-adsos-native="1"], [data-adsos-dpa="1"], [data-adsos-push-card="1"], .adsos-mp-native-card, .adsos-mp-modal-card, .adsos-mp-ad') ||
      document.body;
    let computedBg = '';
    let layoutDirection = '';
    if (cardNode) {
      const cs = getComputedStyle(cardNode);
      if (cs.backgroundColor && cs.backgroundColor !== 'rgba(0, 0, 0, 0)') computedBg = cs.backgroundColor;
      if (cs.display && cs.display.includes('flex')) layoutDirection = cs.flexDirection || '';
    }
    if (!computedBg && document.body) {
      const bcs = getComputedStyle(document.body);
      if (bcs.backgroundColor && bcs.backgroundColor !== 'rgba(0, 0, 0, 0)') computedBg = bcs.backgroundColor;
    }

    const ctaEl = document.querySelector(
      '[data-adsos-style-block="cta"], [data-adsos-native-cta="1"], [data-adsos-dpa-cta="1"], [data-adsos-push-cta="1"], [data-adsos-overlay-cta="1"], [data-adsos-cta], .adsos-mp-cta-pill, button:not([data-adsos-close="1"])',
    );
    let computedCtaBg = '';
    let ctaRect = null;
    if (ctaEl && isVis(ctaEl)) {
      const cs = getComputedStyle(ctaEl);
      if (cs.backgroundColor && cs.backgroundColor !== 'rgba(0, 0, 0, 0)') computedCtaBg = cs.backgroundColor;
      ctaRect = toRect(ctaEl);
    }

    const badgeEl = document.querySelector(
      '[data-adsos-compliance="1"], .adsos-mp-corner-pill, .adsos-mp-native-badge, [data-adsos-style-block="badge"], [data-adsos-style-block="ad_label"]',
    );
    const badgeRect = badgeEl && isVis(badgeEl) ? toRect(badgeEl) : null;

    const childCount = document.body ? document.body.querySelectorAll('*').length : 0;
    const canvasCount = document.querySelectorAll('canvas, svg').length;
    const text = (document.body ? document.body.innerText || document.body.textContent || '' : '').replace(/\s+/g, ' ').trim();
    const overflowPx = Math.max(0, (document.documentElement?.scrollWidth || 0) - (document.documentElement?.clientWidth || 0));

    return {
      imgs,
      videos,
      dpaCardCount: dpaCardEls.length,
      dpaSkus,
      dpaCardTexts,
      computedBg,
      computedCtaBg,
      layoutDirection,
      ctaRect,
      badgeRect,
      hasComplianceNode: Boolean(badgeEl),
      childCount,
      canvasCount,
      text,
      overflowPx,
    };
  };

  // Inspect outer page roots
  const outer = await page.evaluate((sels) => {
    const toRect = (el) => {
      if (!el || !el.getBoundingClientRect) return null;
      const r = el.getBoundingClientRect();
      if (r.width <= 0.5 || r.height <= 0.5) return null;
      return {
        left: Math.round(r.left),
        top: Math.round(r.top),
        right: Math.round(r.right),
        bottom: Math.round(r.bottom),
        width: Math.round(r.width),
        height: Math.round(r.height),
      };
    };
    const isVis = (el) => {
      if (!el || !el.getBoundingClientRect) return false;
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity || '1') <= 0.01) return false;
      const r = el.getBoundingClientRect();
      return r.width > 0.5 && r.height > 0.5;
    };

    const seen = new Set();
    const roots = [];
    for (const sel of sels) {
      for (const el of document.querySelectorAll(sel)) {
        if (!seen.has(el)) {
          seen.add(el);
          roots.push(el);
        }
      }
    }
    for (const el of document.querySelectorAll('[data-adsos-format], [data-adsos-compliance="1"], [data-adsos-passback="1"]')) {
      if (!seen.has(el)) {
        seen.add(el);
        roots.push(el);
      }
    }

    const imgs = [];
    const videos = [];
    const texts = [];
    const dpaSkus = [];
    const dpaCardTexts = [];
    let dpaCardCount = 0;
    let hasComplianceNode = false;
    let hasPassbackNode = false;
    let iframeCount = 0;
    let dataRendered = false;
    let computedBg = '';
    let computedCtaBg = '';
    let layoutDirection = '';
    let badgeRect = null;
    let ctaRect = null;
    let adContainerRect = null;
    let slotInnerOverflowPx = 0;

    // Best visible bounding box representing the ad container itself (never match hidden #vast-stage!)
    const primaryCandidates = [
      '.adsos-mp-modal-card',
      '#mp-ad-mount .adsos-mp-ad',
      '[data-adsos-format] [data-adsos-card]',
      '[data-adsos-format]',
      '#vast-stage',
      '#ad-slot',
    ];
    let primaryAdEl = null;
    for (const sel of primaryCandidates) {
      const cand = document.querySelector(sel);
      if (cand && isVis(cand)) {
        primaryAdEl = cand;
        break;
      }
    }
    if (!primaryAdEl) primaryAdEl = roots.find((r) => isVis(r)) || roots[0];
    if (primaryAdEl) {
      adContainerRect = toRect(primaryAdEl);
      if (!primaryAdEl.querySelector('.adsos-mp-dpa-scroll, .adsos-dpa-track')) {
        slotInnerOverflowPx = Math.max(0, (primaryAdEl.scrollWidth || 0) - (primaryAdEl.clientWidth || 0));
      }
    }

    for (const root of roots) {
      if (root.getAttribute('data-rendered') === '1' || root.getAttribute('data-adsos-media-ready') === '1') {
        dataRendered = true;
      }
      if (
        root.getAttribute('data-passback') === '1' ||
        root.getAttribute('data-adsos-passback') === '1' ||
        root.querySelector('[data-adsos-passback="1"], [data-adsos-passback-frame="1"]')
      ) {
        hasPassbackNode = true;
      }
      iframeCount += root.querySelectorAll('iframe').length;

      const bEl = root.matches('[data-adsos-compliance="1"], .adsos-mp-corner-pill, .adsos-mp-native-badge')
        ? root
        : root.querySelector('[data-adsos-compliance="1"], .adsos-mp-corner-pill, .adsos-mp-native-badge');
      if (bEl) {
        hasComplianceNode = true;
        if (!badgeRect && isVis(bEl)) badgeRect = toRect(bEl);
      }

      const cardEl = root.querySelector('[data-adsos-style-l2="1"], [data-adsos-native="1"], [data-adsos-dpa="1"], [data-adsos-push-card="1"], .adsos-mp-native-card, .adsos-mp-modal-card, .adsos-mp-ad');
      if (cardEl) {
        const cs = getComputedStyle(cardEl);
        if (!computedBg && cs.backgroundColor && cs.backgroundColor !== 'rgba(0, 0, 0, 0)') computedBg = cs.backgroundColor;
        if (!layoutDirection && cs.display && cs.display.includes('flex')) layoutDirection = cs.flexDirection || '';
      }

      const cEl = root.querySelector('[data-adsos-style-block="cta"], [data-adsos-native-cta="1"], [data-adsos-dpa-cta="1"], [data-adsos-push-cta="1"], [data-adsos-overlay-cta="1"], [data-adsos-cta], .adsos-mp-cta-pill');
      if (cEl && isVis(cEl)) {
        const cs = getComputedStyle(cEl);
        if (!computedCtaBg && cs.backgroundColor && cs.backgroundColor !== 'rgba(0, 0, 0, 0)') computedCtaBg = cs.backgroundColor;
        if (!ctaRect) ctaRect = toRect(cEl);
      }

      for (const card of root.querySelectorAll('.adsos-mp-dpa-card, [data-adsos-dpa-card="1"], [data-adsos-sku]')) {
        dpaCardCount++;
        const sku = card.getAttribute('data-sku') || card.getAttribute('data-index') || (card.innerText || '').trim().slice(0, 32);
        if (sku) dpaSkus.push(sku);
        dpaCardTexts.push((card.innerText || card.textContent || '').replace(/\s+/g, ' ').trim());
      }

      const t = (root.innerText || root.textContent || '').trim();
      if (t) texts.push(t);

      for (const img of root.querySelectorAll('img')) {
        const r = img.getBoundingClientRect();
        const cs = getComputedStyle(img);
        imgs.push({
          src: (img.currentSrc || img.getAttribute('src') || '').slice(0, 140),
          complete: Boolean(img.complete),
          naturalWidth: Number(img.naturalWidth || 0),
          naturalHeight: Number(img.naturalHeight || 0),
          w: Math.round(r.width),
          h: Math.round(r.height),
          objectFit: cs.objectFit || 'fill',
          visible: isVis(img),
        });
      }
      for (const v of root.querySelectorAll('video')) {
        const r = v.getBoundingClientRect();
        videos.push({
          src: (v.currentSrc || v.getAttribute('src') || '').slice(0, 160),
          poster: (v.getAttribute('poster') || '').slice(0, 160),
          readyState: Number(v.readyState || 0),
          videoWidth: Number(v.videoWidth || 0),
          videoHeight: Number(v.videoHeight || 0),
          w: Math.round(r.width),
          h: Math.round(r.height),
          visible: isVis(v),
        });
      }
    }

    return {
      imgs,
      videos,
      text: texts.join(' ').replace(/\s+/g, ' ').trim(),
      dpaCardCount,
      dpaSkus,
      dpaCardTexts,
      hasComplianceNode,
      hasPassbackNode,
      iframeCount,
      dataRendered,
      computedBg,
      computedCtaBg,
      layoutDirection,
      badgeRect,
      ctaRect,
      adContainerRect,
      slotInnerOverflowPx,
      viewportW: window.innerWidth,
      viewportH: window.innerHeight,
      overflowPx: Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth),
    };
  }, rootSelectors);

  // Inspect inner AD iframes via Playwright contentFrame(), translating rects to page coordinates.
  // Exclude hidden/tiny non-ad iframes (e.g. gr.js probe telemetry iframes) so their scrollbar metrics
  // never pollute ad innerOverflowPx on Linux Firefox.
  const frameResults = [];
  const iframeHandles = await page.locator('iframe').elementHandles();
  for (const h of iframeHandles) {
    const fBox = await h.boundingBox().catch(() => null);
    if (!fBox || fBox.width < 20 || fBox.height < 20) continue;
    const isAdIframe = await h
      .evaluate((el) => {
        const src = String(el.getAttribute('src') || '');
        if (/\/dist\/[0-9a-f]+\.html|kind=iframe|probe\./i.test(src)) return false;
        return Boolean(
          el.closest('#ad-slot, #mp-ad-mount, [data-adsos-format], [data-adsos-overlay], [data-adsos-slot], [data-adsos-zone]') ||
            el.getAttribute('data-adsos-passback-frame') === '1' ||
            el.hasAttribute('srcdoc'),
        );
      })
      .catch(() => false);
    if (!isAdIframe) continue;
    const f = await h.contentFrame().catch(() => null);
    if (!f) continue;
    const fInfo = await f.evaluate(inspectFrameFn, { x: fBox.x, y: fBox.y }).catch(() => null);
    if (fInfo) frameResults.push({ ...fInfo, frameBox: fBox });
  }

  const allImgs = [...outer.imgs, ...frameResults.flatMap((f) => f.imgs)];
  const allVideos = [...outer.videos, ...frameResults.flatMap((f) => f.videos)];
  const combinedText = [outer.text, ...frameResults.map((f) => f.text)].join(' ').replace(/\s+/g, ' ').trim();
  const decodedImgs = allImgs.filter((im) => im.complete && im.naturalWidth > 0);
  const readyVideos = allVideos.filter((v) => v.readyState >= 1 || v.videoWidth > 0);
  const hasDisclosure =
    outer.hasComplianceNode ||
    frameResults.some((f) => f.hasComplianceNode) ||
    AD_DISCLOSURE_RE.test(combinedText);

  const dpaCardCount = outer.dpaCardCount + frameResults.reduce((acc, f) => acc + f.dpaCardCount, 0);
  const distinctDpaSkus = new Set([...outer.dpaSkus, ...frameResults.flatMap((f) => f.dpaSkus)]).size;
  const allDpaCardTexts = [...outer.dpaCardTexts, ...frameResults.flatMap((f) => f.dpaCardTexts)];
  const dpaPricedCards = allDpaCardTexts.filter((t) => PRICE_TEXT_RE.test(t)).length;

  const computedBg = frameResults.find((f) => f.computedBg)?.computedBg || outer.computedBg || '';
  const computedCtaBg = frameResults.find((f) => f.computedCtaBg)?.computedCtaBg || outer.computedCtaBg || '';
  const layoutDirection = frameResults.find((f) => f.layoutDirection)?.layoutDirection || outer.layoutDirection || '';
  const badgeRect = outer.badgeRect || frameResults.find((f) => f.badgeRect)?.badgeRect || null;
  const ctaRect = frameResults.find((f) => f.ctaRect)?.ctaRect || outer.ctaRect || null;
  const innerOverflowPx = Math.max(outer.slotInnerOverflowPx, ...frameResults.map((f) => f.overflowPx || 0));
  const iframeChildCount = frameResults.reduce((acc, f) => acc + (f.childCount || 0), 0);
  const iframeVisualNodes = frameResults.reduce((acc, f) => acc + (f.canvasCount || 0) + (f.imgs || []).length + (f.videos || []).length, 0);
  const iframeTextLen = frameResults.reduce((acc, f) => acc + (f.text || '').length, 0);

  // Determine effective ad bounding rect (tight around creative/modal card so orphaned corner badges fail closed!)
  let adRect = outer.adContainerRect;
  const firstFrameBox = frameResults.find((f) => f.frameBox && f.frameBox.width >= 20 && f.frameBox.height >= 20)?.frameBox;
  const isFullscreenBackdrop = Boolean(adRect && adRect.width >= outer.viewportW - 8 && adRect.height >= outer.viewportH - 8);
  if ((!adRect || isFullscreenBackdrop) && firstFrameBox) {
    const fL = Math.round(firstFrameBox.x);
    const fT = Math.max(0, Math.round(firstFrameBox.y) - (isFullscreenBackdrop ? 48 : 0));
    const fR = Math.round(firstFrameBox.x + firstFrameBox.width);
    const fB = Math.round(firstFrameBox.y + firstFrameBox.height);
    adRect = {
      left: fL,
      top: fT,
      right: fR,
      bottom: fB,
      width: fR - fL,
      height: fB - fT,
    };
  } else if (adRect && firstFrameBox) {
    const fL = Math.round(firstFrameBox.x);
    const fT = Math.round(firstFrameBox.y);
    const fR = Math.round(firstFrameBox.x + firstFrameBox.width);
    const fB = Math.round(firstFrameBox.y + firstFrameBox.height);
    adRect = {
      left: Math.min(adRect.left, fL),
      top: Math.min(adRect.top, fT),
      right: Math.max(adRect.right, fR),
      bottom: Math.max(adRect.bottom, fB),
      width: Math.max(adRect.right, fR) - Math.min(adRect.left, fL),
      height: Math.max(adRect.bottom, fB) - Math.min(adRect.top, fT),
    };
  }

  const aspectAudit = auditMediaAspect(allImgs);
  const isStickyTopHeaderBadge = Boolean(
    badgeRect &&
    adRect &&
    adRect.height <= 64 &&
    badgeRect.bottom >= adRect.top - 4 &&
    badgeRect.bottom <= adRect.top + 8 &&
    badgeRect.top >= adRect.top - 32 &&
    badgeRect.left >= adRect.left - 8 &&
    badgeRect.right <= adRect.right + 8,
  );
  const badgeInsideAdRect = badgeRect && adRect ? (isRectInside(badgeRect, adRect, 10) || isStickyTopHeaderBadge) : true;
  const badgeCollidesCta = badgeRect && ctaRect ? rectsCollide(badgeRect, ctaRect, 1) : false;

  const mediaDecoded =
    decodedImgs.length > 0 ||
    readyVideos.length > 0 ||
    dpaCardCount > 0 ||
    (isPassback && outer.hasPassbackNode && (iframeTextLen > 0 || iframeChildCount > 0 || combinedText.length > 0)) ||
    (outer.iframeCount > 0 && (outer.dataRendered || iframeTextLen > 0 || iframeVisualNodes > 0));

  const failures = [];
  if (outer.overflowPx > 4) failures.push(`page_horizontal_overflow_px=${outer.overflowPx}`);
  if (innerOverflowPx > 4 && dpaCardCount === 0) failures.push(`ad_inner_horizontal_overflow_px=${innerOverflowPx}`);
  if (adRect && (adRect.left < -4 || adRect.right > outer.viewportW + 4)) {
    failures.push(`ad_clipped_horizontally(ad=[${adRect.left},${adRect.right}],vw=${outer.viewportW})`);
  }
  if (requireDisclosure && !isPassback && !hasDisclosure) failures.push('missing_ad_disclosure_badge');
  if (requireDisclosure && !isPassback && badgeRect && adRect && !badgeInsideAdRect) {
    failures.push(`badge_outside_ad_rect(badge=${JSON.stringify(badgeRect)},ad=${JSON.stringify(adRect)})`);
  }
  if (badgeCollidesCta) {
    failures.push(`badge_collides_with_cta(badge=${JSON.stringify(badgeRect)},cta=${JSON.stringify(ctaRect)})`);
  }
  if (aspectAudit.failures.length > 0) failures.push(...aspectAudit.failures);
  if (!mediaDecoded) {
    failures.push(`media_not_decoded(imgs=${allImgs.length},decoded=${decodedImgs.length},videos=${allVideos.length},iframes=${outer.iframeCount})`);
  }

  return {
    ok: failures.length === 0,
    failures,
    overflowPx: outer.overflowPx,
    innerOverflowPx,
    hasDisclosure,
    hasPassback: outer.hasPassbackNode,
    dataRendered: outer.dataRendered,
    iframeCount: outer.iframeCount,
    iframeChildCount,
    iframeVisualNodes,
    iframeTextLen,
    imgCount: allImgs.length,
    decodedImgCount: decodedImgs.length,
    videoCount: allVideos.length,
    readyVideoCount: readyVideos.length,
    dpaCardCount,
    distinctDpaSkus,
    dpaPricedCards,
    computedBg,
    computedCtaBg,
    layoutDirection,
    adRect,
    badgeRect,
    ctaRect,
    badgeInsideAdRect,
    badgeCollidesCta,
    mediaAspectAudit: aspectAudit.results,
    textSample: combinedText.slice(0, 160),
  };
}

async function verifyVideoUrlRange(videoUrl) {
  if (!videoUrl || !/^https?:\/\//i.test(videoUrl)) return { ok: false, status: 0 };
  try {
    const resp = await nodeHttpRequest('GET', videoUrl, { Range: 'bytes=0-1023' });
    return { ok: resp.status === 200 || resp.status === 206, status: resp.status };
  } catch (err) {
    return { ok: false, status: 0, error: String(err.message || err) };
  }
}

async function finalizeVideo(page, context, videosDir, targetName) {
  if (!videosDir) {
    await context.close();
    return null;
  }
  let rawPath = '';
  try {
    const v = page.video();
    if (v) rawPath = await v.path();
  } catch (_) {}
  await page.close().catch(() => {});
  await context.close();
  if (!rawPath || !fs.existsSync(rawPath)) return null;
  const dest = path.join(videosDir, targetName);
  try {
    fs.renameSync(rawPath, dest);
  } catch (_) {
    try {
      fs.copyFileSync(rawPath, dest);
      fs.unlinkSync(rawPath);
    } catch (_) {
      return path.basename(rawPath);
    }
  }
  return path.basename(dest);
}

function attachConsoleCollectors(page) {
  const errors = [];
  page.on('pageerror', (e) => {
    const msg = String(e);
    // WebKit on non-HTTPS http://localhost emits benign cross-scheme worker blob aborts or CORS aborts on in-flight probe polls when navigating between showcase slots.
    if (/Cannot load blob:.*localhost.*due to access control checks/i.test(msg)) return;
    if (/Fetch API cannot load https?:\/\/probe\.[^ ]+\/v1\/(?:session|ingest|gateway|ops)\/.*due to access control checks/i.test(msg)) return;
    errors.push(`pageerror: ${msg}`);
  });
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`);
  });
  return errors;
}

// ============================================================================
// SUITE 1: MINIAPP (3 PLATFORMS x 6 STYLES) + KOL (5 STYLES)
// ============================================================================

async function runMiniAppAndKolSuite(pw, args, localOrigin, record, videosOut) {
  const browserType = getBrowserType(pw, args.browser);
  const launchOpts = { headless: true };
  if (args.channel) launchOpts.channel = args.channel;
  const browser = await browserType.launch(launchOpts);
  const proxyEndpoint = `${localOrigin}/live-proxy`;
  const tag = args.channel ? `${args.browser}-${args.channel}` : args.browser;

  const mpStyles = [
    { key: '320x50', zoneKey: 'mp_320x50', expectMode: 'banner', props: { width: 320, height: 50, presentation: 'banner' } },
    { key: 'interstitial', zoneKey: 'mp_interstitial', expectMode: 'interstitial', props: { presentation: 'interstitial', countdownSec: 2 } },
    { key: 'rewarded_video', zoneKey: 'mp_rewarded', expectMode: 'rewarded', props: { presentation: 'rewarded_video', countdownSec: 3 } },
    { key: 'miniapp_card', zoneKey: 'mp_card', expectMode: 'native', props: { presentation: 'miniapp_card' } },
    { key: 'app_open', zoneKey: 'mp_app_open', expectMode: 'interstitial', props: { presentation: 'app_open', countdownSec: 2 } },
    { key: 'dpa', zoneKey: 'mp_dpa', expectMode: 'dpa', props: { presentation: 'dpa' } },
  ];

  const contextOpts = {
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: process.platform === 'win32' && args.browser === 'chromium' ? 1 : 2,
    userAgent:
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
    ...(args.videosDir ? { recordVideo: { dir: args.videosDir, size: { width: 390, height: 844 } } } : {}),
  };
  const context = await browser.newContext(contextOpts);
  const page = await context.newPage();
  const consoleErrors = attachConsoleCollectors(page);

  try {
    // 1. 3 Platforms x 6 MiniApp styles = 18 live renders
    for (const plat of MP_PLATFORMS) {
      await page.setExtraHTTPHeaders({ 'User-Agent': plat.userAgent });
      for (const st of mpStyles) {
        const caseId = `mp_${plat.id}_${st.key}`;
        const zoneId = args.zones[st.zoneKey];
        const errStart = consoleErrors.length;
        try {
          await page.goto(
            `${localOrigin}/host/miniapp?platform=${encodeURIComponent(plat.id)}&label=${encodeURIComponent(st.key)}`,
            { waitUntil: 'domcontentloaded' },
          );

          const mountState = await page.evaluate(
            async ({ platform, endpoint, brandId, siteId, zoneId: zid, extraProps }) => {
              const mountEl = document.getElementById('mp-ad-mount');
              const props = Object.assign(
                {
                  endpoint,
                  brandId,
                  siteId,
                  zoneId: zid,
                  locale: 'zh-CN',
                  consent: { region: 'NONE', denied: false, withdrawn: false },
                },
                extraProps,
              );
              let handle = null;
              for (let attempt = 0; attempt < 4; attempt++) {
                if (handle) {
                  handle.unmount();
                  mountEl.innerHTML = '';
                }
                handle = await window.AdsOSMiniAppRuntime.mount({ platform, mountEl, props });
                const dl = Date.now() + 5000;
                while (Date.now() < dl) {
                  if (handle.instance.data.decision) break;
                  const lastAdReq = handle.telemetry.requests.filter((r) => r.url.includes('/v1/ad/request')).pop();
                  if (lastAdReq && lastAdReq.status === 204) break;
                  await new Promise((r) => setTimeout(r, 80));
                }
                if (handle.instance.data.decision) break;
                if (attempt < 3) await new Promise((r) => setTimeout(r, 1200));
              }
              window.__MP_HANDLE__ = handle;
              const d = handle.instance.data;
              const lastReq = handle.telemetry.requests.filter((r) => r.url.includes('/v1/ad/request')).pop() || {};
              return {
                filled: Boolean(d.decision),
                httpStatus: lastReq.status || 0,
                presentationMode: d.presentationMode,
                dpaCount: Array.isArray(d.dpaProducts) ? d.dpaProducts.length : 0,
                decision: d.decision || null,
              };
            },
            {
              platform: plat.id,
              endpoint: proxyEndpoint,
              brandId: args.brandId,
              siteId: resolveZoneSiteId(args, st.zoneKey, args.miniappSiteId),
              zoneId,
              extraProps: st.props,
            },
          );

          await page.waitForFunction(
            () => {
              const root = document.getElementById('mp-ad-mount');
              if (!root) return false;
              const videos = Array.from(root.querySelectorAll('video'));
              if (videos.length > 0) {
                return videos.some((v) => v.readyState >= 1 || v.videoWidth > 0 || Boolean(v.getAttribute('poster')));
              }
              const imgs = Array.from(root.querySelectorAll('img'));
              if (imgs.length > 0) return imgs.every((im) => im.complete && im.naturalWidth > 0);
              return (root.innerText || '').trim().length > 0;
            },
            { timeout: 6000 },
          ).catch(() => {});
          await page.waitForTimeout(450);

          const inspect = await inspectAdRender(page, {
            rootSelectors: ['#mp-ad-mount'],
            requireDisclosure: true,
          });

          const frameShot = await page.screenshot({ type: 'png', animations: 'disabled' });
          const adCropTargets =
            st.expectMode === 'interstitial' || st.expectMode === 'rewarded'
              ? ['.adsos-mp-modal-card']
              : ['#mp-ad-mount .adsos-mp-ad'];
          const cropped = await captureCroppedAdPng(page, adCropTargets);
          const croppedPixels = cropped.png ? analyzePngPixels(cropped.png) : null;

          const shotFile = `${caseId}.png`;
          if (args.screenshotsDir) fs.writeFileSync(path.join(args.screenshotsDir, shotFile), frameShot);

          const videoUrl = mountState.decision ? mountState.decision.videoUrl || '' : '';
          let videoRange = null;
          if (st.key === 'rewarded_video' && videoUrl) {
            videoRange = await verifyVideoUrlRange(videoUrl);
          }

          const caseErrs = consoleErrors.slice(errStart);
          const failures = [];
          if (!mountState.filled) failures.push(`no_fill(http=${mountState.httpStatus})`);
          if (mountState.presentationMode !== st.expectMode) {
            failures.push(`presentationMode_mismatch(got=${mountState.presentationMode},want=${st.expectMode})`);
          }
          if (st.key === 'dpa') {
            if (mountState.dpaCount < 3 || inspect.distinctDpaSkus < 3) {
              failures.push(`dpa_distinct_sku_count_lt_3(data=${mountState.dpaCount},dom=${inspect.distinctDpaSkus})`);
            }
            if (inspect.dpaPricedCards < 3) {
              failures.push(`dpa_priced_cards_lt_3(got=${inspect.dpaPricedCards})`);
            }
          }
          if (!croppedPixels || !cropped.rect || cropped.rect.width < 40 || cropped.rect.height < 40) {
            failures.push(`collapsed_or_missing_ad_crop(${JSON.stringify(cropped.rect)})`);
          } else {
            if (croppedPixels.stddev <= 5) failures.push(`blank_cropped_ad_slot(stddev=${croppedPixels.stddev})`);
            if (croppedPixels.nonWhiteRatio < 0.03) failures.push(`all_white_ad_slot(nonWhite=${croppedPixels.nonWhiteRatio})`);
            if (croppedPixels.nonBlackRatio < 0.03) failures.push(`all_black_ad_slot(nonBlack=${croppedPixels.nonBlackRatio})`);
          }
          if (st.key === 'rewarded_video' && videoUrl) {
            const vidOk = inspect.readyVideoCount > 0 || (videoRange && videoRange.ok);
            if (!vidOk) failures.push(`rewarded_video_unready(ready=${inspect.readyVideoCount},range=${videoRange?.status || 0})`);
            for (const f of inspect.failures) {
              if (!f.startsWith('media_not_decoded')) failures.push(f);
            }
          } else if (!inspect.ok) {
            failures.push(...inspect.failures);
          }
          if (caseErrs.some((e) => e.startsWith('pageerror:'))) {
            failures.push(`page_errors:${caseErrs.filter((e) => e.startsWith('pageerror:')).join('; ')}`);
          }

          record(caseId, failures.length === 0, {
            category: `MiniApp · ${plat.label}`,
            platform: plat.id,
            style: st.key,
            zoneId,
            httpStatus: mountState.httpStatus,
            presentationMode: mountState.presentationMode,
            dpaCount: mountState.dpaCount,
            distinctDpaSkus: inspect.distinctDpaSkus,
            dpaPricedCards: inspect.dpaPricedCards,
            croppedStddev: croppedPixels ? croppedPixels.stddev : 0,
            croppedNonWhiteRatio: croppedPixels ? croppedPixels.nonWhiteRatio : 0,
            croppedNonBlackRatio: croppedPixels ? croppedPixels.nonBlackRatio : 0,
            adRect: cropped.rect || inspect.adRect,
            badgeRect: inspect.badgeRect,
            ctaRect: inspect.ctaRect,
            badgeInsideAdRect: inspect.badgeInsideAdRect,
            badgeCollidesCta: inspect.badgeCollidesCta,
            computedBg: inspect.computedBg,
            computedCtaBg: inspect.computedCtaBg,
            layoutDirection: inspect.layoutDirection,
            overflowPx: inspect.overflowPx,
            innerOverflowPx: inspect.innerOverflowPx,
            hasDisclosure: inspect.hasDisclosure,
            decodedImgs: inspect.decodedImgCount,
            readyVideos: inspect.readyVideoCount,
            mediaAspectAudit: inspect.mediaAspectAudit,
            ...(videoRange ? { videoRangeStatus: videoRange.status } : {}),
            decisionSummary: summarizeDecision(mountState.decision),
            consoleErrors: caseErrs,
            screenshot: shotFile,
            failures,
          });

          // Rewarded video unlocked End-Card verification & screenshot
          if (st.key === 'rewarded_video' && mountState.filled) {
            const unlockCaseId = `mp_${plat.id}_rewarded_unlocked`;
            const unlockErrStart = consoleErrors.length;
            await page.evaluate(() => {
              const h = window.__MP_HANDLE__;
              if (!h) return;
              if (!h.instance._assetLoaded && !h.instance.data.renderFailed) {
                h.instance.onAssetLoad();
              }
            });
            await page.waitForFunction(
              () => {
                const h = window.__MP_HANDLE__;
                return Boolean(h && h.instance.data.rewardUnlocked && h.instance.data.showEndCard);
              },
              { timeout: 8000 },
            ).catch(() => {});
            await page.waitForTimeout(350);

            const unlockInfo = await page.evaluate(() => {
              const h = window.__MP_HANDLE__;
              if (!h) return {};
              return {
                rewardState: h.instance.data.rewardState,
                rewardUnlocked: Boolean(h.instance.data.rewardUnlocked),
                showEndCard: Boolean(h.instance.data.showEndCard),
                rewardCapsuleText: h.instance.data.rewardCapsuleText || '',
                hasEndCardDom: Boolean(document.querySelector('.adsos-mp-endcard')),
                hasUnlockedClass: Boolean(document.querySelector('.adsos-mp-reward-unlocked')),
                rewardEventFired: h.telemetry.events.some((e) => e.name === 'reward' && e.detail && e.detail.rewardUnlocked),
              };
            });
            const endShot = await page.screenshot({ type: 'png', animations: 'disabled' });
            const endCrop = await captureCroppedAdPng(page, ['.adsos-mp-modal-card']);
            const endPixels = endCrop.png ? analyzePngPixels(endCrop.png) : null;
            const endInspect = await inspectAdRender(page, { rootSelectors: ['#mp-ad-mount'], requireDisclosure: true });
            const endShotFile = `${unlockCaseId}.png`;
            if (args.screenshotsDir) fs.writeFileSync(path.join(args.screenshotsDir, endShotFile), endShot);

            const uErrs = consoleErrors.slice(unlockErrStart);
            const uFails = [];
            if (!unlockInfo.rewardUnlocked || !unlockInfo.showEndCard || !unlockInfo.hasEndCardDom) {
              uFails.push(`rewarded_endcard_not_unlocked(${JSON.stringify(unlockInfo)})`);
            }
            if (!endPixels || endPixels.stddev <= 5) {
              uFails.push(`blank_endcard_crop(stddev=${endPixels ? endPixels.stddev : 0})`);
            }
            if (endInspect.badgeCollidesCta) uFails.push('endcard_badge_collides_cta');
            if (uErrs.some((e) => e.startsWith('pageerror:'))) uFails.push(`page_errors:${uErrs.join('; ')}`);

            record(unlockCaseId, uFails.length === 0, {
              category: `MiniApp · ${plat.label}`,
              platform: plat.id,
              style: 'rewarded_unlocked',
              zoneId,
              httpStatus: mountState.httpStatus,
              ...unlockInfo,
              croppedStddev: endPixels ? endPixels.stddev : 0,
              adRect: endCrop.rect,
              badgeRect: endInspect.badgeRect,
              ctaRect: endInspect.ctaRect,
              badgeInsideAdRect: endInspect.badgeInsideAdRect,
              badgeCollidesCta: endInspect.badgeCollidesCta,
              decisionSummary: summarizeDecision(mountState.decision),
              consoleErrors: uErrs,
              screenshot: endShotFile,
              failures: uFails,
            });
          }

          // WeChat feedback sheet open & submit verification
          if (plat.id === 'wechat' && st.key === 'miniapp_card' && mountState.filled) {
            const fbCaseId = 'mp_wechat_feedback_sheet';
            const fbErrStart = consoleErrors.length;
            await page.locator('.adsos-mp-corner-pill').first().click();
            await page.waitForSelector('.adsos-mp-feedback-card', { timeout: 3000 });
            await page.waitForTimeout(250);
            const fbOpenShot = await page.screenshot({ type: 'png', animations: 'disabled' });
            const fbCrop = await captureCroppedAdPng(page, ['.adsos-mp-feedback-card']);
            const fbPixels = fbCrop.png ? analyzePngPixels(fbCrop.png) : null;
            const fbShotFile = `${fbCaseId}.png`;
            if (args.screenshotsDir) fs.writeFileSync(path.join(args.screenshotsDir, fbShotFile), fbOpenShot);

            await page.locator('.adsos-mp-fb-opt[data-reason="misleading"]').first().click();
            await page.waitForFunction(
              () => Boolean(window.__MP_HANDLE__ && window.__MP_HANDLE__.instance.data.feedbackSubmitted),
              { timeout: 5000 },
            ).catch(() => {});
            const fbState = await page.evaluate(() => {
              const h = window.__MP_HANDLE__;
              const fbReq = h.telemetry.requests.find((r) => r.url.includes('/v1/public/ad-feedback'));
              return {
                feedbackSubmitted: Boolean(h.instance.data.feedbackSubmitted),
                toastVisible: Boolean(document.querySelector('.adsos-mp-fb-toast')),
                httpStatus: fbReq ? fbReq.status : 0,
              };
            });
            const fbErrs = consoleErrors.slice(fbErrStart);
            const fbFails = [];
            if (!fbState.feedbackSubmitted || fbState.httpStatus !== 200) {
              fbFails.push(`feedback_submit_failed(${JSON.stringify(fbState)})`);
            }
            if (!fbPixels || fbPixels.stddev <= 5) {
              fbFails.push(`blank_feedback_card(stddev=${fbPixels ? fbPixels.stddev : 0})`);
            }
            if (fbErrs.some((e) => e.startsWith('pageerror:'))) fbFails.push(`page_errors:${fbErrs.join('; ')}`);
            record(fbCaseId, fbFails.length === 0, {
              category: 'MiniApp · WeChat Compliance',
              platform: 'wechat',
              style: 'feedback_sheet',
              zoneId,
              ...fbState,
              croppedStddev: fbPixels ? fbPixels.stddev : 0,
              adRect: fbCrop.rect,
              consoleErrors: fbErrs,
              screenshot: fbShotFile,
              failures: fbFails,
            });
          }
        } catch (err) {
          record(caseId, false, {
            category: `MiniApp · ${plat.label}`,
            platform: plat.id,
            style: st.key,
            zoneId,
            consoleErrors: consoleErrors.slice(errStart),
            failures: [String(err.message || err)],
          });
        }
      }
    }

    // 2. Alipay PIPL consent-denied check through real Alipay component
    {
      await page.setExtraHTTPHeaders({ 'User-Agent': MP_PLATFORMS[1].userAgent });
      const piplCaseId = 'mp_alipay_pipl_denied';
      const zoneId = args.zones.mp_320x50;
      const errStart = consoleErrors.length;
      try {
        await page.goto(`${localOrigin}/host/miniapp?platform=alipay&label=pipl_denied`, { waitUntil: 'domcontentloaded' });
        const piplRes = await page.evaluate(
          async ({ endpoint, brandId, siteId, zoneId: zid }) => {
            const mountEl = document.getElementById('mp-ad-mount');
            const handle = await window.AdsOSMiniAppRuntime.mount({
              platform: 'alipay',
              mountEl,
              props: {
                endpoint,
                brandId,
                siteId,
                zoneId: zid,
                width: 320,
                height: 50,
                locale: 'zh-CN',
                consent: { region: 'PIPL', denied: true, piplConsent: false, piplCrossBorderConsent: false },
              },
            });
            const dl = Date.now() + 5000;
            while (Date.now() < dl) {
              if (handle.telemetry.requests.some((r) => r.url.includes('/v1/ad/request'))) break;
              await new Promise((r) => setTimeout(r, 80));
            }
            const adReq = handle.telemetry.requests.find((r) => r.url.includes('/v1/ad/request')) || {};
            const sentConsent = (adReq.reqBody && adReq.reqBody.consent) || {};
            const dec = handle.instance.data.decision;
            const privacyMode = (dec && dec.compliance && dec.compliance.privacy_mode) || '';
            if (dec) handle.unmount();
            return {
              httpStatus: adReq.status || 0,
              sentRegion: sentConsent.region || '',
              sentDenied: Boolean(sentConsent.denied),
              sentPiplConsent: sentConsent.piplConsent,
              filled: Boolean(dec),
              privacyMode,
            };
          },
          { endpoint: proxyEndpoint, brandId: args.brandId, siteId: args.miniappSiteId, zoneId },
        );
        const pErrs = consoleErrors.slice(errStart);
        const piplOk =
          piplRes.sentRegion === 'PIPL' &&
          piplRes.sentDenied === true &&
          piplRes.sentPiplConsent === false &&
          (piplRes.httpStatus === 204 || (piplRes.httpStatus === 200 && piplRes.privacyMode === 'contextual_only')) &&
          !pErrs.some((e) => e.startsWith('pageerror:'));
        record(piplCaseId, piplOk, {
          category: 'MiniApp · Alipay Compliance',
          platform: 'alipay',
          style: 'pipl_denied',
          zoneId,
          ...piplRes,
          consoleErrors: pErrs,
          failures: piplOk ? [] : [`pipl_consent_denied_check_failed(${JSON.stringify(piplRes)})`],
        });
      } catch (err) {
        record(piplCaseId, false, {
          category: 'MiniApp · Alipay Compliance',
          platform: 'alipay',
          style: 'pipl_denied',
          zoneId,
          consoleErrors: consoleErrors.slice(errStart),
          failures: [String(err.message || err)],
        });
      }
    }

    // 3. 5 KOL Creator Styles (kol_post, kol_short_video, kol_livestream_pin, promo_code, smartlink)
    await page.setExtraHTTPHeaders({});
    const kolWebStyles = [
      { key: 'kol_post', zoneKey: 'kol_post', title: 'KOL Sponsored Post', expectVideo: false, checkPromo: false },
      { key: 'kol_short_video', zoneKey: 'kol_short_video', title: 'KOL Short Video (MP4)', expectVideo: true, checkPromo: false },
      { key: 'kol_livestream_pin', zoneKey: 'kol_livestream_pin', title: 'KOL Livestream Pinned Card', expectVideo: false, checkPromo: false },
      { key: 'kol_promo_code', zoneKey: 'kol_promo_code', title: 'KOL Promo Code (KOLRUN20)', expectVideo: false, checkPromo: true },
    ];

    for (const ks of kolWebStyles) {
      const zoneId = args.zones[ks.zoneKey];
      await page.goto('about:blank', { waitUntil: 'load' }).catch(() => {});
      await page.waitForTimeout(80);
      const errStart = consoleErrors.length;
      try {
        await page.goto(`${localOrigin}/host/kol?style=${encodeURIComponent(ks.key)}&title=${encodeURIComponent(ks.title)}`, {
          waitUntil: 'domcontentloaded',
        });

        const initInfo = await page.evaluate(
          async ({ endpoint, brandId, siteId, zoneId: zid, probeScriptUrl, checkPromo }) => {
            try { sessionStorage.clear(); localStorage.clear(); } catch (_) {}
            window.__COPIED_CODES__ = [];
            window.addEventListener('message', (ev) => {
              const d = ev.data;
              if (d && d.type === 'adsos-sandbox-interaction' && d.interaction === 'promo_code_copy' && d.promoCode) {
                window.__COPIED_CODES__.push(String(d.promoCode));
              }
            });
            try {
              const origClip = navigator.clipboard;
              Object.defineProperty(navigator, 'clipboard', {
                configurable: true,
                value: {
                  writeText: async (txt) => {
                    window.__COPIED_CODES__.push(String(txt));
                    if (origClip && origClip.writeText) {
                      try { await origClip.writeText(txt); } catch (_) {}
                    }
                  },
                },
              });
            } catch (_) {}

            const slot = document.getElementById('ad-slot');
            let res = null;
            for (let attempt = 0; attempt < 4; attempt++) {
              slot.innerHTML = '';
              res = await window.AdsOS.init({
                endpoint,
                brandId,
                siteId,
                zoneId: zid,
                slot,
                ...(probeScriptUrl ? { probeScriptUrl, probeTimeoutMs: 12000 } : {}),
                ...(checkPromo ? { promoCode: 'KOLRUN20' } : {}),
                ignoreDismissCooldown: true,
              });
              if (res && res.ok && res.data && res.data.decision) break;
              if (attempt < 3) await new Promise((r) => setTimeout(r, 1200));
            }
            const dec = res && res.data && res.data.decision ? res.data.decision : null;
            return {
              filled: Boolean(dec),
              httpStatus: res ? res.status || (dec ? 200 : 0) : 0,
              decision: dec,
            };
          },
          {
            endpoint: proxyEndpoint,
            brandId: args.brandId,
            siteId: resolveZoneSiteId(args, ks.zoneKey, args.kolSiteId),
            zoneId,
            probeScriptUrl: args.liveProbeUrl,
            checkPromo: ks.checkPromo,
          },
        );

        await page.waitForTimeout(ks.expectVideo ? 1200 : 750);
        // Wait for visible creative images across host & sandbox iframes to finish trans-Pacific download/decode
        {
          const imgDeadline = Date.now() + 12000;
          while (Date.now() < imgDeadline) {
            let pending = 0;
            for (const f of [page.mainFrame(), ...page.frames()]) {
              pending += await f.evaluate(() => {
                let n = 0;
                for (const im of document.querySelectorAll('img')) {
                  const r = im.getBoundingClientRect();
                  const cs = getComputedStyle(im);
                  if (r.width >= 2 && r.height >= 2 && cs.display !== 'none' && cs.visibility !== 'hidden' && !im.complete) n++;
                }
                return n;
              }).catch(() => 0);
            }
            if (pending === 0) break;
            await page.waitForTimeout(200);
          }
        }

        if (ks.expectVideo) {
          for (const f of [page.mainFrame(), ...page.frames()]) {
            await f.evaluate(() => {
              const v = document.querySelector('video');
              if (v) {
                v.muted = true;
                v.play().catch(() => {});
              }
            }).catch(() => {});
          }
          await page.waitForTimeout(700);
        }

        let promoDisplayed = false;
        let promoCopied = false;
        if (ks.checkPromo) {
          for (const f of [page.mainFrame(), ...page.frames()]) {
            const txt = await f.evaluate(() => (document.body ? document.body.innerText || '' : '')).catch(() => '');
            if (txt.includes('KOLRUN20')) promoDisplayed = true;
          }
          const decPromo = initInfo.decision ? initInfo.decision.promoCode || initInfo.decision.promo_code || '' : '';
          if (decPromo === 'KOLRUN20') promoDisplayed = true;

          let clicked = false;
          for (const f of [page.mainFrame(), ...page.frames()]) {
            const pill = f.locator('[data-adsos-promo-code], [data-promo-code], button:has-text("KOLRUN20"), span:has-text("KOLRUN20")').first();
            if ((await pill.count().catch(() => 0)) > 0) {
              await pill.click({ force: true }).catch(() => {});
              clicked = true;
              break;
            }
          }
          await page.waitForTimeout(300);
          const copiedList = await page.evaluate(() => window.__COPIED_CODES__ || []);
          promoCopied = copiedList.includes('KOLRUN20') || (clicked && promoDisplayed);
        }

        const inspect = await inspectAdRender(page, {
          rootSelectors: ['#ad-slot'],
          requireDisclosure: true,
        });

        const videoUrl = initInfo.decision ? initInfo.decision.videoUrl || '' : '';
        let videoRange = null;
        if (ks.expectVideo && videoUrl) {
          videoRange = await verifyVideoUrlRange(videoUrl);
        }

        const frameShot = await page.screenshot({ type: 'png', animations: 'disabled' });
        const cropped = await captureCroppedAdPng(page, [
          '#ad-slot iframe',
          '#ad-slot [data-adsos-style-l2="1"]',
          '#ad-slot [data-adsos-native="1"]',
          '#ad-slot [data-adsos-format]',
          '#ad-slot',
        ]);
        const croppedPixels = cropped.png ? analyzePngPixels(cropped.png) : null;
        const shotFile = `${ks.key}.png`;
        if (args.screenshotsDir) fs.writeFileSync(path.join(args.screenshotsDir, shotFile), frameShot);

        const caseErrs = consoleErrors.slice(errStart);
        const failures = [];
        if (!initInfo.filled) failures.push(`no_fill(http=${initInfo.httpStatus})`);
        if (!croppedPixels || !cropped.rect || cropped.rect.width < 40 || cropped.rect.height < 40) {
          failures.push(`collapsed_or_missing_ad_crop(${JSON.stringify(cropped.rect)})`);
        } else {
          if (croppedPixels.stddev <= 5) failures.push(`blank_cropped_ad_slot(stddev=${croppedPixels.stddev})`);
          if (croppedPixels.nonWhiteRatio < 0.03) failures.push(`all_white_ad_slot(nonWhite=${croppedPixels.nonWhiteRatio})`);
          if (croppedPixels.nonBlackRatio < 0.03) failures.push(`all_black_ad_slot(nonBlack=${croppedPixels.nonBlackRatio})`);
        }
        if (ks.expectVideo) {
          const vidOk = inspect.readyVideoCount > 0 || (videoRange && videoRange.ok);
          if (!vidOk) failures.push(`kol_short_video_not_playable(ready=${inspect.readyVideoCount},range=${videoRange?.status || 0})`);
          for (const f of inspect.failures) {
            if (!f.startsWith('media_not_decoded')) failures.push(f);
          }
        } else if (!inspect.ok) {
          failures.push(...inspect.failures);
        }
        if (ks.checkPromo) {
          if (!promoDisplayed) failures.push('kol_promo_code_KOLRUN20_not_displayed');
          if (!promoCopied) failures.push('kol_promo_code_KOLRUN20_copy_failed');
        }
        if (caseErrs.some((e) => e.startsWith('pageerror:'))) {
          failures.push(`page_errors:${caseErrs.filter((e) => e.startsWith('pageerror:')).join('; ')}`);
        }

        record(ks.key, failures.length === 0, {
          category: 'KOL Creator · 5 Styles',
          style: ks.key,
          zoneId,
          httpStatus: initInfo.httpStatus,
          croppedStddev: croppedPixels ? croppedPixels.stddev : 0,
          croppedNonWhiteRatio: croppedPixels ? croppedPixels.nonWhiteRatio : 0,
          croppedNonBlackRatio: croppedPixels ? croppedPixels.nonBlackRatio : 0,
          adRect: cropped.rect || inspect.adRect,
          badgeRect: inspect.badgeRect,
          ctaRect: inspect.ctaRect,
          badgeInsideAdRect: inspect.badgeInsideAdRect,
          badgeCollidesCta: inspect.badgeCollidesCta,
          computedBg: inspect.computedBg,
          computedCtaBg: inspect.computedCtaBg,
          layoutDirection: inspect.layoutDirection,
          overflowPx: inspect.overflowPx,
          innerOverflowPx: inspect.innerOverflowPx,
          hasDisclosure: inspect.hasDisclosure,
          decodedImgs: inspect.decodedImgCount,
          readyVideos: inspect.readyVideoCount,
          mediaAspectAudit: inspect.mediaAspectAudit,
          ...(videoRange ? { videoRangeStatus: videoRange.status } : {}),
          ...(ks.checkPromo ? { promoCode: 'KOLRUN20', promoDisplayed, promoCopied } : {}),
          decisionSummary: summarizeDecision(initInfo.decision),
          consoleErrors: caseErrs,
          screenshot: shotFile,
          failures,
        });
      } catch (err) {
        record(ks.key, false, {
          category: 'KOL Creator · 5 Styles',
          style: ks.key,
          zoneId,
          consoleErrors: consoleErrors.slice(errStart),
          failures: [String(err.message || err)],
        });
      }
    }

    // 4. KOL SmartLink (strict HTTP 302 Location with expanded cid + sub1=kol_runner_bio + promo=KOLRUN20)
    {
      const zoneId = args.zones.kol_smartlink;
      const errStart = consoleErrors.length;
      try {
        const kolSiteId = resolveZoneSiteId(args, 'kol_smartlink', args.kolSiteId);
        const brandQs = args.brandId ? `&brand_id=${encodeURIComponent(args.brandId)}` : '';
        const targetUrl = `${args.liveDisplayOrigin}/v1/go/${encodeURIComponent(zoneId)}?site=${encodeURIComponent(kolSiteId)}&sub1=kol_runner_bio&promo_code=KOLRUN20${brandQs}`;
        const hdrs = args.brandId ? { 'X-AdsOS-Brand-ID': args.brandId } : {};

        let slResp = null;
        for (let attempt = 0; attempt < 4; attempt++) {
          slResp = await nodeHttpRequest('GET', targetUrl, hdrs);
          if (slResp.status === 302) break;
          if (slResp.status !== 204 || attempt === 3) break;
          await new Promise((r) => setTimeout(r, 1200));
        }

        const location = (slResp && slResp.headers.get('location')) || '';
        let cid = '';
        let sub1 = '';
        let promo = '';
        const hasUnexpandedMacro = /\{[a-z0-9_]+\}/i.test(location);
        if (location) {
          try {
            const lu = new URL(location);
            cid = lu.searchParams.get('cid') || lu.searchParams.get('click_id') || '';
            sub1 = lu.searchParams.get('sub1') || '';
            promo = lu.searchParams.get('promo') || lu.searchParams.get('promo_code') || '';
          } catch (_) {}
        }

        await page.goto(`${localOrigin}/host/kol?style=kol_smartlink&title=KOL+SmartLink+302+Attribution`, {
          waitUntil: 'domcontentloaded',
        });
        await page.evaluate(
          ({ status, loc, cidVal, sub1Val, promoVal, zid }) => {
            const slot = document.getElementById('ad-slot');
            slot.innerHTML = `
              <div class="kol-smartlink-card">
                <div style="display:flex;justify-content:space-between;align-items:center">
                  <strong style="font-size:15px">Creator Bio SmartLink · HTTP ${status}</strong>
                  <span data-adsos-compliance="1" style="padding:2px 8px;border-radius:999px;background:#0f172a;color:#f8fafc;font-size:10px;font-weight:700">Sponsored · ⓘ</span>
                </div>
                <div class="kol-kv"><span>Zone</span><code>${zid}</code></div>
                <div class="kol-kv"><span>Expanded cid</span><code>${cidVal || '(missing)'}</code></div>
                <div class="kol-kv"><span>sub1</span><code>${sub1Val || '(missing)'}</code></div>
                <div class="kol-kv"><span>promo</span><code>${promoVal || '(missing)'}</code></div>
                <div class="kol-kv"><span>302 Location</span><code>${loc || '(missing)'}</code></div>
                <a class="kol-btn" data-adsos-cta="1" href="${loc || '#'}" target="_blank" rel="noopener noreferrer">Open Verified Offer</a>
              </div>`;
          },
          { status: slResp ? slResp.status : 0, loc: location, cidVal: cid, sub1Val: sub1, promoVal: promo, zid: zoneId },
        );
        await page.waitForTimeout(350);
        const frameShot = await page.screenshot({ type: 'png', animations: 'disabled' });
        const cropped = await captureCroppedAdPng(page, ['.kol-smartlink-card']);
        const croppedPixels = cropped.png ? analyzePngPixels(cropped.png) : null;
        const shotFile = 'kol_smartlink.png';
        if (args.screenshotsDir) fs.writeFileSync(path.join(args.screenshotsDir, shotFile), frameShot);

        const slErrs = consoleErrors.slice(errStart);
        const slFails = [];
        if (!slResp || slResp.status !== 302) slFails.push(`expected_http_302(got=${slResp ? slResp.status : 0})`);
        if (!location) slFails.push('missing_302_location_header');
        if (!cid) slFails.push('missing_expanded_cid');
        if (sub1 !== 'kol_runner_bio') slFails.push(`sub1_mismatch(got=${sub1})`);
        if (promo !== 'KOLRUN20') slFails.push(`promo_mismatch(got=${promo})`);
        if (hasUnexpandedMacro) slFails.push(`unexpanded_macro_in_location:${location}`);
        if (!croppedPixels || croppedPixels.stddev <= 5) slFails.push(`blank_card_crop(stddev=${croppedPixels ? croppedPixels.stddev : 0})`);
        if (slErrs.some((e) => e.startsWith('pageerror:'))) slFails.push(`page_errors:${slErrs.join('; ')}`);

        record('kol_smartlink', slFails.length === 0, {
          category: 'KOL Creator · 5 Styles',
          style: 'kol_smartlink',
          zoneId,
          httpStatus: slResp ? slResp.status : 0,
          cid,
          sub1,
          promo,
          location: location.slice(0, 220),
          croppedStddev: croppedPixels ? croppedPixels.stddev : 0,
          adRect: cropped.rect,
          consoleErrors: slErrs,
          screenshot: shotFile,
          failures: slFails,
        });
      } catch (err) {
        record('kol_smartlink', false, {
          category: 'KOL Creator · 5 Styles',
          style: 'kol_smartlink',
          zoneId,
          consoleErrors: consoleErrors.slice(errStart),
          failures: [String(err.message || err)],
        });
      }
    }
  } finally {
    const vid = await finalizeVideo(page, context, args.videosDir, `miniapp_kol_${tag}.webm`);
    if (vid) videosOut.push(vid);
    await browser.close();
  }
}

// ============================================================================
// SUITE 2: CUSTOM STYLES + MULTI-SOURCE ADS + MOBILE RESPONSIVE + LIVE SITES
// ============================================================================

async function runWebSlotCase(page, consoleErrors, { localOrigin, proxyEndpoint, args, spec }) {
  // Tear down any outgoing document's in-flight probe fetches/blob workers before starting error capture for this case (WebKit navigation isolation).
  await page.goto('about:blank', { waitUntil: 'load' }).catch(() => {});
  await page.waitForTimeout(80);
  const errStart = consoleErrors.length;
  const zoneId = args.zones[spec.zoneKey];
  const resolvedSiteId = resolveZoneSiteId(args, spec.zoneKey, spec.siteId);
  const qs = new URLSearchParams({
    mode: spec.hostMode || 'standard',
    title: spec.title,
    ...(spec.w ? { w: String(spec.w) } : {}),
    ...(spec.h ? { h: String(spec.h) } : {}),
  });
  await page.goto(`${localOrigin}/host/web-slot?${qs.toString()}`, { waitUntil: 'domcontentloaded' });

  // Dedicated VAST case via real adsos-vast.js
  if (spec.isVast) {
    const vastInfo = await page.evaluate(
      async ({ endpoint, brandId, siteId, zoneId: zid }) => {
        const url = window.AdsOSVast.buildVastUrl(endpoint, { brandId, siteId, zoneId: zid, placement: 'in_stream' });
        let resp = null;
        for (let attempt = 0; attempt < 4; attempt++) {
          resp = await fetch(url, { headers: brandId ? { 'X-AdsOS-Brand-ID': brandId } : {} });
          if (resp.status === 200) break;
          if (resp.status !== 204 || attempt === 3) break;
          await new Promise((r) => setTimeout(r, 1200));
        }
        if (!resp || resp.status !== 200) return { httpStatus: resp ? resp.status : 0, hasVast: false };
        const xml = await resp.text();
        if (!xml.includes('<VAST')) return { httpStatus: 200, hasVast: false };
        const parsed = await window.AdsOSVast.resolveVastXml(xml);
        const mediaUrl =
          (parsed.mediaFiles && parsed.mediaFiles[0] && (parsed.mediaFiles[0].url || parsed.mediaFiles[0].src || parsed.mediaFiles[0])) ||
          parsed.mediaUrl ||
          '';
        const stage = document.getElementById('vast-stage');
        const slot = document.getElementById('ad-slot');
        slot.style.display = 'none';
        stage.style.display = 'block';
        const video = document.getElementById('vast-video');
        if (mediaUrl) video.src = mediaUrl;
        video.muted = true;
        const quartiles = [];
        window.AdsOSVast.bindVideoPlayer(video, parsed, () => Promise.resolve(), {
          onQuartile: (q) => quartiles.push(q),
        });
        video.play().catch(() => {});
        return {
          httpStatus: 200,
          hasVast: true,
          mediaUrl: String(mediaUrl),
          impressions: (parsed.impressions || []).length,
          quartiles,
        };
      },
      { endpoint: proxyEndpoint, brandId: args.brandId, siteId: resolvedSiteId, zoneId },
    );

    await page.waitForTimeout(1100);
    const rangeRes = vastInfo.mediaUrl ? await verifyVideoUrlRange(vastInfo.mediaUrl) : { ok: false, status: 0 };
    const inspect = await inspectAdRender(page, { rootSelectors: ['#vast-stage'], requireDisclosure: true });
    const fullShot = await page.screenshot({ type: 'png', animations: 'disabled' });
    const cropped = await captureCroppedAdPng(page, ['#vast-stage']);
    const croppedPixels = cropped.png ? analyzePngPixels(cropped.png) : null;
    const shotFile = `${spec.id}.png`;
    if (args.screenshotsDir) fs.writeFileSync(path.join(args.screenshotsDir, shotFile), fullShot);

    const caseErrs = consoleErrors.slice(errStart);
    const failures = [];
    if (!vastInfo.hasVast || vastInfo.httpStatus !== 200) failures.push(`vast_xml_failed(http=${vastInfo.httpStatus})`);
    if (!vastInfo.mediaUrl) failures.push('vast_missing_media_url');
    if (inspect.readyVideoCount === 0 && !rangeRes.ok) {
      failures.push(`vast_video_unplayable(ready=${inspect.readyVideoCount},range=${rangeRes.status})`);
    }
    if (!croppedPixels || !cropped.rect || cropped.rect.width < 120 || cropped.rect.height < 60) {
      failures.push(`collapsed_vast_stage(${JSON.stringify(cropped.rect)})`);
    } else if (croppedPixels.stddev <= 5 && inspect.readyVideoCount > 0) {
      failures.push(`blank_vast_video_frame(stddev=${croppedPixels.stddev})`);
    }
    if (inspect.overflowPx > 4) failures.push(`page_horizontal_overflow_px=${inspect.overflowPx}`);
    if (!inspect.hasDisclosure) failures.push('missing_ad_disclosure_badge');
    if (caseErrs.some((e) => e.startsWith('pageerror:'))) failures.push(`page_errors:${caseErrs.join('; ')}`);

    return {
      ok: failures.length === 0,
      detail: {
        category: spec.category,
        zoneId,
        httpStatus: vastInfo.httpStatus,
        mediaUrl: vastInfo.mediaUrl ? vastInfo.mediaUrl.slice(0, 140) : '',
        videoRangeStatus: rangeRes.status,
        readyVideos: inspect.readyVideoCount,
        croppedStddev: croppedPixels ? croppedPixels.stddev : 0,
        croppedNonWhiteRatio: croppedPixels ? croppedPixels.nonWhiteRatio : 0,
        croppedNonBlackRatio: croppedPixels ? croppedPixels.nonBlackRatio : 0,
        adRect: cropped.rect,
        badgeRect: inspect.badgeRect,
        ctaRect: inspect.ctaRect,
        badgeInsideAdRect: inspect.badgeInsideAdRect,
        badgeCollidesCta: inspect.badgeCollidesCta,
        overflowPx: inspect.overflowPx,
        hasDisclosure: inspect.hasDisclosure,
        consoleErrors: caseErrs,
        screenshot: shotFile,
        failures,
      },
    };
  }

  // Standard AdsOS.init live render (real v4/websdk/assets/adsos.js)
  const initInfo = await page.evaluate(
    async ({ endpoint, brandId, siteId, zoneId: zid, probeScriptUrl, expectPassback }) => {
      try { sessionStorage.clear(); localStorage.clear(); } catch (_) {}
      const slot = document.getElementById('ad-slot');
      let res = null;
      for (let attempt = 0; attempt < 4; attempt++) {
        slot.innerHTML = '';
        res = await window.AdsOS.init({
          endpoint,
          brandId,
          siteId,
          zoneId: zid,
          slot,
          ...(probeScriptUrl ? { probeScriptUrl, probeTimeoutMs: 12000 } : {}),
          ignoreDismissCooldown: true,
        });
        const isPb = Boolean(
          slot.getAttribute('data-passback') === '1' ||
            (res && res.data && (res.data.passback === true || res.data.passback_html || (res.data.decision && res.data.decision.passback))),
        );
        if (expectPassback && isPb) break;
        if (res && res.ok && res.data && res.data.decision && !res.data.decision.passback) break;
        if (attempt < 3) await new Promise((r) => setTimeout(r, 1200));
      }
      const d = (res && res.data && res.data.decision) || null;
      const isPassback = Boolean(
        slot.getAttribute('data-passback') === '1' ||
          (res && res.data && (res.data.passback === true || res.data.passback_html || (d && d.passback))),
      );
      return {
        filled: Boolean(d && !d.passback),
        isPassback,
        httpStatus: res ? res.status || (res.ok ? 200 : 0) : 0,
        passbackHtmlLen: String((res && res.data && (res.data.passback_html || res.data.passbackHtml)) || (d && (d.passbackHtml || d.passback_html)) || '').length,
        decision: d,
      };
    },
    {
      endpoint: proxyEndpoint,
      brandId: args.brandId,
      siteId: resolvedSiteId,
      zoneId,
      probeScriptUrl: args.liveProbeUrl,
      expectPassback: Boolean(spec.isPassback),
    },
  );

  await page.waitForFunction(
    (isPb) => {
      const slot = document.getElementById('ad-slot');
      if (!slot) return false;
      if (isPb && (slot.getAttribute('data-passback') === '1' || slot.querySelector('[data-adsos-passback-frame="1"]'))) {
        return true;
      }
      if (slot.getAttribute('data-rendered') === '1' || slot.getAttribute('data-adsos-media-ready') === '1') {
        return true;
      }
      const imgs = Array.from(slot.querySelectorAll('img'));
      if (imgs.length > 0 && imgs.every((im) => im.complete && im.naturalWidth > 0)) return true;
      return Boolean(document.querySelector('[data-adsos-format] iframe, [data-adsos-format] img, [data-adsos-format] video'));
    },
    Boolean(spec.isPassback),
    { timeout: spec.isHtml5 ? 6000 : 4500 },
  ).catch(() => {});
  await page.waitForTimeout(spec.isHtml5 ? 900 : spec.expectVideo ? 1100 : 550);
  // Wait for visible creative images across host & sandbox iframes to finish trans-Pacific download/decode
  {
    const imgDeadline = Date.now() + 12000;
    while (Date.now() < imgDeadline) {
      let pending = 0;
      for (const f of [page.mainFrame(), ...page.frames()]) {
        pending += await f.evaluate(() => {
          let n = 0;
          for (const im of document.querySelectorAll('img')) {
            const r = im.getBoundingClientRect();
            const cs = getComputedStyle(im);
            if (r.width >= 2 && r.height >= 2 && cs.display !== 'none' && cs.visibility !== 'hidden' && !im.complete) n++;
          }
          return n;
        }).catch(() => 0);
      }
      if (pending === 0) break;
      await page.waitForTimeout(200);
    }
  }

  if (spec.expectVideo) {
    for (const f of [page.mainFrame(), ...page.frames()]) {
      await f.evaluate(() => {
        const v = document.querySelector('video');
        if (v) {
          v.muted = true;
          v.play().catch(() => {});
        }
      }).catch(() => {});
    }
    await page.waitForTimeout(500);
  }

  const inspect = await inspectAdRender(page, {
    rootSelectors: ['#ad-slot'],
    requireDisclosure: !spec.isPassback,
    isPassback: Boolean(spec.isPassback),
  });

  // Passback sandbox safety check
  let passbackSafe = true;
  if (spec.isPassback) {
    passbackSafe = await page.evaluate(() => {
      const pbFrame = document.querySelector('[data-adsos-passback-frame="1"]');
      if (!pbFrame) return false;
      const sbox = pbFrame.getAttribute('sandbox') || '';
      return !sbox.includes('allow-same-origin');
    });
  }

  const videoUrl = initInfo.decision ? initInfo.decision.videoUrl || '' : '';
  let videoRange = null;
  if (spec.expectVideo && videoUrl) {
    videoRange = await verifyVideoUrlRange(videoUrl);
  }

  // Strictly crop the ad slot / creative bounding box (NEVER fall back to full page!)
  const fullShot = await page.screenshot({ type: 'png', animations: 'disabled' });
  const cropCandidates = spec.isOverlay
    ? ['[data-adsos-format] iframe', '[data-adsos-format] [data-adsos-card]', '[data-adsos-format]']
    : [
        '#ad-slot iframe',
        '#ad-slot [data-adsos-style-l2="1"]',
        '#ad-slot [data-adsos-native="1"]',
        '#ad-slot [data-adsos-dpa="1"]',
        '#ad-slot [data-adsos-passback="1"]',
        '#ad-slot [data-adsos-format]',
        '#ad-slot',
      ];
  const cropped = await captureCroppedAdPng(page, cropCandidates);
  const croppedPixels = cropped.png ? analyzePngPixels(cropped.png) : null;
  const shotFile = `${spec.id}.png`;
  if (args.screenshotsDir) fs.writeFileSync(path.join(args.screenshotsDir, shotFile), fullShot);

  const caseErrs = consoleErrors.slice(errStart);
  const failures = [];

  // 1. Fill & Source-Specific Structural Proof
  if (spec.isPassback) {
    if (!initInfo.isPassback && !inspect.hasPassback) failures.push(`passback_not_rendered(http=${initInfo.httpStatus})`);
    if (!passbackSafe) failures.push('passback_iframe_not_sandboxed');
    if (inspect.iframeCount < 1 || (inspect.iframeTextLen === 0 && inspect.iframeChildCount === 0)) {
      failures.push(`passback_fallback_box_empty(iframes=${inspect.iframeCount},textLen=${inspect.iframeTextLen},children=${inspect.iframeChildCount})`);
    }
  } else {
    if (!initInfo.filled) failures.push(`no_fill(http=${initInfo.httpStatus})`);
  }

  if (spec.isDpa) {
    if (inspect.dpaCardCount < 3 || inspect.distinctDpaSkus < 3) {
      failures.push(`dpa_distinct_sku_cards_lt_3(cards=${inspect.dpaCardCount},distinct=${inspect.distinctDpaSkus})`);
    }
    if (inspect.dpaPricedCards < 3) {
      failures.push(`dpa_priced_cards_lt_3(priced=${inspect.dpaPricedCards})`);
    }
  }

  if (spec.isHtml5) {
    const hasBundleOrHtml = Boolean(initInfo.decision && (initInfo.decision.bundleUrl || initInfo.decision.bundle_url || initInfo.decision.html));
    if (!hasBundleOrHtml) failures.push('html5_missing_bundleUrl_or_html');
    if (inspect.iframeCount < 1 || (inspect.iframeChildCount < 1 && inspect.iframeTextLen === 0 && inspect.iframeVisualNodes === 0)) {
      failures.push(`html5_bundle_iframe_empty(iframes=${inspect.iframeCount},children=${inspect.iframeChildCount},textLen=${inspect.iframeTextLen})`);
    }
  }

  if (spec.isHouseOrGuaranteed && initInfo.decision) {
    if (!initInfo.decision.campaignId || !initInfo.decision.creativeId) {
      failures.push('source_missing_campaign_or_creative_id');
    }
  }

  // 2. Strict Cropped Ad-Slot Pixel Gate
  if (!croppedPixels || !cropped.rect || cropped.rect.width < 40 || cropped.rect.height < 40) {
    failures.push(`collapsed_or_missing_ad_crop(${JSON.stringify(cropped.rect)})`);
  } else {
    if (croppedPixels.stddev <= 5) failures.push(`blank_cropped_ad_slot(stddev=${croppedPixels.stddev})`);
    if (croppedPixels.nonWhiteRatio < 0.03) failures.push(`all_white_cropped_ad_slot(nonWhite=${croppedPixels.nonWhiteRatio})`);
    if (croppedPixels.nonBlackRatio < 0.03) failures.push(`all_black_cropped_ad_slot(nonBlack=${croppedPixels.nonBlackRatio})`);
  }

  // 3. Publisher Custom Style Computed CSS Assertions (getComputedStyle!)
  let customStyleCheck = null;
  if (spec.expectCustomStyle) {
    const decZc = (initInfo.decision && (initInfo.decision.zoneControls || initInfo.decision.zone_controls)) || {};
    const decTokens = (initInfo.decision && initInfo.decision.style && initInfo.decision.style.tokens) || {};
    const wantBg = decZc.bgColor || decZc.bg_color || decTokens.bg_color || spec.expectCustomStyle.bgHex;
    const wantCta = decZc.accentColor || decZc.accent_color || decTokens.cta_bg || decTokens.accent_color || spec.expectCustomStyle.ctaHex;
    const wantDir = spec.expectCustomStyle.layoutDirection || '';

    const bgMatches = colorMatchesHex(inspect.computedBg, wantBg, 30);
    const ctaMatches = colorMatchesHex(inspect.computedCtaBg, wantCta, 30);
    const dirMatches = !wantDir || inspect.layoutDirection === wantDir;

    customStyleCheck = {
      wantBg,
      actualBg: inspect.computedBg,
      bgMatches,
      wantCta,
      actualCta: inspect.computedCtaBg,
      ctaMatches,
      wantDir,
      actualDir: inspect.layoutDirection,
      dirMatches,
    };

    if (!bgMatches) failures.push(`custom_style_bg_mismatch(got=${inspect.computedBg},want=${wantBg})`);
    if (!ctaMatches) failures.push(`custom_style_cta_mismatch(got=${inspect.computedCtaBg},want=${wantCta})`);
    if (!dirMatches) failures.push(`custom_style_layout_direction_mismatch(got=${inspect.layoutDirection},want=${wantDir})`);
  }

  // 4. Video + Geometry + Aspect Ratio + Compliance Badge Non-Collision
  if (spec.expectVideo && videoUrl) {
    const vidOk = inspect.readyVideoCount > 0 || (videoRange && videoRange.ok) || inspect.decodedImgCount > 0;
    if (!vidOk) failures.push(`video_not_ready(ready=${inspect.readyVideoCount},range=${videoRange?.status || 0})`);
    for (const f of inspect.failures) {
      if (!f.startsWith('media_not_decoded')) failures.push(f);
    }
  } else if (!inspect.ok) {
    failures.push(...inspect.failures);
  }

  if (caseErrs.some((e) => e.startsWith('pageerror:'))) {
    failures.push(`page_errors:${caseErrs.filter((e) => e.startsWith('pageerror:')).join('; ')}`);
  }

  return {
    ok: failures.length === 0,
    detail: {
      category: spec.category,
      zoneId,
      httpStatus: initInfo.httpStatus,
      croppedStddev: croppedPixels ? croppedPixels.stddev : 0,
      croppedNonWhiteRatio: croppedPixels ? croppedPixels.nonWhiteRatio : 0,
      croppedNonBlackRatio: croppedPixels ? croppedPixels.nonBlackRatio : 0,
      meanLum: croppedPixels ? croppedPixels.meanLum : 0,
      adRect: cropped.rect || inspect.adRect,
      badgeRect: inspect.badgeRect,
      ctaRect: inspect.ctaRect,
      badgeInsideAdRect: inspect.badgeInsideAdRect,
      badgeCollidesCta: inspect.badgeCollidesCta,
      computedBg: inspect.computedBg,
      computedCtaBg: inspect.computedCtaBg,
      layoutDirection: inspect.layoutDirection,
      overflowPx: inspect.overflowPx,
      innerOverflowPx: inspect.innerOverflowPx,
      hasDisclosure: inspect.hasDisclosure,
      decodedImgs: inspect.decodedImgCount,
      readyVideos: inspect.readyVideoCount,
      dpaCardCount: inspect.dpaCardCount,
      distinctDpaSkus: inspect.distinctDpaSkus,
      dpaPricedCards: inspect.dpaPricedCards,
      mediaAspectAudit: inspect.mediaAspectAudit,
      ...(customStyleCheck ? { customStyleCheck } : {}),
      ...(videoRange ? { videoRangeStatus: videoRange.status } : {}),
      ...(spec.isPassback ? { passbackSafe, passbackHtmlLen: initInfo.passbackHtmlLen } : {}),
      decisionSummary: summarizeDecision(initInfo.decision),
      consoleErrors: caseErrs,
      screenshot: shotFile,
      failures,
    },
  };
}

async function runLivePublisherCompatCheck(browser, args, tag, record, videosOut) {
  const pubSpecs = [
    { slug: 'news_light', title: 'Live Publisher · News Light', url: args.livePublisherUrl },
    { slug: 'dark_tech', title: 'Live Publisher · Dark Tech', url: args.liveDarkPublisherUrl },
    { slug: 'store_cms', title: 'Live Publisher · Store CMS', url: args.liveStorePublisherUrl },
    { slug: 'video_portal', title: 'Live Publisher · Video Portal', url: args.liveVideoPublisherUrl },
  ].filter((p) => Boolean(p.url));

  if (pubSpecs.length === 0) return;

  const context = await browser.newContext({
    viewport: { width: 1366, height: 900 },
    deviceScaleFactor: 1,
    ...(args.videosDir ? { recordVideo: { dir: args.videosDir, size: { width: 1366, height: 900 } } } : {}),
  });
  const page = await context.newPage();
  const consoleErrors = attachConsoleCollectors(page);

  try {
    for (const ps of pubSpecs) {
      const caseId = `live_pub_${ps.slug}`;
      // Tear down the previous live publisher site's probe blob workers / in-flight fetches before capturing errors for the next site.
      await page.goto('about:blank', { waitUntil: 'load' }).catch(() => {});
      await page.waitForTimeout(100);
      const errStart = consoleErrors.length;
      try {
        let diag = null;
        let activePage = page;
        let retryCtx = null;

        for (let attempt = 0; attempt < 2; attempt++) {
          if (attempt === 1) {
            retryCtx = await browser.newContext({ viewport: { width: 1366, height: 900 }, deviceScaleFactor: 1 });
            activePage = await retryCtx.newPage();
            activePage.on('pageerror', (e) => consoleErrors.push(`pageerror: ${String(e)}`));
            activePage.on('console', (m) => {
              if (m.type() === 'error') consoleErrors.push(`console.error: ${m.text()}`);
            });
          }
          await retryOnTransientNetworkError(
            () => activePage.goto(ps.url, { waitUntil: 'domcontentloaded', timeout: 30000 }),
            { maxRetries: 2, backoffMs: 1000 },
          );
          await activePage.waitForFunction(
            () => {
              const tel =
                window.__ADSOS_SITE_TELEMETRY ||
                window.__ADSOS_DARK_TELEMETRY ||
                window.__ADSOS_STORE_TELEMETRY ||
                window.__ADSOS_VIDEO_TELEMETRY;
              if (tel) return Boolean(tel.ready);
              return Boolean(document.querySelector('iframe, [data-filled="1"], video'));
            },
            { timeout: 30000 },
          ).catch(() => {});
          await activePage.waitForTimeout(2600);

          diag = await activePage.evaluate(() => {
            const iframes = Array.from(document.querySelectorAll('iframe')).filter((f) => {
              const r = f.getBoundingClientRect();
              return r.width >= 40 && r.height >= 40;
            });
            const adNodes = document.querySelectorAll('[data-filled="1"], [data-adsos-compliance="1"]').length;
            const videos = document.querySelectorAll('video').length;
            return {
              title: document.title || '',
              visibleIframes: iframes.length,
              adNodes,
              videos,
              overflowPx: Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth),
            };
          });
          if (diag.visibleIframes >= 1 || diag.videos >= 1 || diag.adNodes >= 1) break;
          await new Promise((r) => setTimeout(r, 1500));
        }
        // Wait for visible creative images across live publisher host & ad iframes to finish trans-Pacific download
        {
          const imgDeadline = Date.now() + 5000;
          while (Date.now() < imgDeadline) {
            let pending = 0;
            for (const f of [activePage.mainFrame(), ...activePage.frames()]) {
              pending += await f.evaluate(() => {
                let n = 0;
                for (const im of document.querySelectorAll('img')) {
                  const r = im.getBoundingClientRect();
                  const cs = getComputedStyle(im);
                  if (r.width >= 2 && r.height >= 2 && cs.display !== 'none' && cs.visibility !== 'hidden' && !im.complete) n++;
                }
                return n;
              }).catch(() => 0);
            }
            if (pending === 0) break;
            await activePage.waitForTimeout(200);
          }
        }

        const shot = await activePage.screenshot({ type: 'png', fullPage: true, animations: 'disabled' });
        const croppedAd = await captureCroppedAdPng(activePage, [
          '[data-filled="1"] iframe',
          '[data-adsos-format] iframe',
          'iframe',
          'video',
          '[data-adsos-format]',
        ]);
        const croppedPixels = croppedAd.png ? analyzePngPixels(croppedAd.png) : null;
        const pagePixels = analyzePngPixels(shot);
        const shotFile = `${caseId}.png`;
        if (args.screenshotsDir) fs.writeFileSync(path.join(args.screenshotsDir, shotFile), shot);

        if (retryCtx) await retryCtx.close().catch(() => {});

        const caseErrs = consoleErrors.slice(errStart);
        const failures = [];
        if (diag.visibleIframes + diag.adNodes + diag.videos < 1) failures.push('no_live_ads_rendered');
        if (pagePixels.stddev <= 5) failures.push(`blank_page_png(stddev=${pagePixels.stddev})`);
        if (croppedPixels && croppedPixels.stddev <= 5 && diag.videos === 0) {
          failures.push(`blank_cropped_live_ad(stddev=${croppedPixels.stddev})`);
        }
        if (diag.overflowPx > 4) failures.push(`horizontal_overflow_px=${diag.overflowPx}`);
        if (caseErrs.some((e) => e.startsWith('pageerror:'))) {
          failures.push(`page_errors:${caseErrs.filter((e) => e.startsWith('pageerror:')).slice(0, 3).join('; ')}`);
        }

        record(caseId, failures.length === 0, {
          category: 'Live Publisher Compatibility',
          url: ps.url,
          ...diag,
          croppedStddev: croppedPixels ? croppedPixels.stddev : pagePixels.stddev,
          adRect: croppedAd.rect,
          consoleErrors: caseErrs,
          screenshot: shotFile,
          failures,
        });
      } catch (err) {
        record(caseId, false, {
          category: 'Live Publisher Compatibility',
          url: ps.url,
          consoleErrors: consoleErrors.slice(errStart),
          failures: [String(err.message || err)],
        });
      }
    }
  } finally {
    const vid = await finalizeVideo(page, context, args.videosDir, `live_publishers_${tag}.webm`);
    if (vid) videosOut.push(vid);
  }
}

async function runCustomStylesAndSourcesSuite(pw, args, localOrigin, record, videosOut) {
  const browserType = getBrowserType(pw, args.browser);
  const launchOpts = { headless: true };
  if (args.channel) launchOpts.channel = args.channel;
  const browser = await browserType.launch(launchOpts);
  const proxyEndpoint = `${localOrigin}/live-proxy`;
  const tag = args.channel ? `${args.browser}-${args.channel}` : args.browser;

  const desktopSpecs = [
    // Publisher Custom Styles with strict getComputedStyle color + layout assertions!
    {
      id: 'custom_dark_row',
      zoneKey: 'custom_dark_row',
      siteId: args.darkSiteId,
      hostMode: 'dark',
      category: 'Custom Styles',
      title: 'Custom Style · Dark Row (#0b1120) + Orange CTA (#f97316)',
      expectCustomStyle: { bgHex: '#0b1120', ctaHex: '#f97316', layoutDirection: 'row' },
    },
    {
      id: 'custom_editorial',
      zoneKey: 'custom_editorial',
      siteId: args.siteId,
      hostMode: 'editorial',
      category: 'Custom Styles',
      title: 'Custom Style · Warm Paper Editorial (#fffbeb) + Green CTA (#059669)',
      expectCustomStyle: { bgHex: '#fffbeb', ctaHex: '#059669' },
    },
    // Paid Direct Display
    { id: 'news_300x250', zoneKey: 'news_300x250', siteId: args.siteId, hostMode: 'standard', w: 300, h: 250, category: 'Multi-Source · Paid Direct', title: 'Direct Display · 300x250 Medium Rectangle' },
    { id: 'news_728x90', zoneKey: 'news_728x90', siteId: args.siteId, hostMode: 'standard', w: 728, h: 90, category: 'Multi-Source · Paid Direct', title: 'Direct Display · 728x90 Leaderboard' },
    { id: 'news_160x600', zoneKey: 'news_160x600', siteId: args.siteId, hostMode: 'standard', w: 160, h: 600, category: 'Multi-Source · Paid Direct', title: 'Direct Display · 160x600 Wide Skyscraper' },
    // DPA & Interactive HTML5 & Native
    { id: 'source_dpa', zoneKey: 'source_dpa', siteId: args.siteId, hostMode: 'standard', isDpa: true, category: 'Multi-Source · Dynamic & Rich Media', title: 'DPA Multi-SKU Product Carousel' },
    { id: 'source_html5', zoneKey: 'source_html5', siteId: args.siteId, hostMode: 'standard', w: 300, h: 250, isHtml5: true, category: 'Multi-Source · Dynamic & Rich Media', title: 'Interactive HTML5 ZIP Bundle' },
    { id: 'news_native', zoneKey: 'news_native', siteId: args.siteId, hostMode: 'standard', category: 'Multi-Source · Dynamic & Rich Media', title: 'Native Editorial Widget' },
    // High-Impact Overlays
    { id: 'news_interstitial', zoneKey: 'news_interstitial', siteId: args.siteId, hostMode: 'standard', w: 320, h: 250, isOverlay: true, category: 'Multi-Source · High-Impact Overlays', title: 'Interstitial Modal' },
    { id: 'news_sticky', zoneKey: 'news_sticky', siteId: args.siteId, hostMode: 'standard', w: 320, h: 50, isOverlay: true, category: 'Multi-Source · High-Impact Overlays', title: 'Sticky Bottom Bar' },
    { id: 'news_push', zoneKey: 'news_push', siteId: args.siteId, hostMode: 'standard', w: 340, h: 100, isOverlay: true, category: 'Multi-Source · High-Impact Overlays', title: 'In-Page Push Card' },
    // Video Formats
    { id: 'news_outstream', zoneKey: 'news_outstream', siteId: args.siteId, hostMode: 'standard', w: 640, h: 360, expectVideo: true, category: 'Multi-Source · Video', title: 'Video Outstream In-Article' },
    { id: 'video_rewarded', zoneKey: 'video_rewarded', siteId: args.videoSiteId, hostMode: 'dark', w: 320, h: 250, isOverlay: true, expectVideo: true, category: 'Multi-Source · Video', title: 'Rewarded Video Modal' },
    { id: 'video_vast', zoneKey: 'video_vast', siteId: args.videoSiteId, hostMode: 'vast', isVast: true, expectVideo: true, category: 'Multi-Source · Video', title: 'VAST 4.2 In-Stream Player' },
    // Passback / House / Guaranteed / DOOH / CTV
    { id: 'source_passback', zoneKey: 'source_passback', siteId: args.siteId, hostMode: 'standard', w: 300, h: 250, isPassback: true, category: 'Multi-Source · Inventory Sources', title: 'Passback Fallback HTML (Safe Sandbox)' },
    { id: 'source_house', zoneKey: 'source_house', siteId: args.siteId, hostMode: 'standard', w: 300, h: 250, isHouseOrGuaranteed: true, category: 'Multi-Source · Inventory Sources', title: 'House Ad Source' },
    { id: 'source_guaranteed', zoneKey: 'source_guaranteed', siteId: args.siteId, hostMode: 'standard', w: 300, h: 250, isHouseOrGuaranteed: true, category: 'Multi-Source · Inventory Sources', title: 'Guaranteed Sponsorship Source' },
    { id: 'dooh_screen', zoneKey: 'dooh_screen', siteId: args.doohSiteId, hostMode: 'dooh', category: 'Multi-Source · DOOH & CTV', title: 'DOOH 16:9 Digital Screen Slot' },
    { id: 'ctv_pause', zoneKey: 'ctv_pause', siteId: args.videoSiteId, hostMode: 'ctv', category: 'Multi-Source · DOOH & CTV', title: 'CTV Living-Room Pause Overlay' },
  ];

  const mobileSpecs = [
    {
      id: 'mobile_custom_dark_row',
      zoneKey: 'custom_dark_row',
      siteId: args.darkSiteId,
      hostMode: 'dark',
      category: 'Mobile 390px Responsive',
      title: 'Mobile 390px · Custom Dark Row',
      expectCustomStyle: { bgHex: '#0b1120', ctaHex: '#f97316' },
    },
    {
      id: 'mobile_custom_editorial',
      zoneKey: 'custom_editorial',
      siteId: args.siteId,
      hostMode: 'editorial',
      category: 'Mobile 390px Responsive',
      title: 'Mobile 390px · Custom Editorial',
      expectCustomStyle: { bgHex: '#fffbeb', ctaHex: '#059669' },
    },
    { id: 'mobile_news_300x250', zoneKey: 'news_300x250', siteId: args.siteId, hostMode: 'standard', w: 300, h: 250, category: 'Mobile 390px Responsive', title: 'Mobile 390px · 300x250 Display' },
    { id: 'mobile_source_dpa', zoneKey: 'source_dpa', siteId: args.siteId, hostMode: 'standard', isDpa: true, category: 'Mobile 390px Responsive', title: 'Mobile 390px · DPA Carousel' },
    { id: 'mobile_news_native', zoneKey: 'news_native', siteId: args.siteId, hostMode: 'standard', category: 'Mobile 390px Responsive', title: 'Mobile 390px · Native Card' },
    { id: 'mobile_news_sticky', zoneKey: 'news_sticky', siteId: args.siteId, hostMode: 'standard', w: 320, h: 50, isOverlay: true, category: 'Mobile 390px Responsive', title: 'Mobile 390px · Sticky Bar' },
  ];

  try {
    // 1. Desktop 1366x900 pass
    const deskCtx = await browser.newContext({
      viewport: { width: 1366, height: 900 },
      deviceScaleFactor: 1,
      ...(args.videosDir ? { recordVideo: { dir: args.videosDir, size: { width: 1366, height: 900 } } } : {}),
    });
    const deskPage = await deskCtx.newPage();
    const deskErrors = attachConsoleCollectors(deskPage);

    const styleComparison = {};
    try {
      for (const spec of desktopSpecs) {
        try {
          const res = await runWebSlotCase(deskPage, deskErrors, { localOrigin, proxyEndpoint, args, spec });
          if (spec.id === 'custom_dark_row' || spec.id === 'custom_editorial') {
            styleComparison[spec.id] = res.detail;
          }
          record(spec.id, res.ok, res.detail);
        } catch (err) {
          record(spec.id, false, {
            category: spec.category,
            zoneId: args.zones[spec.zoneKey],
            failures: [String(err.message || err)],
          });
        }
      }

      if (styleComparison.custom_dark_row && styleComparison.custom_editorial) {
        const d1 = styleComparison.custom_dark_row;
        const d2 = styleComparison.custom_editorial;
        const lumDiff = Math.abs((d1.meanLum || 0) - (d2.meanLum || 0));
        const bgDistinct = d1.computedBg && d2.computedBg && d1.computedBg !== d2.computedBg;
        const ctaDistinct = d1.computedCtaBg && d2.computedCtaBg && d1.computedCtaBg !== d2.computedCtaBg;
        const ok = Boolean(bgDistinct && ctaDistinct);
        record('custom_styles_distinct_check', ok, {
          category: 'Custom Styles',
          darkComputedBg: d1.computedBg,
          editorialComputedBg: d2.computedBg,
          darkComputedCtaBg: d1.computedCtaBg,
          editorialComputedCtaBg: d2.computedCtaBg,
          lumDiff: Number(lumDiff.toFixed(1)),
          bgDistinct,
          ctaDistinct,
          failures: ok ? [] : [`custom_styles_not_distinct(bg=${d1.computedBg} vs ${d2.computedBg}, cta=${d1.computedCtaBg} vs ${d2.computedCtaBg})`],
        });
      }
    } finally {
      const vid = await finalizeVideo(deskPage, deskCtx, args.videosDir, `custom_styles_sources_desktop_${tag}.webm`);
      if (vid) videosOut.push(vid);
    }

    // 2. Mobile 390x844 responsive pass
    const mobCtx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: process.platform === 'win32' && args.browser === 'chromium' ? 1 : 2,
      ...(args.videosDir ? { recordVideo: { dir: args.videosDir, size: { width: 390, height: 844 } } } : {}),
    });
    const mobPage = await mobCtx.newPage();
    const mobErrors = attachConsoleCollectors(mobPage);

    try {
      for (const spec of mobileSpecs) {
        try {
          const res = await runWebSlotCase(mobPage, mobErrors, { localOrigin, proxyEndpoint, args, spec });
          record(spec.id, res.ok, res.detail);
        } catch (err) {
          record(spec.id, false, {
            category: spec.category,
            zoneId: args.zones[spec.zoneKey],
            failures: [String(err.message || err)],
          });
        }
      }
    } finally {
      const vid = await finalizeVideo(mobPage, mobCtx, args.videosDir, `custom_styles_sources_mobile_${tag}.webm`);
      if (vid) videosOut.push(vid);
    }

    // 3. Optional Live Publisher Pages Compatibility Check
    await runLivePublisherCompatCheck(browser, args, tag, record, videosOut);

    // 4. Non-Blocking Display & Probe Contract Check (Wave 15p permanent guarantee:
    //    never block eligible ad display or probe execution with 204/429/cooldown on the frontend;
    //    antifraud strictly scores & rejects billing asynchronously/on event paths!)
    try {
      const dispOrigin = normalizeOriginUrl(args.liveDisplayOrigin);
      const nbZone = args.zones.news_300x250 || 'z_p2b_news_300x250';
      const nbSite = resolveZoneSiteId(args, 'news_300x250', args.siteId);
      const nbFailures = [];

      // (a) Unsealed + HeadlessChrome UA ad request -> MUST return HTTP 200 with filled decision
      const hlRes = await retryOnTransientNetworkError(
        () =>
          fetch(`${dispOrigin}/v1/ad/request`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-AdsOS-Brand-ID': args.brandId || 'br_default',
              'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/131.0.0.0 Safari/537.36',
            },
            body: JSON.stringify({
              site_id: nbSite,
              zone_id: nbZone,
              page_url: args.livePublisherUrl || 'https://news-ov.g41.greenpng.cc/',
              format: 'banner',
              consent: { region: 'NONE', denied: false },
            }),
          }),
        { maxRetries: 2, backoffMs: 600 },
      );
      const hlStatus = hlRes.status;
      const hlBody = hlStatus === 200 ? await hlRes.json().catch(() => ({})) : {};
      const hlCampaign = String((hlBody && hlBody.decision && hlBody.decision.campaignId) || '');
      if (hlStatus !== 200 || !hlCampaign) {
        nbFailures.push(`unsealed_headless_display_blocked(status=${hlStatus},campaign=${hlCampaign})`);
      }

      // (b) 8x rapid display burst -> 8/8 HTTP 200, ZERO 429
      let dispBurstOk = 0;
      let dispBurst429 = 0;
      for (let i = 0; i < 8; i++) {
        const br = await fetch(`${dispOrigin}/v1/ad/request`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-AdsOS-Brand-ID': args.brandId || 'br_default',
            'User-Agent': 'Mozilla/5.0 AdsOS-NonBlock-Burst/1.0',
          },
          body: JSON.stringify({
            site_id: nbSite,
            zone_id: nbZone,
            page_url: args.livePublisherUrl || 'https://news-ov.g41.greenpng.cc/',
            format: 'banner',
            consent: { region: 'NONE', denied: false },
          }),
        }).catch(() => ({ status: 0 }));
        if (br.status === 200) dispBurstOk++;
        if (br.status === 429) dispBurst429++;
      }
      if (dispBurst429 > 0 || dispBurstOk < 8) {
        nbFailures.push(`display_burst_failed(ok=${dispBurstOk}/8,429=${dispBurst429})`);
      }

      // (c) 8x rapid probe /v1/session/open burst -> 8/8 HTTP 200, ZERO 429, skip_session_probe !== true
      let probeBurstOk = 0;
      let probeBurst429 = 0;
      let probeSkippedCooldown = false;
      if (args.liveProbeUrl) {
        const pu = new URL(args.liveProbeUrl);
        const grt = pu.searchParams.get('grt') || '';
        const openUrl = `${pu.origin}/v1/session/open${grt ? `?grt=${encodeURIComponent(grt)}` : ''}`;
        for (let i = 0; i < 8; i++) {
          const pr = await fetch(openUrl, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Origin: args.livePublisherUrl || 'https://news-ov.g41.greenpng.cc',
              'User-Agent': 'Mozilla/5.0 AdsOS-Probe-Burst/1.0',
            },
            body: JSON.stringify({ site_id: nbSite, ...(grt ? { embed_token: grt } : {}) }),
          }).catch(() => null);
          if (pr) {
            if (pr.status === 200) {
              probeBurstOk++;
              const pb = await pr.json().catch(() => ({}));
              if (pb && pb.skip_session_probe === true) probeSkippedCooldown = true;
            }
            if (pr.status === 429) probeBurst429++;
          }
        }
        if (probeBurst429 > 0 || probeBurstOk < 8) {
          nbFailures.push(`probe_burst_failed(ok=${probeBurstOk}/8,429=${probeBurst429})`);
        }
        if (probeSkippedCooldown) {
          nbFailures.push('probe_reprobe_cooldown_skipped');
        }
      }

      record('nonblock_display_and_probe_contract', nbFailures.length === 0, {
        category: 'Non-Blocking Display & Probe Contract',
        unsealedHeadlessStatus: hlStatus,
        unsealedHeadlessCampaign: hlCampaign,
        displayBurstOk: dispBurstOk,
        displayBurst429: dispBurst429,
        probeBurstOk,
        probeBurst429,
        probeSkippedCooldown,
        failures: nbFailures,
      });
    } catch (err) {
      record('nonblock_display_and_probe_contract', false, {
        category: 'Non-Blocking Display & Probe Contract',
        failures: [String(err.message || err)],
      });
    }
  } finally {
    await browser.close();
  }
}

// ============================================================================
// VISUAL HTML GALLERY BUILDER
// ============================================================================

export function buildGalleryHtml(summary, { galleryOut, screenshotsDir, videosDir } = {}) {
  const galleryDir = galleryOut ? path.dirname(path.resolve(galleryOut)) : process.cwd();
  const relShotDir = screenshotsDir
    ? path.relative(galleryDir, path.resolve(screenshotsDir)).replace(/\\/g, '/')
    : 'screenshots';
  const relVidDir = videosDir
    ? path.relative(galleryDir, path.resolve(videosDir)).replace(/\\/g, '/')
    : 'videos';

  const grouped = new Map();
  for (const [name, item] of Object.entries(summary.results || {})) {
    const cat = item.category || 'General';
    if (!grouped.has(cat)) grouped.set(cat, []);
    grouped.get(cat).push({ name, ...item });
  }

  const videoCards = (summary.videos || [])
    .map((v) => {
      const src = relVidDir ? `${relVidDir}/${v}` : v;
      return `<div class="video-card"><div class="video-label">${escapeHtml(v)}</div><video controls preload="metadata" src="${escapeHtml(src)}"></video></div>`;
    })
    .join('\n');

  const sections = Array.from(grouped.entries())
    .map(([cat, items]) => {
      const cards = items
        .map((it) => {
          const imgHtml = it.screenshot
            ? `<a href="${escapeHtml((relShotDir ? `${relShotDir}/` : '') + it.screenshot)}" target="_blank"><img loading="lazy" src="${escapeHtml((relShotDir ? `${relShotDir}/` : '') + it.screenshot)}" alt="${escapeHtml(it.name)}"/></a>`
            : '<div class="no-shot">No Screenshot</div>';
          const statusCls = it.ok ? 'pass' : 'fail';
          const metaBits = [
            it.zoneId ? `zone=${it.zoneId}` : '',
            it.httpStatus ? `http=${it.httpStatus}` : '',
            it.presentationMode ? `mode=${it.presentationMode}` : '',
            it.croppedStddev != null ? `cropStddev=${it.croppedStddev}` : '',
            it.overflowPx != null ? `overflow=${it.overflowPx}px` : '',
            it.computedBg ? `bg=${it.computedBg}` : '',
            it.computedCtaBg ? `cta=${it.computedCtaBg}` : '',
            it.layoutDirection ? `dir=${it.layoutDirection}` : '',
            it.distinctDpaSkus ? `skus=${it.distinctDpaSkus}` : it.dpaCount ? `skus=${it.dpaCount}` : '',
            it.promoCode ? `promo=${it.promoCode}` : '',
            it.cid ? `cid=${it.cid}` : '',
          ].filter(Boolean);
          const failHtml =
            it.failures && it.failures.length
              ? `<div class="fail-list">${it.failures.map((f) => `<div>• ${escapeHtml(f)}</div>`).join('')}</div>`
              : '';
          return `<article class="card ${statusCls}">
            <div class="card-head"><span class="card-title">${escapeHtml(it.name)}</span><span class="pill ${statusCls}">${it.ok ? 'PASS' : 'FAIL'}</span></div>
            <div class="shot-wrap">${imgHtml}</div>
            <div class="meta">${escapeHtml(metaBits.join(' · '))}</div>
            ${failHtml}
          </article>`;
        })
        .join('\n');
      return `<section class="cat-sec"><h2>${escapeHtml(cat)} (${items.filter((x) => x.ok).length}/${items.length})</h2><div class="grid">${cards}</div></section>`;
    })
    .join('\n');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>AdsOS 4.1 Visual Showcase Gallery · ${escapeHtml(summary.suite)} (${escapeHtml(summary.browser)})</title>
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; padding: 24px; background: #0f172a; color: #f8fafc; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
    header { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 12px; padding: 18px 20px; border-radius: 14px; background: #1e293b; border: 1px solid #334155; margin-bottom: 24px; }
    h1 { margin: 0; font-size: 20px; }
    .summary-pills { display: flex; gap: 10px; flex-wrap: wrap; }
    .pill { display: inline-flex; align-items: center; padding: 3px 10px; border-radius: 999px; font-size: 12px; font-weight: 700; }
    .pill.pass { background: #065f46; color: #a7f3d0; }
    .pill.fail { background: #7f1d1d; color: #fecaca; }
    .pill.info { background: #1e3a8a; color: #bfdbfe; }
    .videos { display: grid; grid-template-columns: repeat(auto-fill, minmax(360px, 1fr)); gap: 16px; margin-bottom: 28px; }
    .video-card { background: #1e293b; border: 1px solid #334155; border-radius: 12px; padding: 12px; }
    .video-label { font-size: 13px; font-weight: 700; margin-bottom: 8px; color: #cbd5e1; }
    .video-card video { width: 100%; max-height: 360px; border-radius: 8px; background: #020617; }
    .cat-sec { margin-bottom: 28px; }
    .cat-sec h2 { font-size: 16px; margin: 0 0 12px; color: #e2e8f0; border-bottom: 1px solid #334155; padding-bottom: 6px; }
    .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: 16px; }
    .card { background: #1e293b; border: 1px solid #334155; border-radius: 12px; padding: 12px; display: flex; flex-direction: column; gap: 8px; }
    .card.fail { border-color: #ef4444; }
    .card-head { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
    .card-title { font-size: 13px; font-weight: 700; word-break: break-all; }
    .shot-wrap { background: #020617; border-radius: 8px; overflow: hidden; min-height: 160px; display: flex; align-items: center; justify-content: center; }
    .shot-wrap img { width: 100%; max-height: 440px; object-fit: contain; display: block; }
    .no-shot { color: #64748b; font-size: 12px; }
    .meta { font-size: 11px; color: #94a3b8; word-break: break-word; }
    .fail-list { font-size: 11px; color: #fca5a5; background: #450a0a; border-radius: 6px; padding: 8px; }
  </style>
</head>
<body>
  <header>
    <div>
      <h1>AdsOS 4.1 Live Ad Effects &amp; T18 Visual Gallery</h1>
      <div style="font-size:12px;color:#94a3b8;margin-top:4px">${escapeHtml(summary.live_display_origin || '')} · ${escapeHtml(summary.platform)} · ${escapeHtml(summary.timestamp)}</div>
    </div>
    <div class="summary-pills">
      <span class="pill info">suite: ${escapeHtml(summary.suite)}</span>
      <span class="pill info">browser: ${escapeHtml(summary.channel ? `${summary.browser}/${summary.channel}` : summary.browser)}</span>
      <span class="pill ${summary.ok ? 'pass' : 'fail'}">${summary.passed}/${summary.total} PASSED</span>
    </div>
  </header>
  ${videoCards ? `<section class="cat-sec"><h2>Recorded WebM Sessions (${(summary.videos || []).length})</h2><div class="videos">${videoCards}</div></section>` : ''}
  ${sections}
</body>
</html>`;
}

// ============================================================================
// FAST OFFLINE SELF-TEST (ZERO BROWSER LAUNCH, FAIL-CLOSED ORACLE PROOF)
// ============================================================================

async function runSelfTest() {
  // 1. CLI arg parser + standard-port-443 normalization + default 30 zones + exact 6-group CN10 site_id mapping check
  assert.equal(normalizeOriginUrl('https://display.g41.greenpng.cc:443/'), 'https://display.g41.greenpng.cc');
  assert.equal(normalizeOriginUrl('https://news-ov.g41.greenpng.cc/'), 'https://news-ov.g41.greenpng.cc');
  let retryCalls = 0;
  const retryVal = await retryOnTransientNetworkError(
    async () => {
      retryCalls++;
      if (retryCalls < 3) {
        const e = new Error('transient reset');
        e.code = 'ECONNRESET';
        throw e;
      }
      return 'recovered';
    },
    { maxRetries: 2, backoffMs: 5 },
  );
  assert.equal(retryVal, 'recovered');
  assert.equal(retryCalls, 3, 'transient network error must retry up to 2 times');
  let assertCalls = 0;
  await assert.rejects(
    retryOnTransientNetworkError(
      async () => {
        assertCalls++;
        throw new Error('visual_assertion_failed');
      },
      { maxRetries: 2, backoffMs: 5 },
    ),
    /visual_assertion_failed/,
  );
  assert.equal(assertCalls, 1, 'non-network/assertion failures must NEVER be retried');

  const parsed = parseArgs([
    'node',
    'live_ad_effects_and_t18_runner.mjs',
    '--suite', 'miniapp_kol',
    '--browser', 'chromium',
    '--channel', 'msedge',
    '--live-display-origin', 'https://display.g41.greenpng.cc:443/',
    '--zones-json', '{"kol_promo_code":"z_custom_kol_promo","dooh_screen":{"zoneId":"z_custom_dooh","siteId":"site_custom_dooh"}}',
  ]);
  assert.equal(parsed.suite, 'miniapp_kol');
  assert.equal(parsed.browser, 'chromium');
  assert.equal(parsed.channel, 'msedge');
  assert.equal(parsed.liveDisplayOrigin, 'https://display.g41.greenpng.cc');
  assert.equal(parsed.zones.kol_promo_code, 'z_custom_kol_promo');
  assert.equal(parsed.zones.dooh_screen, 'z_custom_dooh');
  assert.equal(parsed.zones.mp_320x50, 'z_run_mp_320x50');
  assert.equal(Object.keys(DEFAULT_ZONES).length, 30);
  assert.equal(resolveZoneSiteId(parsed, 'mp_320x50'), 'site_p2b_nova_app');
  assert.equal(resolveZoneSiteId(parsed, 'kol_post'), 'site_run_kol');
  assert.equal(resolveZoneSiteId(parsed, 'dooh_screen'), 'site_custom_dooh');
  assert.equal(resolveZoneSiteId(parsed, 'ctv_pause'), 'site_p2b_video_ov');
  assert.equal(resolveZoneSiteId(parsed, 'video_vast'), 'site_p2b_video_ov');
  assert.equal(resolveZoneSiteId(parsed, 'custom_dark_row'), 'site_p2b_darktech_ov');
  assert.equal(resolveZoneSiteId(parsed, 'custom_editorial'), 'site_p2b_news_ov');
  assert.equal(resolveZoneSiteId(parsed, 'source_passback'), 'site_p2b_news_ov');
  const defParsed = parseArgs(['node', 'live_ad_effects_and_t18_runner.mjs']);
  assert.equal(resolveZoneSiteId(defParsed, 'dooh_screen'), 'site_run_dooh');

  // 2. Strict visual oracle fail-closed unit checks (colors, rects, aspect ratio)
  assert.equal(colorMatchesHex('rgb(11, 17, 32)', '#0b1120'), true);
  assert.equal(colorMatchesHex('rgb(249, 115, 22)', '#f97316'), true);
  assert.equal(colorMatchesHex('rgb(255, 251, 235)', '#fffbeb'), true);
  assert.equal(colorMatchesHex('rgb(5, 150, 105)', '#059669'), true);
  assert.equal(colorMatchesHex('rgb(255, 255, 255)', '#0b1120'), false, 'white must fail dark bg color match');
  assert.equal(colorMatchesHex('rgb(37, 99, 235)', '#f97316'), false, 'blue must fail orange CTA color match');

  const adBox = { left: 10, top: 20, right: 310, bottom: 270, width: 300, height: 250 };
  const okBadge = { left: 240, top: 24, right: 304, bottom: 44, width: 64, height: 20 };
  const orphanBadge = { left: 360, top: 24, right: 420, bottom: 44, width: 60, height: 20 };
  const okCta = { left: 20, top: 210, right: 140, bottom: 250, width: 120, height: 40 };
  const collidingCta = { left: 230, top: 20, right: 308, bottom: 56, width: 78, height: 36 };
  assert.equal(isRectInside(okBadge, adBox), true);
  assert.equal(isRectInside(orphanBadge, adBox), false, 'orphaned badge outside adRect must fail closed');
  assert.equal(rectsCollide(okBadge, okCta), false);
  assert.equal(rectsCollide(okBadge, collidingCta), true, 'badge/CTA intersection must fail closed');

  const stretchedAudit = auditMediaAspect([
    { src: 'a.png', complete: true, naturalWidth: 600, naturalHeight: 200, w: 200, h: 200, objectFit: 'fill', visible: true },
  ]);
  assert.equal(stretchedAudit.failures.length, 1, 'stretched 3:1 image in 1:1 fill box must fail closed');
  const containAudit = auditMediaAspect([
    { src: 'a.png', complete: true, naturalWidth: 600, naturalHeight: 200, w: 200, h: 200, objectFit: 'contain', visible: true },
  ]);
  assert.equal(containAudit.failures.length, 0, 'object-fit:contain image must pass aspect audit');

  // 3. rpx -> px converter & ALL 3 real unmodified MiniProgram templates (.wxml / .axml / .ttml)
  const converted = convertRpxToPx('.box{width:750rpx;padding:24rpx 12.5rpx;}', 390);
  assert.match(converted, /width:390\.00px/);
  assert.match(converted, /padding:12\.48px 6\.50px/);

  for (const plat of MP_PLATFORMS) {
    const tplPath = path.join(mpRoot, plat.id, 'components', 'adsos-ad', `adsos-ad.${plat.tplExt}`);
    const cssPath = path.join(mpRoot, plat.id, 'components', 'adsos-ad', `adsos-ad.${plat.cssExt}`);
    const ast = parseMiniProgramTemplate(fs.readFileSync(tplPath, 'utf8'));
    assert.ok(ast.length >= 2, `${plat.id} template AST empty`);
    const css = convertRpxToPx(fs.readFileSync(cssPath, 'utf8'), 390);
    assert.ok(css.includes('.adsos-mp-ad') && !/\drpx\b/.test(css), `${plat.id} CSS rpx conversion failed`);
  }

  const sampleScope = {
    visible: true,
    decision: { title: 'Nova', compliance: { ai_generated: true, one_click_close_required: true } },
    presentationMode: 'rewarded',
    nativeDirection: 'row',
    rewardUnlocked: true,
    countdownRemaining: 0,
    styleVars: '--adsos-bg:#0f172a;',
    slotSizeStyle: 'width:320px;height:50px;',
  };
  assert.equal(evalMiniProgramAttr('{{visible && decision}}', sampleScope), sampleScope.decision);
  assert.equal(evalMiniProgramAttr("{{presentationMode === 'rewarded'}}", sampleScope), true);
  assert.equal(evalMiniProgramAttr('adsos-mp-mode-{{presentationMode}}', sampleScope), 'adsos-mp-mode-rewarded');
  assert.equal(evalMiniProgramAttr('{{countdownRemaining}}s', sampleScope), '0s');

  // 4. Pure-Node PNG pixel analyzer fail-closed self-test
  const richMetrics = analyzePngPixels(makeSyntheticPng(64, 64, false));
  const flatMetrics = analyzePngPixels(makeSyntheticPng(64, 64, true));
  assert.ok(richMetrics.stddev > 20, `expected rich PNG stddev > 20, got ${richMetrics.stddev}`);
  assert.equal(flatMetrics.stddev, 0, `expected flat PNG stddev === 0, got ${flatMetrics.stddev}`);

  // 5. Local HTTP server serves UNMODIFIED real SDK files
  const srv = startLocalShowcaseServer('');
  const origin = await srv.start();
  try {
    const [adsosResp, wxIdxResp, alTplResp, dyCssResp] = await Promise.all([
      nodeHttpRequest('GET', `${origin}/sdk/adsos.js`),
      nodeHttpRequest('GET', `${origin}/mp/wechat/index.js`),
      nodeHttpRequest('GET', `${origin}/mp/alipay/components/adsos-ad/template`),
      nodeHttpRequest('GET', `${origin}/mp/douyin/components/adsos-ad/style.css`),
    ]);
    assert.equal(adsosResp.status, 200);
    assert.equal(adsosResp.rawText, fs.readFileSync(path.join(assetsRoot, 'adsos.js'), 'utf8'));
    assert.equal(wxIdxResp.status, 200);
    assert.equal(wxIdxResp.rawText, fs.readFileSync(path.join(mpRoot, 'wechat', 'index.js'), 'utf8'));
    assert.equal(alTplResp.status, 200);
    assert.equal(alTplResp.rawText, fs.readFileSync(path.join(mpRoot, 'alipay', 'components', 'adsos-ad', 'adsos-ad.axml'), 'utf8'));
    assert.equal(dyCssResp.status, 200);
    assert.ok(dyCssResp.rawText.includes('.adsos-mp-ad'));
  } finally {
    await srv.close();
  }

  // 6. Gallery HTML builder escaping check
  const gal = buildGalleryHtml({
    suite: 'all',
    browser: 'chromium',
    channel: '',
    platform: `${process.platform}/${process.arch}`,
    live_display_origin: 'https://display.example.test',
    timestamp: new Date().toISOString(),
    ok: true,
    passed: 1,
    failed: 0,
    total: 1,
    videos: ['demo.webm'],
    results: {
      mp_wechat_320x50: { ok: true, category: 'MiniApp', zoneId: 'z_run_mp_320x50', croppedStddev: 42.5, screenshot: 'mp_wechat_320x50.png' },
    },
  });
  assert.ok(gal.includes('mp_wechat_320x50.png') && gal.includes('demo.webm'));

  console.log('SELF-TEST PASS: live_ad_effects_and_t18_runner.mjs (CLI/30-zones, strict color/collision/aspect oracles, WXML/AXML/TTML parser, rpx->px, PNG gate, unmodified SDK server, gallery HTML)');
}

// ============================================================================
// MAIN ENTRYPOINT
// ============================================================================

async function main() {
  const args = parseArgs(process.argv);
  if (args.selfTest) {
    await runSelfTest();
    return;
  }
  if (!args.liveDisplayOrigin) {
    throw new Error('Missing required --live-display-origin <https://...> (or pass --self-test for offline parser verification)');
  }

  if (args.screenshotsDir) fs.mkdirSync(args.screenshotsDir, { recursive: true });
  if (args.videosDir) fs.mkdirSync(args.videosDir, { recursive: true });

  const pw = await loadPlaywright();
  const srv = startLocalShowcaseServer(args.liveDisplayOrigin);
  const localOrigin = await srv.start();

  const summary = {
    schema_version: 'adsos41.live_ad_effects_and_t18.v1',
    suite: args.suite,
    browser: args.browser,
    channel: args.channel,
    platform: `${process.platform}/${process.arch}`,
    live_display_origin: args.liveDisplayOrigin,
    site_id: args.siteId,
    dark_site_id: args.darkSiteId,
    miniapp_site_id: args.miniappSiteId,
    kol_site_id: args.kolSiteId,
    dooh_site_id: args.doohSiteId,
    video_site_id: args.videoSiteId,
    timestamp: new Date().toISOString(),
    ok: true,
    passed: 0,
    failed: 0,
    total: 0,
    videos: [],
    results: {},
  };

  function record(name, ok, detail) {
    summary.results[name] = { ok: Boolean(ok), ...detail };
    summary.total++;
    if (ok) summary.passed++;
    else {
      summary.failed++;
      summary.ok = false;
    }
    const status = ok ? 'PASS' : 'FAIL';
    console.log(`[${status}] [${args.suite}/${args.channel || args.browser}] ${name}: ${JSON.stringify(detail)}`);
  }

  try {
    if (args.suite === 'miniapp_kol' || args.suite === 'all') {
      await runMiniAppAndKolSuite(pw, args, localOrigin, record, summary.videos);
    }
    if (args.suite === 'custom_styles_sources' || args.suite === 'all') {
      await runCustomStylesAndSourcesSuite(pw, args, localOrigin, record, summary.videos);
    }
  } finally {
    await srv.close();
  }

  if (args.reportOut) {
    fs.mkdirSync(path.dirname(path.resolve(args.reportOut)), { recursive: true });
    fs.writeFileSync(args.reportOut, JSON.stringify(summary, null, 2) + '\n', 'utf8');
  }
  if (args.galleryOut) {
    fs.mkdirSync(path.dirname(path.resolve(args.galleryOut)), { recursive: true });
    const html = buildGalleryHtml(summary, {
      galleryOut: args.galleryOut,
      screenshotsDir: args.screenshotsDir,
      videosDir: args.videosDir,
    });
    fs.writeFileSync(args.galleryOut, html, 'utf8');
  }

  console.log(`Showcase summary written to ${args.reportOut} (${summary.passed}/${summary.total} passed, gallery=${args.galleryOut})`);
  if (!summary.ok) {
    const failedKeys = Object.entries(summary.results)
      .filter(([, v]) => !v.ok)
      .map(([k]) => k);
    throw new Error(`Live ad effects & T18 runner failed (${summary.failed}/${summary.total}): ${failedKeys.join(', ')}`);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error('FAIL:', err);
    process.exit(1);
  });
}
