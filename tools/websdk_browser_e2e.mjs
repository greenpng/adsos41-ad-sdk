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
 *       - adsos-verify-wrapper.js (first-party honest IntersectionObserver beacon + unobservable state)
 *       - Multi-viewport responsive layout (1440x900, 768x1024, 375x812)
 *       - Dark-mode (prefers-color-scheme: dark) rendering & pixel luminance check
 *       - RTL (dir="rtl") layout & control bounds check
 *       - Deterministic PNG pixel-buffer baseline comparison (zero external network dependency)
 *
 *   (b) Live Cluster mode (--live-display-origin https://display.example ...):
 *       Serves a local cross-origin publisher test page (http://localhost:<port>) and executes
 *       real browser + HTTP wire checks against the live cluster with strict assertions
 *       (zero [200, 204] no-fill pass relaxations; explicit deterministic budget-lease warming
 *       preflight, zero unexpanded macros, and LOG-01 public reason allowlist checks):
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
import zlib from 'node:zlib';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  PUBLIC_NO_FILL_ALLOWLIST,
  scanResponseForUnexpandedMacros,
  validateMultiDomainOrigins,
} from './sdk_wire_contract_proxy.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const assetsRoot = path.join(repoRoot, 'v4', 'websdk', 'assets');

// ============================================================================
// DETERMINISTIC ZERO-DEPENDENCY PNG ENCODER & DECODER (FOR PIXEL BASELINE)
// ============================================================================

const CRC32_TABLE = (() => {
  const tbl = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    tbl[n] = c >>> 0;
  }
  return tbl;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC32_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function encodeRgbaToPng(width, height, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const rowOut = y * (stride + 1);
    raw[rowOut] = 0; // filter None
    rgba.copy(raw, rowOut + 1, y * stride, (y + 1) * stride);
  }
  const compressed = zlib.deflateSync(raw, { level: 6 });
  return Buffer.concat([sig, pngChunk('IHDR', ihdr), pngChunk('IDAT', compressed), pngChunk('IEND', Buffer.alloc(0))]);
}

function paethPredictor(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

function decodePngToRgba(buf) {
  assert.ok(buf.length >= 33, 'PNG buffer too small');
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  assert.ok(buf.subarray(0, 8).equals(sig), 'invalid PNG signature');

  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  const idatParts = [];

  while (offset + 8 <= buf.length) {
    const len = buf.readUInt32BE(offset);
    const type = buf.subarray(offset + 4, offset + 8).toString('ascii');
    const dataStart = offset + 8;
    const dataEnd = dataStart + len;
    if (type === 'IHDR') {
      width = buf.readUInt32BE(dataStart);
      height = buf.readUInt32BE(dataStart + 4);
      bitDepth = buf[dataStart + 8];
      colorType = buf[dataStart + 9];
    } else if (type === 'IDAT') {
      idatParts.push(buf.subarray(dataStart, dataEnd));
    } else if (type === 'IEND') {
      break;
    }
    offset = dataEnd + 4;
  }

  assert.equal(bitDepth, 8, `unsupported PNG bitDepth=${bitDepth}`);
  assert.ok(colorType === 2 || colorType === 6, `unsupported PNG colorType=${colorType}`);
  const bpp = colorType === 6 ? 4 : 3;
  const stride = width * bpp;
  const inflated = zlib.inflateSync(Buffer.concat(idatParts));
  const recon = Buffer.alloc(height * stride);

  for (let y = 0; y < height; y++) {
    const inRow = y * (stride + 1);
    const filter = inflated[inRow];
    const outRow = y * stride;
    for (let x = 0; x < stride; x++) {
      const rawByte = inflated[inRow + 1 + x];
      const a = x >= bpp ? recon[outRow + x - bpp] : 0;
      const b = y > 0 ? recon[(y - 1) * stride + x] : 0;
      const c = x >= bpp && y > 0 ? recon[(y - 1) * stride + x - bpp] : 0;
      let val = rawByte;
      if (filter === 1) val = (rawByte + a) & 0xff;
      else if (filter === 2) val = (rawByte + b) & 0xff;
      else if (filter === 3) val = (rawByte + ((a + b) >> 1)) & 0xff;
      else if (filter === 4) val = (rawByte + paethPredictor(a, b, c)) & 0xff;
      recon[outRow + x] = val;
    }
  }

  if (bpp === 4) {
    return { width, height, rgba: recon };
  }
  const rgba = Buffer.alloc(width * height * 4);
  for (let i = 0, j = 0; i < recon.length; i += 3, j += 4) {
    rgba[j] = recon[i];
    rgba[j + 1] = recon[i + 1];
    rgba[j + 2] = recon[i + 2];
    rgba[j + 3] = 255;
  }
  return { width, height, rgba };
}

function buildDeterministicBaselineRgba(width = 300, height = 250) {
  const rgba = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let r = 15;
      let g = 23;
      let b = 42; // top-left slate #0f172a
      if (x >= 120 && x < 180 && y >= 95 && y < 155) {
        r = 255;
        g = 255;
        b = 255; // center calibration square #ffffff
      } else if (x >= width / 2 && y < height / 2) {
        r = 37;
        g = 99;
        b = 235; // top-right blue #2563eb
      } else if (x < width / 2 && y >= height / 2) {
        r = 22;
        g = 163;
        b = 74; // bottom-left green #16a34a
      } else if (x >= width / 2 && y >= height / 2) {
        r = 245;
        g = 158;
        b = 11; // bottom-right amber #f59e0b
      }
      const idx = (y * width + x) * 4;
      rgba[idx] = r;
      rgba[idx + 1] = g;
      rgba[idx + 2] = b;
      rgba[idx + 3] = 255;
    }
  }
  return rgba;
}

function compareRgbaBuffers(actual, expected, width, height, { region = null, channelTolerance = 3 } = {}) {
  const x0 = region ? region.x0 : 0;
  const y0 = region ? region.y0 : 0;
  const x1 = region ? region.x1 : width;
  const y1 = region ? region.y1 : height;
  let totalPixels = 0;
  let matchedPixels = 0;
  let sumAbsDiff = 0;

  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const idx = (y * width + x) * 4;
      const dr = Math.abs(actual[idx] - expected[idx]);
      const dg = Math.abs(actual[idx + 1] - expected[idx + 1]);
      const db = Math.abs(actual[idx + 2] - expected[idx + 2]);
      sumAbsDiff += (dr + dg + db) / 3;
      if (dr <= channelTolerance && dg <= channelTolerance && db <= channelTolerance) {
        matchedPixels++;
      }
      totalPixels++;
    }
  }
  return {
    totalPixels,
    matchedPixels,
    matchRatio: totalPixels > 0 ? matchedPixels / totalPixels : 0,
    mae: totalPixels > 0 ? sumAbsDiff / totalPixels : 255,
  };
}

function meanRegionLuminance(rgba, width, { x0, y0, x1, y1 }) {
  let sum = 0;
  let count = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const idx = (y * width + x) * 4;
      sum += 0.2126 * rgba[idx] + 0.7152 * rgba[idx + 1] + 0.0722 * rgba[idx + 2];
      count++;
    }
  }
  return count > 0 ? sum / count : 255;
}

function analyzePngPixels(pngBuf) {
  const { width, height, rgba } = decodePngToRgba(pngBuf);
  const n = width * height;
  if (n <= 0) {
    return { width, height, meanLum: 0, lumStddev: 0, rgbStddev: 0, stddev: 0, nonWhiteRatio: 0, nonBlackRatio: 0 };
  }
  let sumLum = 0;
  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  let nonWhite = 0;
  let nonBlack = 0;
  for (let i = 0; i < rgba.length; i += 4) {
    const r = rgba[i];
    const g = rgba[i + 1];
    const b = rgba[i + 2];
    sumR += r;
    sumG += g;
    sumB += b;
    sumLum += 0.2126 * r + 0.7152 * g + 0.0722 * b;
    if (r < 245 || g < 245 || b < 245) nonWhite++;
    if (r > 12 || g > 12 || b > 12) nonBlack++;
  }
  const meanLum = sumLum / n;
  const meanR = sumR / n;
  const meanG = sumG / n;
  const meanB = sumB / n;
  let varLum = 0;
  let varR = 0;
  let varG = 0;
  let varB = 0;
  for (let i = 0; i < rgba.length; i += 4) {
    const r = rgba[i];
    const g = rgba[i + 1];
    const b = rgba[i + 2];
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
  const lumStddev = Math.sqrt(varLum / n);
  const rgbStddev = Math.max(Math.sqrt(varR / n), Math.sqrt(varG / n), Math.sqrt(varB / n));
  return {
    width,
    height,
    meanLum,
    lumStddev,
    rgbStddev,
    stddev: Math.max(lumStddev, rgbStddev),
    nonWhiteRatio: nonWhite / n,
    nonBlackRatio: nonBlack / n,
  };
}

const PNG_FIXTURE_CACHE = new Map();
function getDeterministicPng(width, height) {
  const key = `${width}x${height}`;
  if (!PNG_FIXTURE_CACHE.has(key)) {
    const w = Math.max(16, Math.min(1200, Math.floor(width)));
    const h = Math.max(16, Math.min(1200, Math.floor(height)));
    PNG_FIXTURE_CACHE.set(key, encodeRgbaToPng(w, h, buildDeterministicBaselineRgba(w, h)));
  }
  return PNG_FIXTURE_CACHE.get(key);
}

// Deterministic 160x90 0.4s SMPTE color-bar video clips (zero external network dependency).
// VP8 WebM decodes natively in Linux/Windows Chromium & Firefox; H.264 MP4 decodes natively in macOS WebKit & Chromium.
const TINY_SMPTE_MP4 = Buffer.from(
  'AAAAIGZ0eXBpc29tAAACAGlzb21pc28yYXZjMW1wNDEAAAMmbW9vdgAAAGxtdmhkAAAAAAAAAAAAAAAAAAAD6AAAAZAAAQAAAQAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAgAAAlB0cmFrAAAAXHRraGQAAAADAAAAAAAAAAAAAAABAAAAAAAAAZAAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAKAAAABaAAAAAAAkZWR0cwAAABxlbHN0AAAAAAAAAAEAAAGQAAAAAAABAAAAAAHIbWRpYQAAACBtZGhkAAAAAAAAAAAAAAAAAAAoAAAAEABVxAAAAAAALWhkbHIAAAAAAAAAAHZpZGUAAAAAAAAAAAAAAABWaWRlb0hhbmRsZXIAAAABc21pbmYAAAAUdm1oZAAAAAEAAAAAAAAAAAAAACRkaW5mAAAAHGRyZWYAAAAAAAAAAQAAAAx1cmwgAAAAAQAAATNzdGJsAAAAs3N0c2QAAAAAAAAAAQAAAKNhdmMxAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAAKAAWgBIAAAASAAAAAAAAAABGUxhdmM2Mi4yOC4xMDQgbGlib3BlbmgyNjQAAAAAAAAAGP//AAAAKWF2Y0MBQsAK/+EAEmdCwAqMaCjXkwFqBAQKDwiEagEABGjOPIAAAAAQcGFzcAAAAAEAAAABAAAAFGJ0cnQAAAAAAACcQAAAOpgAAAAYc3R0cwAAAAAAAAABAAAAAgAACAAAAAAUc3RzcwAAAAAAAAABAAAAAQAAABxzdHNjAAAAAAAAAAEAAAABAAAAAgAAAAEAAAAcc3RzegAAAAAAAAAAAAAAAgAAAtgAAAAWAAAAFHN0Y28AAAAAAAAAAQAAA1YAAABidWR0YQAAAFptZXRhAAAAAAAAACFoZGxyAAAAAAAAAABtZGlyYXBwbAAAAAAAAAAAAAAAAC1pbHN0AAAAJal0b28AAAAdZGF0YQAAAAEAAAAATGF2ZjYyLjEyLjEwNAAAAAhmcmVlAAAC9m1kYXQAAALUZbgABHkxQABBe/w/8EcUB8QAAQEgAPEBaTFYjFAAECuOAAINEcAAQV/8P/BHFAHxAABASAA8QFpOIxQABAjjgACDRHAAEIz/D/wRxQB8QAAQEgAPEBaTiMUAAQKY4AAg0RwABBXq6cvN2p6ebtT083anq6cvT09PT09PT0//8fgt4oAAgp4gAAgAgEQhNYOBAUyDgQFM4mZEzPw/4BBdxQBwgWZzcHAgKZBwICmcTMiZkWtz+mnD/iGAMFvFOIAkQgAAgOgACAAsHhmQeGZwcAAgAA5kHAAIAAOZ/+AYBBdxQABATwgWZxUYPDMg5AGZwcAAgAA5kHCBTLXD/wwBgt4oAAgCYgEqEAAEBwAAQAVg6EZB0Izg4ABEABjIOAARAAYz/8A4MF3FAAEAPEAlEIAIAM0G4OhGQeGZwcAAiAAxkHAQEMtcP+j4AwW8A1rAAEFJP8xAABAAAKhBJYOAgIZBwEBDOITIhM///gr4oABDEAAKAACAKhCADQ4gCMjiAIzzyZPJn/CAfDQLPA4ABQAAQBQDEAQAEUosGBbgCoZLwPWvSJlcwI6nnpCQ7h3thAMP/BZ4oAB+FYnAkAAoCg4gCMgXYRn7VLgNgHBAhkHBwJdKcLHAMA/0CqEBKQUIAI7G+DkAZnYZHAg5n8AzP4cOcBVkt8+PgcCkEzB4DMgDZk2uekREuCBMhKxtKVc7hgH+gV94gBZCAAHwDo8AssAvlgQFMjgQFM/gG4eHgs4o4TvCCzIOhGfHAgKZ/iHD/QS69ci//0HvFH///BaQDiAgrLuIAToQAERYMlLKSl4NTllU5f/+GgXYAdCzsBRTLAbavghAXJRK5mTfUrO5mv+m///wYLsDoIVlwlEYCPAIncgu1wmrgta/EltNFNf8AwDQLoE500Ev+EFTHAkuHkK5AQBqmcP0k3JOy2//gHALBDLn/4BgHCscZfJn/4BgHBBfwAAAABJh4AB+R4L+jv8El7++K6qtYyA=',
  'base64',
);
const TINY_SMPTE_WEBM = Buffer.from(
  'GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQJChYECGFOAZwEAAAAAAARDEU2bdLpNu4tTq4QVSalmU6yBoU27i1OrhBZUrmtTrIHYTbuMU6uEElTDZ1OsggEpTbuMU6uEHFO7a1OsggQt7AEAAAAAAABZAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAVSalmsirXsYMPQkBNgI1MYXZmNjIuMTIuMTA0V0GNTGF2ZjYyLjEyLjEwNESJiEB5AAAAAAAAFlSua8yuAQAAAAAAAEPXgQFzxYhMKyuvd0DzBJyBACK1nIN1bmSIgQCGhVZfVlA4g4EBI+ODhAvrwgDglLCBoLqBWpqBAlWwiFWxgQVVuYEBElTDZ/xzc6BjwIBnyJpFo4dFTkNPREVSRIeNTGF2ZjYyLjEyLjEwNHNz1mPAi2PFiEwrK693QPMEZ8ihRaOHRU5DT0RFUkSHlExhdmM2Mi4yOC4xMDQgbGlidnB4Z8ihRaOIRFVSQVRJT05Eh5MwMDowMDowMC40MDAwMDAwMDAAH0O2dUJ954EAo0JCgQAAgNAXAJ0BKqAAWgAABwiFhYiFhIgCAgKw5YP4D+C/QAOh4D+Ev63f5r5Cau/Aftb+w+SN+gvyv7YPdD/Afwt6Sv8M+AD///To/gP8B6QH0AesB/SD0Gv6p/Wvv/7xzNAf5X+Kv6m/skM3DPfQdzkxk/wRiT+XxAD0T1mAtlDOestbKZIYS6NjtMJKFtxVWoABuXmMWeQBpJN7WirnC/rTETNzwkzfpHKZPVcpGi3+v1QwyApLRke/Jf2MvJsfw+sH1wKjCZ06maxA/v3xQABzVBPb5BRnI6U0eMcxbGVydIDzArv/jM8JXOUm2l2+/QJ9Xi+/XHpFdY4TymgCAemRAOJOP2y0/XCUiOabXUYeME4tA5lWmqKdNpLEh1ee9tXSCYAAsiZ7IaCpe0IwpyqB+VVAuKO2HEhVITzAjKoOgMAacspgj2ABVs2GtiB2XE6s+EfCTVnHpmaSJSb5XEngoGOcrAV3UMRs2D4h0JgQkallSJLbUoa3hKGtlXgpQp35vX4SUWOgPmF1U4ag3uAnes7DB//QfA/+/KC1yhzgLSVbFw/HL6yUwSYLLjiWQpA6AE01aCr+O31sPlp0h3bPBVWh3AKOKUXzOfphPQGuu2l/N8G/YcbWkxjbOGYqFABW+TF+VcEGcn1weMQdCeytP+J4VngepP0lP0GT2vc1/JBP2iWGZTAPnfZP6/hjr2sGSlCkwBNzlrBl1g5n4Gzo/A2g7C6tzIMHBagBAy6kSWNeN9wAAAcrIAAAAADzocCjs4EAyAARAwAAEBAAGAnP9z9x/gzl13ogJf3cqdl1uZAAAuCAVGeJbAAHoAi1AcQA+nA9ABxTu2uRu4+zgQC3iveBAfGCAarwgQM=',
  'base64',
);

const BASELINE_300X250_RGBA = buildDeterministicBaselineRgba(300, 250);
const BASELINE_300X250_PNG = encodeRgbaToPng(300, 250, BASELINE_300X250_RGBA);
PNG_FIXTURE_CACHE.set('300x250', BASELINE_300X250_PNG);

/**
 * Inspect a rendered ad slot (inline DOM + sandboxed inner iframe via Playwright contentFrame)
 * for concrete creative content, layout non-overlap, compliance/countdown bar alignment,
 * horizontal overflow, and pixel variance (anti-blank / anti-pitch-black).
 */
async function inspectRenderedFormat(page, opts) {
  const {
    containerSelector,
    formatName,
    expectImage = false,
    expectVideo = false,
    expectText = [],
    expectCta = '',
    checkComplianceBar = true,
    minWidth = 80,
    minHeight = 40,
    minStddev = 5,
    requireVideoDecoded = false,
  } = opts;

  const containerLoc = page.locator(containerSelector).first();
  await containerLoc.waitFor({ state: 'attached', timeout: 8000 });

  // Inspect scope helper executed inside either parent container or inner iframe document.
  const inspectScopeFn = (rootEl) => {
    const rectsOverlap = (a, b) =>
      a.left + 1 < b.right && b.left + 1 < a.right && a.top + 1 < b.bottom && b.top + 1 < a.bottom;
    const isVisible = (el) => {
      if (!el || !el.getBoundingClientRect) return false;
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity || '1') <= 0.01) return false;
      const r = el.getBoundingClientRect();
      return r.width > 0.5 && r.height > 0.5;
    };
    const isComplianceNode = (el) =>
      Boolean(el && el.closest && el.closest('[data-adsos-compliance="1"], [data-adsos-close="1"], [data-adsos-countdown="1"]'));

    const imgs = [];
    const imgNodes = rootEl.matches && rootEl.matches('img')
      ? [rootEl, ...Array.from(rootEl.querySelectorAll('img'))]
      : Array.from(rootEl.querySelectorAll('img'));
    for (const img of imgNodes) {
      if (isComplianceNode(img)) continue;
      const r = img.getBoundingClientRect();
      const cs = getComputedStyle(img);
      imgs.push({
        src: (img.currentSrc || img.getAttribute('src') || '').slice(0, 160),
        complete: Boolean(img.complete),
        naturalWidth: Number(img.naturalWidth || 0),
        naturalHeight: Number(img.naturalHeight || 0),
        width: Math.round(r.width),
        height: Math.round(r.height),
        objectFit: cs.objectFit || 'fill',
        visible: isVisible(img),
      });
    }

    const videos = [];
    const videoNodes = rootEl.matches && rootEl.matches('video')
      ? [rootEl, ...Array.from(rootEl.querySelectorAll('video'))]
      : Array.from(rootEl.querySelectorAll('video'));
    for (const v of videoNodes) {
      if (isComplianceNode(v)) continue;
      if (v.muted && v.paused && v.readyState >= 2 && Number(v.currentTime || 0) === 0 && !v.ended) {
        try { v.play().catch(() => {}); } catch (_) {}
      }
      const r = v.getBoundingClientRect();
      const qual = typeof v.getVideoPlaybackQuality === 'function' ? v.getVideoPlaybackQuality() : null;
      const decodedFrames = Number((qual && qual.totalVideoFrames) || v.webkitDecodedFrameCount || v.mozPaintedFrames || 0);
      videos.push({
        src: (v.currentSrc || v.getAttribute('src') || '').slice(0, 160),
        poster: (v.getAttribute('poster') || '').slice(0, 160),
        readyState: Number(v.readyState || 0),
        videoWidth: Number(v.videoWidth || 0),
        videoHeight: Number(v.videoHeight || 0),
        currentTime: Number(v.currentTime || 0),
        ended: Boolean(v.ended),
        decodedFrames,
        width: Math.round(r.width),
        height: Math.round(r.height),
        visible: isVisible(v),
      });
    }

    const toBox = (r) => ({
      left: r.left,
      top: r.top,
      right: r.right,
      bottom: r.bottom,
      width: r.width,
      height: r.height,
    });
    const complianceEls = [];
    const compNodes = rootEl.matches && rootEl.matches('[data-adsos-compliance="1"], [data-adsos-badge], [data-adsos-close="1"]')
      ? [rootEl, ...Array.from(rootEl.querySelectorAll('[data-adsos-compliance="1"], [data-adsos-badge], [data-adsos-close="1"]'))]
      : Array.from(rootEl.querySelectorAll('[data-adsos-compliance="1"], [data-adsos-badge], [data-adsos-close="1"]'));
    for (const ce of compNodes) {
      if (!isVisible(ce)) continue;
      // Skip child close button if its parent compliance bar is already included
      if (ce.getAttribute('data-adsos-close') === '1' && ce.parentElement && ce.parentElement.closest('[data-adsos-compliance="1"]')) {
        continue;
      }
      complianceEls.push({
        el: ce,
        text: (ce.textContent || ce.getAttribute('aria-label') || 'compliance_pill').trim().slice(0, 32),
        rect: ce.getBoundingClientRect(),
      });
    }

    const textParts = [];
    const textEls = [];
    const ctaEls = [];
    const allEls = [rootEl, ...Array.from(rootEl.querySelectorAll('*'))];
    for (const el of allEls) {
      if (!isVisible(el) || isComplianceNode(el)) continue;
      const tag = (el.tagName || '').toLowerCase();
      if (tag === 'script' || tag === 'style' || tag === 'noscript' || tag === 'iframe') continue;
      let directText = '';
      for (const n of el.childNodes) {
        if (n.nodeType === 3) directText += n.textContent || '';
      }
      directText = directText.trim();
      const fullText = (el.textContent || '').trim();
      const isCta =
        tag === 'button' ||
        el.getAttribute('role') === 'button' ||
        el.hasAttribute('data-adsos-cta') ||
        el.hasAttribute('data-adsos-video-cta') ||
        (tag === 'a' && fullText.length > 0 && fullText.length <= 42 && !el.querySelector('img,div,h1,h2,h3,p,article'));
      if (directText) textParts.push(directText);
      if (isCta && fullText) {
        ctaEls.push({ el, text: fullText, rect: el.getBoundingClientRect() });
      } else if (directText) {
        textEls.push({ el, text: directText, rect: el.getBoundingClientRect() });
      }
    }

    const overlaps = [];
    for (const t of textEls) {
      for (const c of ctaEls) {
        if (t.el === c.el || t.el.contains(c.el) || c.el.contains(t.el)) continue;
        if (rectsOverlap(t.rect, c.rect)) {
          overlaps.push({
            kind: 'text_cta',
            text: t.text.slice(0, 48),
            cta: c.text.slice(0, 32),
            textRect: { l: Math.round(t.rect.left), t: Math.round(t.rect.top), r: Math.round(t.rect.right), b: Math.round(t.rect.bottom) },
            ctaRect: { l: Math.round(c.rect.left), t: Math.round(c.rect.top), r: Math.round(c.rect.right), b: Math.round(c.rect.bottom) },
          });
        }
      }
    }
    for (const p of complianceEls) {
      for (const c of ctaEls) {
        if (p.el === c.el || p.el.contains(c.el) || c.el.contains(p.el)) continue;
        if (rectsOverlap(p.rect, c.rect)) {
          overlaps.push({
            kind: 'compliance_cta',
            pill: p.text,
            cta: c.text.slice(0, 32),
            pillRect: { l: Math.round(p.rect.left), t: Math.round(p.rect.top), r: Math.round(p.rect.right), b: Math.round(p.rect.bottom) },
            ctaRect: { l: Math.round(c.rect.left), t: Math.round(c.rect.top), r: Math.round(c.rect.right), b: Math.round(c.rect.bottom) },
          });
        }
      }
      for (const t of textEls) {
        if (p.el === t.el || p.el.contains(t.el) || t.el.contains(p.el)) continue;
        if (rectsOverlap(p.rect, t.rect)) {
          overlaps.push({
            kind: 'compliance_text',
            pill: p.text,
            text: t.text.slice(0, 48),
            pillRect: { l: Math.round(p.rect.left), t: Math.round(p.rect.top), r: Math.round(p.rect.right), b: Math.round(p.rect.bottom) },
            textRect: { l: Math.round(t.rect.left), t: Math.round(t.rect.top), r: Math.round(t.rect.right), b: Math.round(t.rect.bottom) },
          });
        }
      }
    }

    return {
      imgs,
      videos,
      visibleText: textParts.join(' '),
      ctaTexts: ctaEls.map((c) => c.text),
      ctaBoxes: ctaEls.map((c) => ({ text: c.text.slice(0, 32), rect: toBox(c.rect) })),
      complianceBoxes: complianceEls.map((p) => ({ text: p.text, rect: toBox(p.rect) })),
      overlaps,
      overflowPx: Math.max(0, (rootEl.ownerDocument?.documentElement?.scrollWidth || 0) - (rootEl.ownerDocument?.documentElement?.clientWidth || 0)),
    };
  };

  // Wait briefly for async images/videos inside container & iframes to settle
  const settleDeadline = Date.now() + 3000;
  let outerScope = null;
  let frameScopes = [];
  let chromeMetrics = null;
  let creativeLoc = null;

  while (Date.now() < settleDeadline) {
    outerScope = await containerLoc.evaluate(inspectScopeFn);
    const iframeHandles = await containerLoc.locator('iframe').elementHandles();
    frameScopes = [];
    for (const h of iframeHandles) {
      const fBox = await h.boundingBox().catch(() => null);
      const f = await h.contentFrame();
      if (!f) continue;
      const fsRes = await f.evaluate((offset) => {
        const ox = offset ? offset.x : 0;
        const oy = offset ? offset.y : 0;
        const rootEl = document.body || document.documentElement;
        if (!rootEl) return { imgs: [], videos: [], visibleText: '', ctaTexts: [], ctaBoxes: [], complianceBoxes: [], overlaps: [], overflowPx: 0 };
        const rectsOverlap = (a, b) =>
          a.left + 1 < b.right && b.left + 1 < a.right && a.top + 1 < b.bottom && b.top + 1 < a.bottom;
        const isVisible = (el) => {
          if (!el || !el.getBoundingClientRect) return false;
          const cs = getComputedStyle(el);
          if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity || '1') <= 0.01) return false;
          const r = el.getBoundingClientRect();
          return r.width > 0.5 && r.height > 0.5;
        };
        const toPageBox = (r) => ({
          left: ox + r.left,
          top: oy + r.top,
          right: ox + r.right,
          bottom: oy + r.bottom,
          width: r.width,
          height: r.height,
        });
        const imgs = Array.from(rootEl.querySelectorAll('img')).map((img) => {
          const r = img.getBoundingClientRect();
          const cs = getComputedStyle(img);
          return {
            src: (img.currentSrc || img.getAttribute('src') || '').slice(0, 160),
            complete: Boolean(img.complete),
            naturalWidth: Number(img.naturalWidth || 0),
            naturalHeight: Number(img.naturalHeight || 0),
            width: Math.round(r.width),
            height: Math.round(r.height),
            objectFit: cs.objectFit || 'fill',
            visible: isVisible(img),
          };
        });
        const videos = Array.from(rootEl.querySelectorAll('video')).map((v) => {
          if (v.muted && v.paused && v.readyState >= 2 && Number(v.currentTime || 0) === 0 && !v.ended) {
            try { v.play().catch(() => {}); } catch (_) {}
          }
          const r = v.getBoundingClientRect();
          const qual = typeof v.getVideoPlaybackQuality === 'function' ? v.getVideoPlaybackQuality() : null;
          const decodedFrames = Number((qual && qual.totalVideoFrames) || v.webkitDecodedFrameCount || v.mozPaintedFrames || 0);
          return {
            src: (v.currentSrc || v.getAttribute('src') || '').slice(0, 160),
            poster: (v.getAttribute('poster') || '').slice(0, 160),
            readyState: Number(v.readyState || 0),
            videoWidth: Number(v.videoWidth || 0),
            videoHeight: Number(v.videoHeight || 0),
            currentTime: Number(v.currentTime || 0),
            ended: Boolean(v.ended),
            decodedFrames,
            width: Math.round(r.width),
            height: Math.round(r.height),
            visible: isVisible(v),
          };
        });
        const isComp = (el) =>
          Boolean(el && el.closest && el.closest('[data-adsos-compliance="1"], [data-adsos-badge], [data-adsos-close="1"]'));
        const complianceEls = Array.from(rootEl.querySelectorAll('[data-adsos-compliance="1"], [data-adsos-badge], [data-adsos-close="1"]'))
          .filter((ce) => isVisible(ce))
          .map((ce) => ({
            el: ce,
            text: (ce.textContent || ce.getAttribute('aria-label') || 'compliance_pill').trim().slice(0, 32),
            rect: ce.getBoundingClientRect(),
          }));
        const textParts = [];
        const textEls = [];
        const ctaEls = [];
        for (const el of [rootEl, ...Array.from(rootEl.querySelectorAll('*'))]) {
          if (!isVisible(el) || isComp(el)) continue;
          const tag = (el.tagName || '').toLowerCase();
          if (tag === 'script' || tag === 'style' || tag === 'noscript') continue;
          let directText = '';
          for (const n of el.childNodes) {
            if (n.nodeType === 3) directText += n.textContent || '';
          }
          directText = directText.trim();
          const fullText = (el.textContent || '').trim();
          const isCta =
            tag === 'button' ||
            el.getAttribute('role') === 'button' ||
            el.hasAttribute('data-adsos-cta') ||
            el.hasAttribute('data-adsos-video-cta') ||
            (tag === 'a' && fullText.length > 0 && fullText.length <= 42 && !el.querySelector('img,div,h1,h2,h3,p,article'));
          if (directText) textParts.push(directText);
          if (isCta && fullText) ctaEls.push({ el, text: fullText, rect: el.getBoundingClientRect() });
          else if (directText) textEls.push({ el, text: directText, rect: el.getBoundingClientRect() });
        }
        const overlaps = [];
        for (const t of textEls) {
          for (const c of ctaEls) {
            if (t.el === c.el || t.el.contains(c.el) || c.el.contains(t.el)) continue;
            if (rectsOverlap(t.rect, c.rect)) {
              overlaps.push({
                kind: 'text_cta',
                text: t.text.slice(0, 48),
                cta: c.text.slice(0, 32),
                textRect: { l: Math.round(t.rect.left), t: Math.round(t.rect.top), r: Math.round(t.rect.right), b: Math.round(t.rect.bottom) },
                ctaRect: { l: Math.round(c.rect.left), t: Math.round(c.rect.top), r: Math.round(c.rect.right), b: Math.round(c.rect.bottom) },
              });
            }
          }
        }
        for (const p of complianceEls) {
          for (const c of ctaEls) {
            if (p.el === c.el || p.el.contains(c.el) || c.el.contains(p.el)) continue;
            if (rectsOverlap(p.rect, c.rect)) {
              overlaps.push({
                kind: 'compliance_cta',
                pill: p.text,
                cta: c.text.slice(0, 32),
                pillRect: { l: Math.round(p.rect.left), t: Math.round(p.rect.top), r: Math.round(p.rect.right), b: Math.round(p.rect.bottom) },
                ctaRect: { l: Math.round(c.rect.left), t: Math.round(c.rect.top), r: Math.round(c.rect.right), b: Math.round(c.rect.bottom) },
              });
            }
          }
        }
        return {
          imgs,
          videos,
          visibleText: textParts.join(' '),
          ctaTexts: ctaEls.map((c) => c.text),
          ctaBoxes: ctaEls.map((c) => ({ text: c.text.slice(0, 32), rect: toPageBox(c.rect) })),
          complianceBoxes: complianceEls.map((p) => ({ text: p.text, rect: toPageBox(p.rect) })),
          overlaps,
          overflowPx: Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth),
        };
      }, fBox ? { x: fBox.x, y: fBox.y } : { x: 0, y: 0 }).catch(() => ({ imgs: [], videos: [], visibleText: '', ctaTexts: [], ctaBoxes: [], complianceBoxes: [], overlaps: [], overflowPx: 0 }));
      frameScopes.push(fsRes);
    }

    const allImgsNow = [...outerScope.imgs, ...frameScopes.flatMap((s) => s.imgs)];
    const allVidsNow = [...outerScope.videos, ...frameScopes.flatMap((s) => s.videos)];
    const imgsDone = !expectImage || (allImgsNow.length > 0 && allImgsNow.every((im) => im.complete && im.naturalWidth > 0));
    const videoDecodedNow = (v) => v.videoWidth > 0 && v.readyState >= 2 && (v.currentTime > 0 || v.ended || v.decodedFrames > 0);
    const vidsDone = !expectVideo || (allVidsNow.length > 0 && allVidsNow.some(videoDecodedNow));
    if (imgsDone && vidsDone) {
      break;
    }
    await page.waitForTimeout(120);
  }

  // Inspect chrome/compliance bar alignment & countdown alignment relative to the creative card
  chromeMetrics = await containerLoc.evaluate((root) => {
    const toBox = (el) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      if (r.width <= 0 && r.height <= 0) return null;
      return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
    };
    const creativeEl =
      root.querySelector('iframe') ||
      root.querySelector('[data-testid="adsos-inline-creative"]') ||
      root.querySelector('video') ||
      root.querySelector('[data-adsos-native="1"]') ||
      root.querySelector('[data-adsos-format]') ||
      root;
    const barEl = root.querySelector('[data-adsos-compliance="1"]');
    const closeEl = root.querySelector('[data-adsos-close="1"]');
    const countdownEl = root.querySelector('[data-adsos-countdown="1"]');
    const formatWrapper = root.querySelector('[data-adsos-format]');
    return {
      format: formatWrapper ? formatWrapper.getAttribute('data-adsos-format') : '',
      cardRect: toBox(creativeEl),
      barRect: toBox(barEl),
      closeRect: toBox(closeEl),
      countdownRect: toBox(countdownEl),
      docOverflowPx: Math.max(0, document.documentElement.scrollWidth - window.innerWidth),
      viewportW: window.innerWidth,
      viewportH: window.innerHeight,
    };
  });

  // Choose the tightest creative surface for pixel variance capture (excluding the compliance bar!)
  for (const subSel of ['iframe', '[data-testid="adsos-inline-creative"]', 'video', '[data-adsos-native="1"]', '[data-adsos-format]']) {
    const cand = containerLoc.locator(subSel).first();
    if ((await cand.count()) > 0) {
      const box = await cand.boundingBox().catch(() => null);
      if (box && box.width >= 20 && box.height >= 20) {
        creativeLoc = cand;
        break;
      }
    }
  }
  if (!creativeLoc) creativeLoc = containerLoc;

  await containerLoc.evaluate((el) => {
    try { el.scrollIntoView({ behavior: 'instant', block: 'center' }); } catch (_) {}
  }).catch(() => {});
  await creativeLoc.scrollIntoViewIfNeeded().catch(() => {});
  await page.waitForTimeout(200);
  let creativePng;
  try {
    creativePng = await creativeLoc.screenshot({ type: 'png', animations: 'disabled', timeout: 10000 });
  } catch (shotErr) {
    const fallbackBox =
      (await creativeLoc.boundingBox().catch(() => null)) ||
      (await containerLoc.boundingBox().catch(() => null));
    if (!fallbackBox || fallbackBox.width < 2 || fallbackBox.height < 2) throw shotErr;
    const vp = page.viewportSize() || { width: 1440, height: 900 };
    const cx = Math.max(0, Math.min(vp.width - 2, Math.floor(fallbackBox.x)));
    const cy = Math.max(0, Math.min(vp.height - 2, Math.floor(fallbackBox.y)));
    const cw = Math.max(2, Math.min(vp.width - cx, Math.floor(fallbackBox.width)));
    const ch = Math.max(2, Math.min(vp.height - cy, Math.floor(fallbackBox.height)));
    creativePng = await page.screenshot({
      type: 'png',
      animations: 'disabled',
      clip: { x: cx, y: cy, width: cw, height: ch },
      timeout: 10000,
    });
  }
  const pixels = analyzePngPixels(creativePng);

  const allImgs = [...outerScope.imgs, ...frameScopes.flatMap((s) => s.imgs)];
  const allVideos = [...outerScope.videos, ...frameScopes.flatMap((s) => s.videos)];
  const combinedText = [outerScope.visibleText, ...frameScopes.map((s) => s.visibleText)].join(' ').replace(/\s+/g, ' ').trim();
  const combinedCtas = [...outerScope.ctaTexts, ...frameScopes.flatMap((s) => s.ctaTexts)];
  const allOverlaps = [...outerScope.overlaps, ...frameScopes.flatMap((s) => s.overlaps)];
  // Cross-boundary check: outer compliance pill vs inner iframe CTAs
  const outerComplianceBoxes = outerScope.complianceBoxes || [];
  const innerCtaBoxes = frameScopes.flatMap((s) => s.ctaBoxes || []);
  for (const p of outerComplianceBoxes) {
    for (const c of innerCtaBoxes) {
      const a = p.rect;
      const b = c.rect;
      if (a.left + 1 < b.right && b.left + 1 < a.right && a.top + 1 < b.bottom && b.top + 1 < a.bottom) {
        allOverlaps.push({
          kind: 'outer_compliance_inner_cta',
          pill: p.text,
          cta: c.text,
          pillRect: { l: Math.round(a.left), t: Math.round(a.top), r: Math.round(a.right), b: Math.round(a.bottom) },
          ctaRect: { l: Math.round(b.left), t: Math.round(b.top), r: Math.round(b.right), b: Math.round(b.bottom) },
        });
      }
    }
  }
  const maxInnerOverflow = Math.max(0, ...frameScopes.map((s) => s.overflowPx || 0));

  const failures = [];
  if (!chromeMetrics.cardRect || chromeMetrics.cardRect.width < minWidth || chromeMetrics.cardRect.height < minHeight) {
    failures.push(`collapsed_card_rect:${JSON.stringify(chromeMetrics.cardRect)}`);
  }
  if (expectImage) {
    const validImgs = allImgs.filter((im) => im.complete && im.naturalWidth > 0 && im.naturalHeight > 0);
    const brokenImgs = allImgs.filter((im) => !im.complete || im.naturalWidth <= 0 || im.naturalHeight <= 0);
    if (validImgs.length < 1) failures.push(`no_loaded_img(found=${allImgs.length})`);
    if (brokenImgs.length > 0) failures.push(`broken_imgs:${JSON.stringify(brokenImgs.slice(0, 3))}`);
  } else {
    const brokenVisibleImgs = allImgs.filter((im) => im.visible && (!im.complete || im.naturalWidth <= 0));
    if (brokenVisibleImgs.length > 0) failures.push(`broken_visible_imgs:${JSON.stringify(brokenVisibleImgs.slice(0, 2))}`);
  }
  // Natural vs rendered aspect-ratio distortion check (reject severe stretch/squash)
  for (const im of allImgs) {
    if (!im.visible || !im.complete || im.naturalWidth <= 0 || im.naturalHeight <= 0) continue;
    if (im.width < 20 || im.height < 20) continue;
    const natRatio = im.naturalWidth / im.naturalHeight;
    const renRatio = im.width / im.height;
    const ratioDrift = Math.max(natRatio / renRatio, renRatio / natRatio);
    const fit = String(im.objectFit || 'fill').toLowerCase().trim();
    if (fit === 'contain' || fit === 'scale-down') continue;
    const maxDrift = fit === 'cover' ? 3.5 : 1.8;
    if (ratioDrift > maxDrift) {
      failures.push(
        `img_aspect_ratio_distortion(drift=${ratioDrift.toFixed(2)}x,fit=${fit},nat=${im.naturalWidth}x${im.naturalHeight},ren=${im.width}x${im.height})`,
      );
    }
  }
  if (expectVideo) {
    if (allVideos.length < 1) {
      failures.push('missing_video_element');
    } else {
      const v = allVideos[0];
      const decodedOk = v.videoWidth > 0 && v.readyState >= 2 && (v.currentTime > 0 || v.ended || v.decodedFrames > 0);
      if (!decodedOk) {
        failures.push(
          `video_frame_not_decoded(videoWidth=${v.videoWidth},readyState=${v.readyState},currentTime=${Number(v.currentTime || 0).toFixed(3)},ended=${Boolean(v.ended)},decodedFrames=${v.decodedFrames || 0})`,
        );
      }
    }
  }
  for (const needle of expectText) {
    if (needle && !combinedText.toLowerCase().includes(String(needle).toLowerCase())) {
      failures.push(`missing_text:${JSON.stringify(needle)}(got=${JSON.stringify(combinedText.slice(0, 120))})`);
    }
  }
  if (expectCta) {
    const needleLower = String(expectCta).toLowerCase();
    const ctaHit =
      combinedCtas.some((c) => c.toLowerCase().includes(needleLower)) ||
      combinedText.toLowerCase().includes(needleLower);
    if (!ctaHit) {
      failures.push(`missing_cta:${JSON.stringify(expectCta)}(ctas=${JSON.stringify(combinedCtas)})`);
    }
  }
  if (allOverlaps.length > 0) {
    failures.push(`text_cta_overlap:${JSON.stringify(allOverlaps.slice(0, 3))}`);
  }
  if (checkComplianceBar && chromeMetrics.barRect && chromeMetrics.cardRect) {
    const bar = chromeMetrics.barRect;
    const card = chromeMetrics.cardRect;
    if (bar.width > Math.max(card.width, 300) + 48) {
      failures.push(`detached_wide_compliance_bar(barW=${Math.round(bar.width)},cardW=${Math.round(card.width)})`);
    }
    if (bar.left < card.left - 32 || bar.right > card.right + 32) {
      failures.push(`misaligned_compliance_bar_x(bar=[${Math.round(bar.left)},${Math.round(bar.right)}],card=[${Math.round(card.left)},${Math.round(card.right)}])`);
    }
    const vertGap = bar.bottom < card.top ? card.top - bar.bottom : bar.top > card.bottom ? bar.top - card.bottom : 0;
    if (vertGap > 28) {
      failures.push(`detached_compliance_bar_y(gap=${Math.round(vertGap)})`);
    }
  }
  if (checkComplianceBar && chromeMetrics.countdownRect && chromeMetrics.cardRect) {
    const cd = chromeMetrics.countdownRect;
    const card = chromeMetrics.cardRect;
    const topBound = chromeMetrics.barRect ? Math.min(chromeMetrics.barRect.top, card.top) : card.top;
    if (cd.left < card.left - 32 || cd.right > card.right + 32 || cd.top < topBound - 32 || cd.bottom > card.bottom + 32) {
      failures.push(`orphaned_countdown_badge(cd=[${Math.round(cd.left)},${Math.round(cd.top)}],card=[${Math.round(card.left)},${Math.round(card.top)},${Math.round(card.right)},${Math.round(card.bottom)}])`);
    }
  }
  if (chromeMetrics.docOverflowPx > 1) {
    failures.push(`page_horizontal_overflow_px=${chromeMetrics.docOverflowPx}`);
  }
  if (maxInnerOverflow > 2) {
    failures.push(`iframe_horizontal_overflow_px=${maxInnerOverflow}`);
  }
  if (pixels.stddev <= minStddev) {
    failures.push(`blank_or_solid_creative_pixels(stddev=${pixels.stddev.toFixed(2)},meanLum=${pixels.meanLum.toFixed(1)},nonWhite=${pixels.nonWhiteRatio.toFixed(3)},nonBlack=${pixels.nonBlackRatio.toFixed(3)})`);
  }
  if (pixels.nonWhiteRatio < 0.03) {
    failures.push(`blank_white_creative(nonWhite=${pixels.nonWhiteRatio.toFixed(3)},meanLum=${pixels.meanLum.toFixed(1)})`);
  }
  if (pixels.nonBlackRatio < 0.03) {
    failures.push(`solid_black_creative(nonBlack=${pixels.nonBlackRatio.toFixed(3)},meanLum=${pixels.meanLum.toFixed(1)})`);
  }

  return {
    formatName,
    ok: failures.length === 0,
    failures,
    cardRect: chromeMetrics.cardRect ? { w: Math.round(chromeMetrics.cardRect.width), h: Math.round(chromeMetrics.cardRect.height) } : null,
    images: allImgs.length,
    videos: allVideos.length,
    overlaps: allOverlaps.length,
    pixels: {
      w: pixels.width,
      h: pixels.height,
      stddev: Number(pixels.stddev.toFixed(2)),
      meanLum: Number(pixels.meanLum.toFixed(1)),
      nonWhiteRatio: Number(pixels.nonWhiteRatio.toFixed(3)),
      nonBlackRatio: Number(pixels.nonBlackRatio.toFixed(3)),
    },
  };
}

function parseArgs(argv) {
  const out = {
    browser: 'chromium',
    channel: '',
    web24ReportOut: '',
    liveDisplayOrigin: '',
    liveProbeUrl: '',
    expectCdnOrigin: '',
    expectClickOrigin: '',
    siteId: 'site_e2e',
    zoneId: 'zone_e2e',
    vastZoneId: '',
    ssaiContentUrl: '',
    brandId: '',
    livePublisherUrl: '',
    liveDarkPublisherUrl: '',
    liveStorePublisherUrl: '',
    liveVideoPublisherUrl: '',
    liveBlockedPublisherUrl: '',
    commercialMaterialsDir: '',
    headedXvfb: false,
    screenshotsDir: '',
    videosDir: '',
    summaryOut: 'live-e2e-summary.json',
  };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--browser' && argv[i + 1]) out.browser = argv[++i].toLowerCase();
    else if (a === '--channel' && argv[i + 1]) out.channel = argv[++i].trim();
    else if (a === '--web24-report-out' && argv[i + 1]) out.web24ReportOut = argv[++i].trim();
    else if (a === '--live-display-origin' && argv[i + 1]) out.liveDisplayOrigin = argv[++i].replace(/\/+$/, '');
    else if (a === '--live-probe-url' && argv[i + 1]) out.liveProbeUrl = argv[++i].trim();
    else if (a === '--expect-cdn-origin' && argv[i + 1]) out.expectCdnOrigin = argv[++i].replace(/\/+$/, '');
    else if (a === '--expect-click-origin' && argv[i + 1]) out.expectClickOrigin = argv[++i].replace(/\/+$/, '');
    else if (a === '--site-id' && argv[i + 1]) out.siteId = argv[++i].trim();
    else if (a === '--zone-id' && argv[i + 1]) out.zoneId = argv[++i].trim();
    else if (a === '--vast-zone-id' && argv[i + 1]) out.vastZoneId = argv[++i].trim();
    else if (a === '--ssai-content-url' && argv[i + 1]) out.ssaiContentUrl = argv[++i].trim();
    else if (a === '--brand-id' && argv[i + 1]) out.brandId = argv[++i].trim();
    else if (a === '--live-publisher-url' && argv[i + 1]) out.livePublisherUrl = argv[++i].trim();
    else if (a === '--live-dark-publisher-url' && argv[i + 1]) out.liveDarkPublisherUrl = argv[++i].trim();
    else if (a === '--live-store-publisher-url' && argv[i + 1]) out.liveStorePublisherUrl = argv[++i].trim();
    else if (a === '--live-video-publisher-url' && argv[i + 1]) out.liveVideoPublisherUrl = argv[++i].trim();
    else if (a === '--live-blocked-publisher-url' && argv[i + 1]) out.liveBlockedPublisherUrl = argv[++i].trim();
    else if (a === '--commercial-materials-dir' && argv[i + 1]) out.commercialMaterialsDir = argv[++i].trim();
    else if (a === '--headed-xvfb') out.headedXvfb = true;
    else if (a === '--screenshots-dir' && argv[i + 1]) out.screenshotsDir = argv[++i].trim();
    else if (a === '--videos-dir' && argv[i + 1]) out.videosDir = argv[++i].trim();
    else if (a === '--summary-out' && argv[i + 1]) out.summaryOut = argv[++i].trim();
  }
  if (!out.commercialMaterialsDir) {
    const defaultCache = '/tmp/adsos41_commercial_materials_v2';
    if (fs.existsSync(path.join(defaultCache, 'aurora_300x250.png'))) {
      out.commercialMaterialsDir = defaultCache;
    }
  } else if (out.commercialMaterialsDir === 'none') {
    out.commercialMaterialsDir = '';
  }
  if (!out.vastZoneId) out.vastZoneId = out.zoneId;
  return out;
}

function browserLaunchOptions(args) {
  if (args.headedXvfb) {
    assert.equal(
      process.env.ADSOS_ISOLATED_XVFB,
      '1',
      '--headed-xvfb requires ADSOS_ISOLATED_XVFB=1 under an isolated Xvfb display (never open on desktop DISPLAY)',
    );
    assert.ok(
      process.env.DISPLAY && process.env.DISPLAY !== ':0' && process.env.DISPLAY !== ':0.0',
      `Refusing --headed-xvfb on real desktop DISPLAY=${process.env.DISPLAY || '(unset)'}`,
    );
    const cleanEnv = { ...process.env, XDG_SESSION_TYPE: 'x11', GDK_BACKEND: 'x11' };
    delete cleanEnv.WAYLAND_DISPLAY;
    const launchArgs = args.browser === 'chromium' ? ['--ozone-platform=x11'] : [];
    const opts = { headless: false, env: cleanEnv, args: launchArgs };
    if (args.channel) opts.channel = args.channel;
    return opts;
  }
  const opts = { headless: true };
  if (args.channel) opts.channel = args.channel;
  return opts;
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

/**
 * Direct node:http / node:https request helper that never injects browser-only
 * `Sec-Fetch-Mode: cors` headers on non-browser probes while honoring NODE_EXTRA_CA_CERTS
 * and TLS 1.3 for HTTPS.
 */
function nodeHttpRequest(method, targetUrl, reqHeaders = {}, bodyObj = undefined) {
  return new Promise((resolve, reject) => {
    const u = new URL(targetUrl);
    const isHttps = u.protocol === 'https:';
    const transport = isHttps ? https : http;
    const rawBody = bodyObj !== undefined ? (typeof bodyObj === 'string' ? bodyObj : JSON.stringify(bodyObj)) : '';
    const hdrs = {
      'User-Agent': 'AdsOS-SDK-Runner/4.1',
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
        ...(isHttps ? { minVersion: 'TLSv1.3' } : {}),
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          const normHdrs = new Map();
          const rawHdrObj = {};
          for (const [k, v] of Object.entries(res.headers || {})) {
            const val = Array.isArray(v) ? v.join(', ') : String(v || '');
            normHdrs.set(k.toLowerCase(), val);
            rawHdrObj[k.toLowerCase()] = val;
          }
          resolve({
            status: res.statusCode || 0,
            rawHeaders: rawHdrObj,
            headers: { get: (k) => normHdrs.get(String(k).toLowerCase()) || null },
            text: async () => text,
            json: async () => JSON.parse(text),
            rawText: text,
          });
        });
      },
    );
    req.on('error', reject);
    if (rawBody) req.write(rawBody);
    req.end();
  });
}

/**
 * Deterministic budget-lease warming helper for live seeded endpoints.
 * Retries transient 204 budget-warming responses up to `maxAttempts` times,
 * checks LOG-01 header allowlist on every 204, and NEVER accepts 204 as a PASS.
 */
async function requestWithBudgetWarming(fn, expectedStatus, { maxAttempts = 4, delayMs = 1200 } = {}) {
  let lastRes = null;
  let attempts = 0;
  const noFillReasonsSeen = [];
  for (let i = 0; i < maxAttempts; i++) {
    attempts++;
    lastRes = await fn(i);
    if (lastRes.status === expectedStatus) {
      return { res: lastRes, attempts, noFillReasonsSeen };
    }
    const nf = (lastRes.headers.get('x-adsos-no-fill-reason') || '').trim();
    if (nf) noFillReasonsSeen.push(nf);
    if (lastRes.status !== 204 || i === maxAttempts - 1) {
      break;
    }
    await new Promise((r) => setTimeout(r, delayMs));
  }
  return { res: lastRes, attempts, noFillReasonsSeen };
}

function createOfflineFixtureServers(commercialMaterialsDir = '') {
  const hasCommercialFile = (name) =>
    Boolean(commercialMaterialsDir && fs.existsSync(path.join(commercialMaterialsDir, name)));
  const readCommercialOrFallback = (name, fallbackBuf) =>
    hasCommercialFile(name) ? fs.readFileSync(path.join(commercialMaterialsDir, name)) : fallbackBuf;
  const commercialOrAsset = (adOrigin, name, fallbackPath) =>
    hasCommercialFile(name) ? `${adOrigin}/assets/commercial/${name}` : `${adOrigin}${fallbackPath}`;

  const recorded = {
    optionsCount: 0,
    adRequests: [],
    spcRequests: [],
    feedbacks: [],
    events: [],
    releases: [],
    prebidBids: [],
    vastRequests: [],
    vastEvents: [],
    vastEventDetails: [],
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

    if (req.method === 'GET' && pathname.startsWith('/assets/commercial/')) {
      const base = path.basename(pathname);
      if (hasCommercialFile(base)) {
        const buf = fs.readFileSync(path.join(commercialMaterialsDir, base));
        const mime = base.endsWith('.mp4') ? 'video/mp4' : base.endsWith('.webm') ? 'video/webm' : 'image/png';
        const rangeHdr = req.headers.range;
        if (rangeHdr && mime.startsWith('video/')) {
          const m = String(rangeHdr).match(/bytes=(\d+)-(\d*)/);
          const start = m ? Math.min(buf.length - 1, parseInt(m[1], 10)) : 0;
          const end = m && m[2] ? Math.min(buf.length - 1, parseInt(m[2], 10)) : buf.length - 1;
          res.writeHead(206, {
            'Content-Type': mime,
            'Accept-Ranges': 'bytes',
            'Content-Range': `bytes ${start}-${end}/${buf.length}`,
            'Content-Length': String(end - start + 1),
            'Cache-Control': 'no-store',
          });
          res.end(buf.subarray(start, end + 1));
          return;
        }
        res.writeHead(200, {
          'Content-Type': mime,
          'Accept-Ranges': 'bytes',
          'Content-Length': String(buf.length),
          'Cache-Control': 'no-store',
        });
        res.end(buf);
        return;
      }
      res.writeHead(404);
      res.end('not found');
      return;
    }

    if (req.method === 'GET' && pathname === '/assets/ad.png') {
      res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-store' });
      res.end(readCommercialOrFallback('aurora_300x250.png', BASELINE_300X250_PNG));
      return;
    }

    if (req.method === 'GET' && pathname === '/assets/baseline-300x250.png') {
      res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-store' });
      res.end(BASELINE_300X250_PNG);
      return;
    }

    const dynPngMatch = req.method === 'GET' && pathname.match(/^\/assets\/creative-(\d+)x(\d+)\.png$/);
    if (dynPngMatch) {
      const w = parseInt(dynPngMatch[1], 10);
      const h = parseInt(dynPngMatch[2], 10);
      res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-store' });
      res.end(getDeterministicPng(w, h));
      return;
    }

    if (req.method === 'GET' && (pathname === '/assets/ad.mp4' || pathname === '/assets/ad.webm')) {
      const isWebm = pathname.endsWith('.webm');
      const vidBuf = isWebm ? TINY_SMPTE_WEBM : TINY_SMPTE_MP4;
      const mime = isWebm ? 'video/webm' : 'video/mp4';
      const rangeHdr = req.headers.range;
      if (rangeHdr) {
        const m = String(rangeHdr).match(/bytes=(\d+)-(\d*)/);
        const start = m ? Math.min(vidBuf.length - 1, parseInt(m[1], 10)) : 0;
        const end = m && m[2] ? Math.min(vidBuf.length - 1, parseInt(m[2], 10)) : vidBuf.length - 1;
        res.writeHead(206, {
          'Content-Type': mime,
          'Accept-Ranges': 'bytes',
          'Content-Range': `bytes ${start}-${end}/${vidBuf.length}`,
          'Content-Length': String(end - start + 1),
          'Cache-Control': 'no-store',
        });
        res.end(vidBuf.subarray(start, end + 1));
        return;
      }
      res.writeHead(200, {
        'Content-Type': mime,
        'Accept-Ranges': 'bytes',
        'Content-Length': String(vidBuf.length),
        'Cache-Control': 'no-store',
      });
      res.end(vidBuf);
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

    if (req.method === 'GET' && pathname === '/v1/vmap') {
      recorded.vastRequests.push(`vmap:${u.search}`);
      const vmapXml = `<?xml version="1.0" encoding="UTF-8"?>
<vmap:VMAP xmlns:vmap="http://www.iab.net/videosuite/vmap" version="1.0">
  <vmap:AdBreak timeOffset="start" breakType="linear" breakId="preroll_1">
    <vmap:AdSource id="preroll_src_1" allowMultipleAds="false" followRedirects="true">
      <vmap:AdTagURI templateType="vast3"><![CDATA[${adOrigin}/v1/vast?site=site_e2e&zone=zone_fmt_vmap&placement=in_stream]]></vmap:AdTagURI>
    </vmap:AdSource>
  </vmap:AdBreak>
</vmap:VMAP>`;
      res.writeHead(200, { 'Content-Type': 'application/xml; charset=utf-8' });
      res.end(vmapXml);
      return;
    }

    if (req.method === 'GET' && pathname.startsWith('/v1/go/')) {
      const zoneSlug = pathname.slice('/v1/go/'.length);
      recorded.events.push({ event_type: 'impression', zone_id: zoneSlug, rendered: true, via: 'smartlink' });
      recorded.events.push({ event_type: 'click', zone_id: zoneSlug, via: 'smartlink' });
      res.writeHead(302, {
        Location: `${adOrigin}/smartlink-landing?zone=${encodeURIComponent(zoneSlug)}`,
        'Cache-Control': 'no-store',
      });
      res.end();
      return;
    }

    if (req.method === 'GET' && pathname === '/smartlink-landing') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!DOCTYPE html><html><body style="margin:0;padding:24px;background:linear-gradient(135deg,#0f172a,#1d4ed8);color:#f8fafc;font-family:system-ui,sans-serif">
        <div id="smartlink-landed" style="padding:20px;border:2px solid #38bdf8;border-radius:12px;background:#1e293b">
          <h1>SmartLink Destination Reached</h1><p>Zone: ${u.searchParams.get('zone') || ''}</p>
        </div></body></html>`);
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
          <Linear skipoffset="00:00:05">
            <Duration>00:00:20</Duration>
            <TrackingEvents>
              <Tracking event="start"><![CDATA[${adOrigin}/v1/vast/event?ev=start&rid=vast_e2e_1]]></Tracking>
              <Tracking event="firstQuartile"><![CDATA[${adOrigin}/v1/vast/event?ev=firstQuartile&rid=vast_e2e_1]]></Tracking>
              <Tracking event="midpoint"><![CDATA[${adOrigin}/v1/vast/event?ev=midpoint&rid=vast_e2e_1]]></Tracking>
              <Tracking event="thirdQuartile"><![CDATA[${adOrigin}/v1/vast/event?ev=thirdQuartile&rid=vast_e2e_1]]></Tracking>
              <Tracking event="complete"><![CDATA[${adOrigin}/v1/vast/event?ev=complete&rid=vast_e2e_1]]></Tracking>
              <Tracking event="skip"><![CDATA[${adOrigin}/v1/vast/event?ev=skip&rid=vast_e2e_1]]></Tracking>
            </TrackingEvents>
            <VideoClicks>
              <ClickThrough><![CDATA[${adOrigin}/v1/click?rid=vast_e2e_1&exp=1999999999&sig=sigvast&redirect=1]]></ClickThrough>
              <ClickTracking><![CDATA[${adOrigin}/v1/vast/event?ev=click&rid=vast_e2e_1]]></ClickTracking>
            </VideoClicks>
            <MediaFiles>
              <MediaFile delivery="progressive" type="video/mp4" width="160" height="90"><![CDATA[${adOrigin}/assets/ad.mp4]]></MediaFile>
              <MediaFile delivery="progressive" type="video/webm" width="160" height="90"><![CDATA[${adOrigin}/assets/ad.webm]]></MediaFile>
            </MediaFiles>
          </Linear>
          <CompanionAds>
            <Companion id="comp_e2e_1" width="300" height="250">
              <StaticResource creativeType="image/png"><![CDATA[${commercialOrAsset(adOrigin, 'aurora_300x250.png', '/assets/baseline-300x250.png')}]]></StaticResource>
              <CompanionClickThrough><![CDATA[${adOrigin}/v1/click?rid=vast_e2e_1&exp=1999999999&sig=sigvast&redirect=1]]></CompanionClickThrough>
            </Companion>
          </CompanionAds>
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
      recorded.vastEventDetails.push({
        ev: u.searchParams.get('ev') || 'unknown',
        page_visible: u.searchParams.get('page_visible'),
        query: u.search,
      });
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

      if (pathname === '/v1/spc') {
        recorded.spcRequests.push(body);
        const results = (body.slots || []).map((sl, idx) => {
          const sid = String(sl.slotId || sl.slot_id || `slot_${idx}`);
          const zid = String(sl.zoneId || sl.zone_id || `z_spc_${idx}`);
          const rid = `req_spc_${zid}_${recorded.spcRequests.length}`;
          return {
            slotId: sid,
            decision: {
              requestId: rid,
              auctionId: `auc_${rid}`,
              campaignId: `cmp_${zid}`,
              creativeId: `cre_${zid}`,
              billingModel: 'CPM',
              presentation: 'banner',
              format: '300x250',
              width: 300,
              height: 250,
              kind: 'image',
              imageUrl: commercialOrAsset(adOrigin, 'aurora_300x250.png', '/assets/baseline-300x250.png'),
              image2xUrl: commercialOrAsset(adOrigin, 'nova_300x250.png', '/assets/creative-600x500.png'),
              sandbox: true,
              landingUrl: 'https://advertiser.example.test/landing',
              resolvedLandingUrl: 'https://advertiser.example.test/landing',
              clickId: `clk_${rid}`,
              viewAnchorToken: `vas_seed_${rid}`,
              compliance: {
                matched_packs: ['EU_GDPR_DSA_AI'],
                ad_label_required: true,
                ad_label_text: 'Ad',
                one_click_close_required: false,
              },
              trackers: {
                impression: `${adOrigin}/v1/imp?rid=${encodeURIComponent(rid)}&exp=1999999999&sig=sigimp`,
                viewability: `${adOrigin}/v1/view?rid=${encodeURIComponent(rid)}&exp=1999999999&sig=sigview`,
                click: `${adOrigin}/v1/click?rid=${encodeURIComponent(rid)}&exp=1999999999&sig=sigclk`,
              },
            },
          };
        });
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, results }));
        return;
      }

      if (pathname === '/v1/public/ad-feedback') {
        recorded.feedbacks.push(body);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end('{"ok":true}');
        return;
      }

      if (pathname === '/v1/ad/request') {
        recorded.adRequests.push(body);
        const rid = body.requestId || `req_${recorded.adRequests.length}`;
        const z = String(body.zoneId || '');
        const isBroken = z === 'zone_broken_img';
        const isBaseline = z === 'zone_pixel_baseline';
        const isSticky = z === 'zone_sticky_resp' || z === 'zone_fmt_sticky_bar' || body.presentation === 'sticky_bar';
        const clickHref = `${adOrigin}/v1/click?rid=${encodeURIComponent(rid)}&exp=1999999999&sig=sigclk&redirect=1`;
        const defaultCompliance = isBaseline
          ? {
              matched_packs: [],
              ad_label_required: false,
              one_click_close_required: false,
              why_this_ad_required: false,
            }
          : {
              matched_packs: ['EU_GDPR_DSA_AI'],
              ad_label_required: true,
              ad_label_text: 'Sponsored',
              one_click_close_required: true,
              why_this_ad_required: true,
              why_this_ad_url: 'https://dsa.example.test/why',
            };
        const baseTrackers = {
          impression: `${adOrigin}/v1/imp?rid=${encodeURIComponent(rid)}&exp=1999999999&sig=sigimp`,
          viewability: `${adOrigin}/v1/view?rid=${encodeURIComponent(rid)}&exp=1999999999&sig=sigview`,
          click: `${adOrigin}/v1/click?rid=${encodeURIComponent(rid)}&exp=1999999999&sig=sigclk`,
        };
        const ua = String(req.headers['user-agent'] || '');
        const preferMp4 = /Safari/i.test(ua) && !/Chrome|Chromium|Firefox/i.test(ua);
        const vidUrl = `${adOrigin}/assets/${preferMp4 ? 'ad.mp4' : 'ad.webm'}`;

        let fmtDecision = null;
        if (z === 'zone_fmt_leaderboard') {
          fmtDecision = {
            presentation: 'banner',
            format: '728x90',
            width: 728,
            height: 90,
            kind: 'image',
            imageUrl: commercialOrAsset(adOrigin, 'nimbus_728x90.png', '/assets/creative-728x90.png'),
            image2xUrl: commercialOrAsset(adOrigin, 'nimbus_728x90.png', '/assets/creative-1456x180.png'),
            title: 'NimbusDB Leaderboard 728x90',
            cta: 'Deploy Free',
            sandbox: true,
          };
        } else if (z === 'zone_fmt_skyscraper') {
          fmtDecision = {
            presentation: 'banner',
            format: '160x600',
            width: 160,
            height: 600,
            kind: 'image',
            imageUrl: commercialOrAsset(adOrigin, 'aurora_160x600.png', '/assets/creative-160x600.png'),
            title: 'Aurora Skyscraper 160x600',
            cta: 'Shop Now',
            sandbox: true,
          };
        } else if (z === 'zone_fmt_native_widget') {
          fmtDecision = {
            presentation: 'native_widget',
            format: 'native',
            width: 300,
            height: 220,
            kind: 'native_assets',
            imageUrl: commercialOrAsset(adOrigin, 'aurora_hero_1200x628.png', '/assets/creative-600x338.png'),
            iconUrl: commercialOrAsset(adOrigin, 'nimbus_icon_128.png', '/assets/creative-64x64.png'),
            sponsor: 'Aurora Audio',
            title: 'Why Studio Engineers Switched to Aurora ANC Pro',
            body: '45dB adaptive noise cancellation and 48-hour battery life.',
            cta: 'Claim 20% Off',
            sandbox: true,
          };
        } else if (z === 'zone_fmt_native_dark') {
          fmtDecision = {
            presentation: 'native_content',
            format: 'native',
            width: 300,
            height: 220,
            kind: 'native_assets',
            imageUrl: commercialOrAsset(adOrigin, 'aurora_hero_1200x628.png', '/assets/creative-600x338.png'),
            iconUrl: commercialOrAsset(adOrigin, 'nimbus_icon_128.png', '/assets/creative-64x64.png'),
            sponsor: 'NimbusDB',
            title: 'Zero-Downtime Global Serverless Postgres for AI Apps',
            body: 'Sub-5ms reads, automatic failover, and branch-per-PR workflows.',
            cta: 'Deploy Free',
            sandbox: true,
          };
        } else if (z === 'zone_fmt_dpa') {
          const skuImg1 = commercialOrAsset(adOrigin, 'dpa_SKU-AUR-ANC1.png', '/assets/creative-200x150.png');
          const skuImg2 = commercialOrAsset(adOrigin, 'dpa_SKU-AUR-BUDS2.png', '/assets/creative-200x150.png');
          const skuImg3 = commercialOrAsset(adOrigin, 'dpa_SKU-AUR-DAC3.png', '/assets/creative-200x150.png');
          fmtDecision = {
            presentation: 'dpa',
            format: 'dpa',
            width: 460,
            height: 290,
            kind: 'dpa',
            title: 'Aurora Audio DPA Catalog',
            cta: 'View Product',
            products: [
              { sku: 'SKU-AUR-ANC1', title: 'Aurora ANC Pro', priceMicros: 199000000, originalPriceMicros: 249000000, imageUrl: skuImg1, landingUrl: 'https://advertiser.example.test/p/anc-1' },
              { sku: 'SKU-AUR-BUDS2', title: 'Aurora Buds 2', priceMicros: 149000000, originalPriceMicros: 179000000, imageUrl: skuImg2, landingUrl: 'https://advertiser.example.test/p/buds-2' },
              { sku: 'SKU-AUR-DAC3', title: 'Aurora DAC 3', priceMicros: 99000000, imageUrl: skuImg3, landingUrl: 'https://advertiser.example.test/p/dac-3' },
              { sku: 'SKU-AUR-AMP4', title: 'Aurora Amp 4', priceMicros: 299000000, originalPriceMicros: 349000000, imageUrl: skuImg1, landingUrl: 'https://advertiser.example.test/p/amp-4' },
            ],
            sandbox: true,
          };
        } else if (z === 'zone_fmt_html5') {
          fmtDecision = {
            presentation: 'inline',
            format: '300x250',
            width: 300,
            height: 250,
            kind: 'html5',
            title: 'Studio ANC Pro',
            cta: 'Shop Aurora Flagship',
            html: `<div style="width:300px;height:250px;box-sizing:border-box;padding:16px;background:linear-gradient(135deg,#0f172a,#1d4ed8);color:#fff;font-family:system-ui,sans-serif;display:flex;flex-direction:column;justify-content:space-between">
              <div style="display:flex;justify-content:space-between;align-items:center"><span style="font-size:11px;font-weight:700;background:#0284c7;padding:3px 8px;border-radius:99px">AURORA AUDIO PRO</span><span style="font-size:18px;font-weight:800;color:#facc15">$249</span></div>
              <div><div style="font-size:20px;font-weight:800;line-height:1.2">Studio ANC Pro</div><div style="font-size:12px;color:#cbd5e1;margin-top:6px">45dB Adaptive Noise Cancellation</div></div>
              <a data-adsos-cta="1" href="${clickHref}" target="_blank" rel="noopener noreferrer" style="display:inline-block;text-align:center;padding:10px 14px;border-radius:8px;background:#facc15;color:#0f172a;font-weight:700;font-size:13px;text-decoration:none">Shop Aurora Flagship</a>
            </div>`,
            sandbox: true,
          };
        } else if (z === 'zone_fmt_out_stream') {
          fmtDecision = {
            presentation: 'out_stream',
            format: 'video',
            width: 640,
            height: 360,
            kind: 'video',
            videoUrl: preferMp4 ? commercialOrAsset(adOrigin, 'aurora_audio_commercial_720p.mp4', '/assets/ad.mp4') : vidUrl,
            imageUrl: commercialOrAsset(adOrigin, 'aurora_audio_poster_720p.png', '/assets/creative-640x360.png'),
            title: 'Aurora ANC Pro Studio Film',
            cta: 'Shop Flagship',
            sandbox: true,
          };
        } else if (z === 'zone_fmt_sticky_bar') {
          fmtDecision = {
            presentation: 'sticky_bar',
            format: '320x50',
            width: 320,
            height: 50,
            kind: 'image',
            imageUrl: commercialOrAsset(adOrigin, 'nova_320x50.png', '/assets/creative-320x50.png'),
            title: 'Nova Odyssey Season 4',
            cta: 'Play Free',
            sandbox: true,
          };
        } else if (z === 'zone_fmt_interstitial') {
          fmtDecision = {
            presentation: 'interstitial',
            format: '320x480',
            width: 320,
            height: 480,
            kind: 'image',
            imageUrl: commercialOrAsset(adOrigin, 'nova_320x480.png', '/assets/creative-320x480.png'),
            title: 'Nova Odyssey Launch',
            cta: 'Claim 500 Gems',
            sandbox: true,
          };
        } else if (z === 'zone_fmt_interstitial_countdown') {
          fmtDecision = {
            presentation: 'interstitial_countdown',
            format: '320x480',
            width: 320,
            height: 480,
            kind: 'image',
            imageUrl: commercialOrAsset(adOrigin, 'nova_320x480.png', '/assets/creative-320x480.png'),
            title: 'Nova Countdown Offer',
            cta: 'Unlock Bonus',
            sandbox: true,
          };
        } else if (z === 'zone_fmt_in_page_push') {
          fmtDecision = {
            presentation: 'in_page_push',
            format: '320x100',
            width: 320,
            height: 100,
            kind: 'native_assets',
            imageUrl: commercialOrAsset(adOrigin, 'icon_nimbus.png', '/assets/creative-64x64.png'),
            title: 'NIMBUSDB · Zero-Latency Serverless Postgres',
            body: '99.99% SLA · Auto-Scale Global Replicas',
            cta: 'Try Now',
            sandbox: true,
          };
        } else if (z === 'zone_fmt_rewarded_card') {
          fmtDecision = {
            presentation: 'rewarded_card',
            format: '320x480',
            width: 320,
            height: 480,
            kind: 'image',
            imageUrl: commercialOrAsset(adOrigin, 'nova_320x480.png', '/assets/creative-320x480.png'),
            title: 'NOVA ODYSSEY RPG',
            body: 'Awaken The Realm · 500 Free Gems',
            cta: 'Download Now',
            rewardPolicy: { rewardItem: 'Gems', rewardAmount: 500, verifyMode: 'client_timer' },
            sandbox: true,
          };
        } else if (z === 'zone_wave2_custom_green') {
          fmtDecision = {
            presentation: 'native_widget',
            format: 'native',
            width: 300,
            height: 220,
            kind: 'native_assets',
            imageUrl: commercialOrAsset(adOrigin, 'aurora_hero_1200x628.png', '/assets/creative-600x338.png'),
            iconUrl: commercialOrAsset(adOrigin, 'nimbus_icon_128.png', '/assets/creative-64x64.png'),
            sponsor: 'EcoCloud',
            title: 'Publisher Custom Green Theme Native',
            body: 'Honors publisher zoneControls themeMode=custom colors, borderRadiusPx=16, and promoCode badge.',
            cta: 'Try Green',
            promoCode: 'GREEN50',
            zoneControls: {
              themeMode: 'custom',
              bgColor: '#ecfdf5',
              textColor: '#064e3b',
              accentColor: '#059669',
              borderRadiusPx: 16,
            },
            sandbox: true,
          };
        } else if (z === 'zone_fmt_336x280') {
          fmtDecision = {
            presentation: 'banner',
            format: '336x280',
            width: 336,
            height: 280,
            kind: 'image',
            imageUrl: `${adOrigin}/assets/creative-336x280.png`,
            title: 'Aurora Large Rectangle 336x280',
            cta: 'Learn More',
            sandbox: true,
          };
        } else if (z === 'zone_fmt_970x250') {
          fmtDecision = {
            presentation: 'banner',
            format: '970x250',
            width: 970,
            height: 250,
            kind: 'image',
            imageUrl: `${adOrigin}/assets/creative-970x250.png`,
            title: 'Aurora Billboard 970x250',
            cta: 'Explore Now',
            sandbox: true,
          };
        } else if (z === 'zone_fmt_970x90') {
          fmtDecision = {
            presentation: 'banner',
            format: '970x90',
            width: 970,
            height: 90,
            kind: 'image',
            imageUrl: `${adOrigin}/assets/creative-970x90.png`,
            title: 'NimbusDB Super Leaderboard 970x90',
            cta: 'Deploy Free',
            sandbox: true,
          };
        } else if (z === 'zone_fmt_320x50') {
          fmtDecision = {
            presentation: 'banner',
            format: '320x50',
            width: 320,
            height: 50,
            kind: 'image',
            imageUrl: commercialOrAsset(adOrigin, 'nova_320x50.png', '/assets/creative-320x50.png'),
            title: 'Nova Mobile Banner 320x50',
            cta: 'Install',
            sandbox: true,
          };
        } else if (z === 'zone_fmt_320x100') {
          fmtDecision = {
            presentation: 'banner',
            format: '320x100',
            width: 320,
            height: 100,
            kind: 'image',
            imageUrl: `${adOrigin}/assets/creative-320x100.png`,
            title: 'Nova Large Mobile Banner 320x100',
            cta: 'Play Free',
            sandbox: true,
          };
        } else if (z === 'zone_fmt_300x600') {
          fmtDecision = {
            presentation: 'banner',
            format: '300x600',
            width: 300,
            height: 600,
            kind: 'image',
            imageUrl: `${adOrigin}/assets/creative-300x600.png`,
            title: 'Aurora Half Page 300x600',
            cta: 'Shop Now',
            sandbox: true,
          };
        } else if (z === 'zone_fmt_anchor') {
          fmtDecision = {
            presentation: 'anchor',
            format: 'anchor',
            width: 320,
            height: 50,
            kind: 'image',
            imageUrl: commercialOrAsset(adOrigin, 'nova_320x50.png', '/assets/creative-320x50.png'),
            title: 'Aurora Anchor Bar',
            cta: 'Open Offer',
            sandbox: true,
          };
        } else if (z === 'zone_fmt_popunder') {
          fmtDecision = {
            presentation: 'popunder',
            format: 'popunder',
            width: 300,
            height: 250,
            kind: 'image',
            imageUrl: commercialOrAsset(adOrigin, 'aurora_300x250.png', '/assets/baseline-300x250.png'),
            title: 'Aurora Popunder Offer',
            cta: 'Claim Offer',
            sandbox: true,
          };
        } else if (z === 'zone_fmt_parallax') {
          fmtDecision = {
            presentation: 'parallax',
            format: 'parallax',
            width: 320,
            height: 280,
            kind: 'image',
            imageUrl: `${adOrigin}/assets/creative-320x280.png`,
            title: 'Aurora Parallax Reveal',
            cta: 'Discover',
            sandbox: true,
          };
        } else if (z === 'zone_fmt_interscroller') {
          fmtDecision = {
            presentation: 'interscroller',
            format: 'interscroller',
            width: 320,
            height: 280,
            kind: 'image',
            imageUrl: `${adOrigin}/assets/creative-320x280.png`,
            title: 'Aurora Interscroller',
            cta: 'Learn More',
            sandbox: true,
          };
        } else if (z === 'zone_fmt_expandable') {
          fmtDecision = {
            presentation: 'expandable',
            format: 'expandable',
            width: 320,
            height: 120,
            kind: 'image',
            imageUrl: `${adOrigin}/assets/creative-320x120.png`,
            title: 'Aurora Expandable Unit',
            cta: 'Expand',
            sandbox: true,
          };
        } else if (z === 'zone_fmt_carousel') {
          const skuImg1 = commercialOrAsset(adOrigin, 'dpa_SKU-AUR-ANC1.png', '/assets/creative-200x150.png');
          const skuImg2 = commercialOrAsset(adOrigin, 'dpa_SKU-AUR-BUDS2.png', '/assets/creative-200x150.png');
          fmtDecision = {
            presentation: 'carousel',
            format: 'carousel',
            width: 460,
            height: 260,
            kind: 'dpa',
            title: 'Aurora Carousel Showcase',
            cta: 'Shop Now',
            products: [
              { sku: 'SKU-CAR-1', title: 'Aurora ANC Pro', priceMicros: 199000000, imageUrl: skuImg1, landingUrl: 'https://advertiser.example.test/p/car-1' },
              { sku: 'SKU-CAR-2', title: 'Aurora Buds 2', priceMicros: 149000000, imageUrl: skuImg2, landingUrl: 'https://advertiser.example.test/p/car-2' },
            ],
            sandbox: true,
          };
        } else if (z === 'zone_fmt_skin_wallpaper') {
          fmtDecision = {
            presentation: 'skin_wallpaper',
            format: 'skin_wallpaper',
            width: 640,
            height: 240,
            kind: 'image',
            imageUrl: `${adOrigin}/assets/creative-640x240.png`,
            title: 'Aurora Branded Wallpaper',
            cta: 'Visit Brand',
            sandbox: true,
          };
        } else if (z === 'zone_wave2_max_cap') {
          fmtDecision = {
            presentation: 'banner',
            format: '300x250',
            width: 300,
            height: 250,
            kind: 'image',
            imageUrl: commercialOrAsset(adOrigin, 'aurora_300x250.png', '/assets/baseline-300x250.png'),
            zoneControls: { maxAdsPerPage: 2 },
            sandbox: true,
          };
        }

        const imgUrl = isBroken
          ? `${adOrigin}/assets/broken.png`
          : isBaseline
            ? `${adOrigin}/assets/baseline-300x250.png`
            : commercialOrAsset(adOrigin, 'aurora_300x250.png', '/assets/baseline-300x250.png');
        const html = isBroken
          ? `<img src="${imgUrl}" width="300" height="250" alt="Broken Test"/>`
          : isBaseline
            ? `<style>html,body{margin:0;padding:0;overflow:hidden;background:#0f172a}</style><img src="${imgUrl}" width="300" height="250" alt="Baseline" style="display:block;width:300px;height:250px;margin:0;border:0"/>`
            : `<a id="creative-cta" href="${clickHref}" target="_blank" rel="noopener noreferrer" style="display:block;width:300px;height:250px;background:#0f172a;color:#fff;text-decoration:none"><img src="${imgUrl}" width="300" height="250" alt="AdsOS Test" style="display:block;width:300px;height:250px"/></a>`;
        const decision = fmtDecision
          ? {
              requestId: rid,
              auctionId: `auc_${rid}`,
              campaignId: 'cmp_e2e',
              creativeId: `cre_${z}`,
              billingModel: 'CPM',
              landingUrl: 'https://advertiser.example.test/landing',
              resolvedLandingUrl: 'https://advertiser.example.test/landing',
              clickId: `clk_${rid}`,
              viewAnchorToken: `vas_seed_${rid}`,
              compliance: defaultCompliance,
              trackers: baseTrackers,
              ...fmtDecision,
            }
          : {
              requestId: rid,
              auctionId: `auc_${rid}`,
              campaignId: 'cmp_e2e',
              creativeId: isBroken ? 'cre_broken' : 'cre_e2e',
              billingModel: 'CPM',
              presentation: isSticky ? 'sticky_bar' : 'inline',
              format: isSticky ? 'sticky_bar' : '300x250',
              width: isSticky ? 320 : 300,
              height: isSticky ? 60 : 250,
              kind: isBroken ? 'image' : 'html',
              html,
              imageUrl: imgUrl,
              sandbox: !isBroken,
              landingUrl: 'https://advertiser.example.test/landing',
              resolvedLandingUrl: 'https://advertiser.example.test/landing',
              clickId: `clk_${rid}`,
              viewAnchorToken: `vas_seed_${rid}`,
              compliance: defaultCompliance,
              trackers: baseTrackers,
            };
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, requestId: rid, decision }));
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

    if (u.pathname === '/universal-head.html') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>Universal Head Loader Test (Ghost/Discuz Pattern)</title>
        <script async src="${adOrigin}/sdk/adsos4-universal.js" data-site="site_e2e" data-zone="zone_univ_head" data-cmp="auto" data-locale="en"></script>
      </head><body style="margin:0;padding:16px">
        <div id="univ-head-slot" data-adsos-zone="zone_univ_head" style="width:300px;height:250px;"></div>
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

    if (u.pathname === '/responsive.html') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!DOCTYPE html><html><head><meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>Responsive Multi-Viewport Test</title>
        <style>
          html, body { margin: 0; padding: 0; max-width: 100%; overflow-x: clip; background: #f8fafc; color: #0f172a; }
          main { max-width: 100%; padding: 12px; box-sizing: border-box; }
          #slot-resp { width: 300px; max-width: 100%; height: 250px; position: relative; }
          #slot-sticky { max-width: 100%; position: relative; }
        </style>
        <script src="${adOrigin}/sdk/adsos.js"></script>
      </head><body>
        <main>
          <div id="slot-resp"></div>
          <div id="slot-sticky"></div>
        </main>
      </body></html>`);
      return;
    }

    if (u.pathname === '/dark.html') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!DOCTYPE html><html><head><meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>Dark Mode Visual Test</title>
        <style>
          html, body { margin: 0; padding: 0; background: #ffffff; color: #0f172a; min-height: 100vh; }
          @media (prefers-color-scheme: dark) {
            html, body { background: #0b1120; color: #f8fafc; }
          }
          #slot-dark { width: 300px; height: 250px; margin: 40px 0 0 40px; position: relative; }
        </style>
        <script src="${adOrigin}/sdk/adsos.js"></script>
        <script src="${adOrigin}/sdk/adsos-cmp.js"></script>
      </head><body>
        <div id="slot-dark"></div>
      </body></html>`);
      return;
    }

    if (u.pathname === '/rtl.html') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>RTL Layout Test</title>
        <style>
          html, body { margin: 0; padding: 0; max-width: 100%; overflow-x: clip; background: #ffffff; color: #0f172a; }
          main { padding: 12px; box-sizing: border-box; }
          #slot-rtl { width: 300px; max-width: 100%; height: 250px; position: relative; }
        </style>
        <script src="${adOrigin}/sdk/adsos.js"></script>
        <script src="${adOrigin}/sdk/adsos-cmp.js"></script>
      </head><body>
        <main>
          <div id="slot-rtl"></div>
        </main>
      </body></html>`);
      return;
    }

    if (u.pathname === '/formats.html') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!DOCTYPE html><html><head><meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>AdsOS All-Formats Rendered Content & Layout Verification</title>
        <style>
          html, body { margin: 0; padding: 16px; background: #f8fafc; color: #0f172a; font-family: system-ui, sans-serif; }
          .slot-box { margin: 16px 0; position: relative; }
        </style>
        <script src="${adOrigin}/sdk/adsos.js"></script>
      </head><body>
        <div id="fmt-host" class="slot-box"></div>
      </body></html>`);
      return;
    }

    if (u.pathname === '/vast-visual.html') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!DOCTYPE html><html><head><meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>AdsOS VAST Visual Verification</title>
        <style>
          html, body { margin: 0; padding: 16px; background: #f8fafc; color: #0f172a; }
        </style>
        <script src="${adOrigin}/sdk/adsos-vast.js"></script>
      </head><body>
        <div style="display:flex;gap:16px;align-items:flex-start">
          <div id="fmt-vast-host" style="width:480px;height:270px;position:relative;overflow:hidden;border-radius:10px;background:#0f172a">
            <video id="fmt-vast-video" width="480" height="270" muted playsinline preload="auto" poster="${adOrigin}/assets/creative-480x270.png" style="display:block;width:480px;height:270px;background:#000"></video>
          </div>
          <div id="fmt-vast-companion" style="width:300px;height:250px"></div>
        </div>
      </body></html>`);
      return;
    }

    if (u.pathname === '/revive-spc.html') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!DOCTYPE html><html><head><meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>AdsOS Revive Declarative Auto-SPC Verification</title>
        <style>
          html, body { margin: 0; padding: 16px; background: #f8fafc; color: #0f172a; }
          .spc-row { display: flex; gap: 16px; flex-wrap: wrap; }
        </style>
        <script src="${adOrigin}/sdk/adsos.js"></script>
      </head><body>
        <div class="spc-row">
          <ins id="slot-ins-1" class="adsos-slot" data-adsos-site="site_e2e" data-adsos-zone="z_ins_1" data-adsos-endpoint="${adOrigin}"></ins>
          <ins id="slot-ins-2" class="adsos-slot" data-adsos-site="site_e2e" data-revive-zoneid="z_ins_2" data-adsos-endpoint="${adOrigin}"></ins>
        </div>
      </body></html>`);
      return;
    }

    if (u.pathname === '/pixel-baseline.html') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!DOCTYPE html><html><head><meta charset="utf-8">
        <title>Deterministic Pixel Baseline Test</title>
        <style>
          html, body { margin: 0; padding: 0; background: #0f172a; overflow: hidden; }
          #slot-baseline { width: 300px; height: 250px; margin: 0; padding: 0; position: relative; line-height: 0; }
          #slot-baseline iframe { display: block; border: 0; margin: 0; padding: 0; width: 300px; height: 250px; }
        </style>
        <script src="${adOrigin}/sdk/adsos.js"></script>
      </head><body>
        <div id="slot-baseline"></div>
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

async function runOfflineVisualMatrixChecks(browser, args, pubOrigin, adOrigin, recorded) {
  // 8. Multi-viewport responsive check: 1440x900, 768x1024, 375x812
  const viewports = [
    { name: 'desktop', width: 1440, height: 900 },
    { name: 'tablet', width: 768, height: 1024 },
    { name: 'mobile', width: 375, height: 812 },
  ];
  for (const vp of viewports) {
    const ctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, deviceScaleFactor: 1 });
    const p = await ctx.newPage();
    const errs = [];
    p.on('pageerror', (e) => errs.push(String(e)));
    try {
      await p.goto(`${pubOrigin}/responsive.html`, { waitUntil: 'networkidle' });
      const res = await p.evaluate(async (ep) => {
        const slotResp = document.getElementById('slot-resp');
        const slotSticky = document.getElementById('slot-sticky');
        await window.AdsOS.init({ endpoint: ep, siteId: 'site_e2e', zoneId: 'zone_resp', slot: slotResp });
        await window.AdsOS.init({ endpoint: ep, siteId: 'site_e2e', zoneId: 'zone_sticky_resp', slot: slotSticky });
        const deadline = Date.now() + 1500;
        while (Date.now() < deadline) {
          const hasClose = Boolean(slotResp.querySelector('[data-adsos-close="1"]') || document.querySelector('[data-adsos-close="1"]'));
          const hasSticky = Boolean(slotSticky.querySelector('iframe'));
          const hasMain = Boolean(slotResp.querySelector('iframe'));
          if (hasClose && hasSticky && hasMain) break;
          await new Promise((r) => setTimeout(r, 50));
        }
        await new Promise((r) => setTimeout(r, 100));
        const iframe = slotResp.querySelector('iframe');
        const ir = iframe ? iframe.getBoundingClientRect() : null;
        const closeBtn = slotResp.querySelector('[data-adsos-close="1"]') || document.querySelector('[data-adsos-close="1"]');
        const cr = closeBtn ? closeBtn.getBoundingClientRect() : null;
        const stickyFrame = slotSticky.querySelector('iframe');
        const sr = stickyFrame ? stickyFrame.getBoundingClientRect() : null;
        return {
          scrollWidth: document.documentElement.scrollWidth,
          innerWidth: window.innerWidth,
          iframeRect: ir ? { left: ir.left, right: ir.right, width: ir.width, height: ir.height } : null,
          stickyRect: sr ? { left: sr.left, right: sr.right, width: sr.width, height: sr.height } : null,
          closeRect: cr ? { left: cr.left, right: cr.right, width: cr.width, height: cr.height } : null,
        };
      }, adOrigin);
      assert.equal(errs.length, 0, `[${vp.name}] page errors: ${errs.join('; ')}`);
      assert.ok(res.scrollWidth <= vp.width, `[${vp.name}] horizontal overflow: scrollWidth=${res.scrollWidth} > ${vp.width}`);
      assert.ok(res.iframeRect && res.iframeRect.width >= 295 && res.iframeRect.height >= 245, `[${vp.name}] banner iframe collapsed: ${JSON.stringify(res.iframeRect)}`);
      assert.ok(res.iframeRect.right <= vp.width + 1, `[${vp.name}] banner iframe clipped viewport right: ${JSON.stringify(res.iframeRect)}`);
      assert.ok(res.stickyRect && res.stickyRect.height > 0 && res.stickyRect.height <= 120 && res.stickyRect.right <= vp.width + 1, `[${vp.name}] sticky bar out of bounds: ${JSON.stringify(res.stickyRect)}`);
      assert.ok(res.closeRect && res.closeRect.width > 0 && res.closeRect.right <= vp.width + 1, `[${vp.name}] close button missing or clipped: ${JSON.stringify(res.closeRect)}`);
    } finally {
      await ctx.close();
    }
  }
  console.log(`[PASS] [${args.browser}] Multi-viewport responsive checks (1440x900, 768x1024, 375x812)`);

  // 9. Dark-mode (colorScheme: 'dark') check with pixel luminance verification
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, colorScheme: 'dark', deviceScaleFactor: 1 });
    const p = await ctx.newPage();
    const errs = [];
    p.on('pageerror', (e) => errs.push(String(e)));
    try {
      await p.goto(`${pubOrigin}/dark.html`, { waitUntil: 'networkidle' });
      const darkState = await p.evaluate(async (ep) => {
        const slot = document.getElementById('slot-dark');
        await window.AdsOS.init({ endpoint: ep, siteId: 'site_e2e', zoneId: 'zone_dark', slot });
        const iframe = slot.querySelector('iframe');
        const ir = iframe ? iframe.getBoundingClientRect() : null;
        return {
          prefersDark: window.matchMedia('(prefers-color-scheme: dark)').matches,
          bodyBg: getComputedStyle(document.body).backgroundColor,
          iframeRect: ir ? { width: ir.width, height: ir.height } : null,
        };
      }, adOrigin);
      assert.equal(errs.length, 0, `[dark-mode] page errors: ${errs.join('; ')}`);
      assert.equal(darkState.prefersDark, true, 'prefers-color-scheme: dark must match');
      assert.ok(darkState.iframeRect && darkState.iframeRect.width >= 295 && darkState.iframeRect.height >= 245, 'dark-mode SafeFrame must render');
      const darkPng = await p.screenshot({ type: 'png' });
      const decodedDark = decodePngToRgba(darkPng);
      // Sample top-right dark canvas background (x: 900..1200, y: 20..120) -> must be dark (#0b1120 luminance ~16)
      const bgLum = meanRegionLuminance(decodedDark.rgba, decodedDark.width, { x0: 900, y0: 20, x1: 1200, y1: 120 });
      assert.ok(bgLum < 45, `dark-mode background luminance too bright: ${bgLum.toFixed(1)}`);

      // Also verify CMP modal opens cleanly in dark mode
      const cmpDarkOk = await p.evaluate((ep) => {
        window.AdsosCMP.init({ endpoint: ep, siteId: 'site_e2e', zoneId: 'zone_dark', region: 'GDPR', locale: 'en', autoOpen: false });
        window.AdsosCMP.open({ locale: 'en' });
        const card = document.getElementById('adsos4-cmp-card');
        const r = card ? card.getBoundingClientRect() : null;
        return Boolean(r && r.width > 200 && r.height > 100);
      }, adOrigin);
      assert.equal(cmpDarkOk, true, 'CMP dialog must render cleanly under dark mode');
    } finally {
      await ctx.close();
    }
    console.log(`[PASS] [${args.browser}] Dark-mode (prefers-color-scheme: dark) SafeFrame + CMP + luminance check`);
  }

  // 10. RTL (dir="rtl") check across desktop & mobile viewports
  for (const vp of [{ name: 'rtl-desktop', width: 1280, height: 900 }, { name: 'rtl-mobile', width: 375, height: 812 }]) {
    const ctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, deviceScaleFactor: 1 });
    const p = await ctx.newPage();
    const errs = [];
    p.on('pageerror', (e) => errs.push(String(e)));
    try {
      await p.goto(`${pubOrigin}/rtl.html`, { waitUntil: 'networkidle' });
      const rtlRes = await p.evaluate(async (ep) => {
        const slot = document.getElementById('slot-rtl');
        await window.AdsOS.init({ endpoint: ep, siteId: 'site_e2e', zoneId: 'zone_rtl', slot });
        await new Promise((r) => setTimeout(r, 120));
        const iframe = slot.querySelector('iframe');
        const ir = iframe ? iframe.getBoundingClientRect() : null;
        const closeBtn = slot.querySelector('[data-adsos-close="1"]');
        const cr = closeBtn ? closeBtn.getBoundingClientRect() : null;
        return {
          dir: getComputedStyle(document.documentElement).direction,
          scrollWidth: document.documentElement.scrollWidth,
          iframeRect: ir ? { left: ir.left, right: ir.right, width: ir.width, height: ir.height } : null,
          closeRect: cr ? { left: cr.left, right: cr.right, width: cr.width, height: cr.height } : null,
        };
      }, adOrigin);
      assert.equal(errs.length, 0, `[${vp.name}] page errors: ${errs.join('; ')}`);
      assert.equal(rtlRes.dir, 'rtl', `[${vp.name}] computed direction must be rtl`);
      assert.ok(rtlRes.scrollWidth <= vp.width, `[${vp.name}] RTL horizontal overflow: ${rtlRes.scrollWidth} > ${vp.width}`);
      assert.ok(
        rtlRes.iframeRect && rtlRes.iframeRect.left >= -1 && rtlRes.iframeRect.right <= vp.width + 1 && rtlRes.iframeRect.width >= 295,
        `[${vp.name}] RTL SafeFrame out of bounds: ${JSON.stringify(rtlRes.iframeRect)}`,
      );
      assert.ok(
        rtlRes.closeRect && rtlRes.closeRect.left >= -1 && rtlRes.closeRect.right <= vp.width + 1,
        `[${vp.name}] RTL close button out of bounds: ${JSON.stringify(rtlRes.closeRect)}`,
      );
    } finally {
      await ctx.close();
    }
  }
  console.log(`[PASS] [${args.browser}] RTL (dir="rtl") layout & control bounds checks (desktop + mobile)`);

  // 11. Deterministic PNG pixel-buffer baseline comparison (zero external network dependency)
  {
    const ctx = await browser.newContext({ viewport: { width: 640, height: 480 }, deviceScaleFactor: 1 });
    const p = await ctx.newPage();
    try {
      const captureBaselineFrame = async () => {
        await p.goto(`${pubOrigin}/pixel-baseline.html`, { waitUntil: 'networkidle' });
        await p.evaluate(async (ep) => {
          const slot = document.getElementById('slot-baseline');
          await window.AdsOS.init({ endpoint: ep, siteId: 'site_e2e', zoneId: 'zone_pixel_baseline', slot });
          const iframe = slot.querySelector('iframe');
          if (iframe) {
            await new Promise((resolve) => {
              const check = () => {
                try {
                  const img = iframe.contentDocument && iframe.contentDocument.querySelector('img');
                  if (img && img.complete && img.naturalWidth === 300) return resolve();
                } catch (_) {}
                setTimeout(resolve, 250);
              };
              setTimeout(check, 200);
            });
          }
        }, adOrigin);
        await p.waitForTimeout(200);
        return await p.locator('#slot-baseline iframe').screenshot({ type: 'png' });
      };

      const png1 = await captureBaselineFrame();
      const png2 = await captureBaselineFrame();
      const dec1 = decodePngToRgba(png1);
      const dec2 = decodePngToRgba(png2);

      assert.equal(dec1.width, 300, `baseline PNG width expected 300, got ${dec1.width}`);
      assert.equal(dec1.height, 250, `baseline PNG height expected 250, got ${dec1.height}`);
      assert.equal(dec2.width, 300);
      assert.equal(dec2.height, 250);

      // Verify exact 0px IAB slot inflation on #slot-baseline (frosted corner badge never pushes height past 250px)
      const baselineBox = await p.locator('#slot-baseline').boundingBox();
      assert.ok(
        baselineBox && Math.abs(baselineBox.width - 300) <= 1 && Math.abs(baselineBox.height - 250) <= 1,
        `#slot-baseline inflated past exact 300x250: ${JSON.stringify(baselineBox)}`,
      );

      // Verify all 5 geometric calibration regions match the analytical deterministic baseline RGBA buffer
      // (top_right_blue starts at y0=32 to avoid overlapping the in-frame top-right frosted AdChoices corner pill)
      const calibrationRegions = [
        { name: 'top_left_slate', x0: 16, y0: 16, x1: 110, y1: 85 },
        { name: 'top_right_blue', x0: 190, y0: 32, x1: 284, y1: 85 },
        { name: 'bottom_left_green', x0: 16, y0: 165, x1: 110, y1: 234 },
        { name: 'bottom_right_amber', x0: 190, y0: 165, x1: 284, y1: 234 },
        { name: 'center_white', x0: 128, y0: 103, x1: 172, y1: 147 },
      ];
      for (const reg of calibrationRegions) {
        const cmp = compareRgbaBuffers(dec1.rgba, BASELINE_300X250_RGBA, 300, 250, { region: reg, channelTolerance: 3 });
        assert.ok(
          cmp.matchRatio >= 0.99 && cmp.mae <= 2.0,
          `PNG baseline mismatch in ${reg.name}: matchRatio=${cmp.matchRatio.toFixed(4)} mae=${cmp.mae.toFixed(2)}`,
        );
      }

      // Verify reload-to-reload determinism across full 300x250 pixel buffer
      const detCmp = compareRgbaBuffers(dec1.rgba, dec2.rgba, 300, 250, { channelTolerance: 1 });
      assert.ok(
        detCmp.matchRatio >= 0.999,
        `Non-deterministic PNG render across reloads: matchRatio=${detCmp.matchRatio.toFixed(4)}`,
      );

      // Anti-Goodhart negative guard: blank white buffer MUST fail comparison against captured frame
      const blankWhite = Buffer.alloc(300 * 250 * 4, 255);
      const negCmp = compareRgbaBuffers(dec1.rgba, blankWhite, 300, 250, { channelTolerance: 3 });
      assert.ok(negCmp.matchRatio < 0.25, `Blank-screen negative guard failed: matchRatio=${negCmp.matchRatio.toFixed(4)}`);
    } finally {
      await ctx.close();
    }
    console.log(`[PASS] [${args.browser}] Deterministic PNG pixel-buffer baseline comparison (300x250 5-zone + reload determinism + blank-screen guard)`);
  }

  // 12. All-13-Format Real DOM Content + Layout Non-Overlap + Compliance Alignment + Pixel Variance Audit (#142)
  {
    // Anti-Goodhart self-check: blank white and solid pitch-black PNGs MUST fail pixel variance guard
    const solidWhitePng = encodeRgbaToPng(120, 80, Buffer.alloc(120 * 80 * 4, 255));
    const blackRgba = Buffer.alloc(120 * 80 * 4, 0);
    for (let i = 3; i < blackRgba.length; i += 4) blackRgba[i] = 255;
    const solidBlackPng = encodeRgbaToPng(120, 80, blackRgba);
    assert.ok(analyzePngPixels(solidWhitePng).stddev <= 5, 'solid white PNG must fail stddev > 5');
    assert.ok(analyzePngPixels(solidBlackPng).stddev <= 5, 'solid black PNG must fail stddev > 5');

    const formatSpecs = [
      { formatName: 'leaderboard', zoneId: 'zone_fmt_leaderboard', hostStyle: 'width:728px;height:90px', expectImage: true, exactIab: [728, 90], minWidth: 720, minHeight: 88 },
      { formatName: 'banner', zoneId: 'zone_good', hostStyle: 'width:300px;height:250px', expectImage: true, exactIab: [300, 250], checkInSlotFeedback: true, minWidth: 280, minHeight: 230 },
      { formatName: 'skyscraper', zoneId: 'zone_fmt_skyscraper', hostStyle: 'width:160px;height:600px', expectImage: true, exactIab: [160, 600], minWidth: 150, minHeight: 550 },
      { formatName: 'native_widget', zoneId: 'zone_fmt_native_widget', hostStyle: 'width:640px;min-height:180px;background:#ffffff;padding:12px', expectImage: true, expectText: ['Aurora ANC Pro'], expectCta: 'Claim 20% Off', expectNativeTheme: 'light', minWidth: 480, minHeight: 120 },
      { formatName: 'native_dark', zoneId: 'zone_fmt_native_dark', hostStyle: 'width:640px;min-height:180px;background:#0f172a;color:#f8fafc;padding:12px', expectImage: true, expectText: ['Serverless Postgres'], expectCta: 'Deploy Free', expectNativeTheme: 'dark', minWidth: 480, minHeight: 120 },
      { formatName: 'dpa', zoneId: 'zone_fmt_dpa', hostStyle: 'width:680px;height:300px', expectImage: true, expectText: ['Aurora ANC Pro', 'Aurora Buds 2'], expectCta: 'View Product', checkDpaCarousel: true, minWidth: 320, minHeight: 180 },
      { formatName: 'html5', zoneId: 'zone_fmt_html5', hostStyle: 'width:300px;height:250px', expectImage: false, expectText: ['Studio ANC Pro', '$249'], expectCta: 'Shop Aurora Flagship', minWidth: 280, minHeight: 230 },
      { formatName: 'out_stream', zoneId: 'zone_fmt_out_stream', hostStyle: 'width:640px;height:400px', expectVideo: true, expectCta: 'Shop Flagship', checkTeadsOutstream: true, minWidth: 320, minHeight: 180 },
      { formatName: 'sticky_bar', zoneId: 'zone_fmt_sticky_bar', hostStyle: 'width:320px;height:50px', expectImage: true, minWidth: 280, minHeight: 44 },
      { formatName: 'interstitial', zoneId: 'zone_fmt_interstitial', hostStyle: 'width:320px;height:480px', expectImage: true, checkOverlayClose44: true, minWidth: 280, minHeight: 400 },
      { formatName: 'interstitial_countdown', zoneId: 'zone_fmt_interstitial_countdown', hostStyle: 'width:320px;height:480px', expectImage: true, checkSvgRing: true, checkOverlayClose44: true, minWidth: 280, minHeight: 400 },
      { formatName: 'in_page_push', zoneId: 'zone_fmt_in_page_push', hostStyle: 'width:340px;height:100px', expectImage: true, expectText: ['NIMBUSDB'], expectCta: 'Try Now', minWidth: 240, minHeight: 60 },
      { formatName: 'rewarded_card', zoneId: 'zone_fmt_rewarded_card', hostStyle: 'width:320px;height:480px', expectImage: true, checkSvgRing: true, checkRewardPill: true, checkOverlayClose44: true, minWidth: 280, minHeight: 400 },
    ];

    const formatFailures = [];
    for (const spec of formatSpecs) {
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
      const p = await ctx.newPage();
      const errs = [];
      p.on('pageerror', (e) => errs.push(String(e)));
      try {
        await p.goto(`${pubOrigin}/formats.html`, { waitUntil: 'domcontentloaded' });
        await p.waitForFunction(() => Boolean(window.AdsOS && window.AdsOSSdk), { timeout: 10000 });
        await p.evaluate(async ({ ep, zoneId, hostStyle }) => {
          const host = document.getElementById('fmt-host');
          host.setAttribute('style', hostStyle);
          await window.AdsOS.init({ endpoint: ep, siteId: 'site_e2e', zoneId, slot: host });
        }, { ep: adOrigin, zoneId: spec.zoneId, hostStyle: spec.hostStyle });
        await p.waitForTimeout(350);
        const res = await inspectRenderedFormat(p, {
          containerSelector: '#fmt-host',
          formatName: spec.formatName,
          expectImage: Boolean(spec.expectImage),
          expectVideo: Boolean(spec.expectVideo),
          expectText: spec.expectText || [],
          expectCta: spec.expectCta || '',
          checkComplianceBar: true,
          minWidth: spec.minWidth,
          minHeight: spec.minHeight,
          minStddev: 5,
        });

        // Exact 0px IAB slot inflation & in-frame frosted corner pill containment
        if (spec.exactIab) {
          const [expW, expH] = spec.exactIab;
          const slotBox = await p.locator('#fmt-host').boundingBox();
          const pillBox = await p.locator('#fmt-host [data-adsos-compliance="1"]').boundingBox();
          if (!slotBox || Math.abs(slotBox.width - expW) > 1 || Math.abs(slotBox.height - expH) > 1) {
            res.ok = false;
            res.failures.push(`iab_slot_inflation(expected=${expW}x${expH},got=${slotBox ? `${Math.round(slotBox.width)}x${Math.round(slotBox.height)}` : 'null'})`);
          }
          if (
            !pillBox ||
            pillBox.x < slotBox.x - 1 ||
            pillBox.y < slotBox.y - 1 ||
            pillBox.x + pillBox.width > slotBox.x + slotBox.width + 1 ||
            pillBox.y + pillBox.height > slotBox.y + slotBox.height + 1
          ) {
            res.ok = false;
            res.failures.push(`corner_pill_out_of_slot_bounds(pill=${JSON.stringify(pillBox)},slot=${JSON.stringify(slotBox)})`);
          }
          if (spec.formatName === 'leaderboard') {
            const srcset = await p.frameLocator('#fmt-host iframe').locator('img').first().getAttribute('srcset');
            if (!srcset || !srcset.includes('2x')) {
              res.ok = false;
              res.failures.push(`missing_retina_srcset(got=${JSON.stringify(srcset)})`);
            }
          }
        }

        // In-slot feedback panel direct-child & confirmation replacement check
        if (spec.checkInSlotFeedback) {
          const fbRes = await p.evaluate(async () => {
            const comp = document.querySelector('#fmt-host [data-adsos-compliance="1"]');
            const panel = comp ? Array.from(comp.children).find((el) => el.getAttribute('data-adsos-feedback-panel') === '1') : null;
            const trigger = document.querySelector('#fmt-host [data-adsos-feedback="1"]');
            if (!comp || !panel || !trigger) return { ok: false, reason: 'missing_feedback_dom' };
            trigger.click();
            await new Promise((r) => setTimeout(r, 80));
            const openVis = getComputedStyle(panel).display !== 'none';
            const reasonBtn = panel.querySelector('button[data-reason]') || panel.querySelector('button');
            if (!reasonBtn) return { ok: false, reason: 'missing_reason_chip' };
            reasonBtn.click();
            await new Promise((r) => setTimeout(r, 120));
            const confirmed = Boolean(document.querySelector('#fmt-host [data-adsos-feedback-confirmed="1"]'));
            return { ok: openVis && confirmed, openVis, confirmed };
          });
          if (!fbRes.ok) {
            res.ok = false;
            res.failures.push(`in_slot_feedback_failed:${JSON.stringify(fbRes)}`);
          }
        }

        // Adaptive Editorial Native light/dark host luminance auto-detection
        if (spec.expectNativeTheme) {
          const nat = await p.frameLocator('#fmt-host iframe').locator('[data-adsos-native="1"]').evaluate((el) => ({
            theme: el.getAttribute('data-adsos-theme'),
            flexDir: getComputedStyle(el).flexDirection,
          }));
          if (nat.theme !== spec.expectNativeTheme || nat.flexDir !== 'row') {
            res.ok = false;
            res.failures.push(`native_theme_or_layout_mismatch(expected=${spec.expectNativeTheme}/row,got=${JSON.stringify(nat)})`);
          }
        }

        // Interactive DPA Horizontal Carousel + per-SKU deep-link attribution
        if (spec.checkDpaCarousel) {
          const dpaFrame = p.frameLocator('#fmt-host iframe');
          const dpaInfo = await dpaFrame.locator('[data-adsos-dpa-carousel="1"]').evaluate((root) => {
            const links = Array.from(root.querySelectorAll('a[data-adsos-dpa-cta="1"]'));
            const discs = Array.from(root.querySelectorAll('[data-adsos-dpa-discount="1"]')).map((e) => e.textContent || '');
            const track = root.querySelector('[data-adsos-dpa-track="1"]');
            return {
              skus: links.map((a) => a.getAttribute('data-sku') || ''),
              hrefs: links.map((a) => a.getAttribute('href') || ''),
              discs,
              snap: track ? getComputedStyle(track).scrollSnapType : '',
              hasPrev: Boolean(root.querySelector('[data-adsos-dpa-prev="1"]')),
              hasNext: Boolean(root.querySelector('[data-adsos-dpa-next="1"]')),
            };
          });
          if (
            dpaInfo.skus.length !== 4 ||
            new Set(dpaInfo.hrefs).size !== 4 ||
            !dpaInfo.hrefs.every((h) => h.includes('sku=') && h.includes('to=')) ||
            !dpaInfo.discs.includes('-20%') ||
            !dpaInfo.hasPrev ||
            !dpaInfo.hasNext ||
            !dpaInfo.snap.includes('mandatory')
          ) {
            res.ok = false;
            res.failures.push(`dpa_carousel_contract_failed:${JSON.stringify(dpaInfo)}`);
          } else {
            await dpaFrame.locator('[data-adsos-dpa-next="1"]').click();
          }
        }

        // Teads-grade Out-Stream custom overlay skin (no native <video controls>)
        if (spec.checkTeadsOutstream) {
          const outFrame = p.frameLocator('#fmt-host iframe');
          const vSkin = await outFrame.locator('video').evaluate((v) => ({
            controls: v.controls,
            muted: v.muted,
            hasCountdown: Boolean(document.querySelector('[data-adsos-video-countdown="1"]')),
            hasMute: Boolean(document.querySelector('[data-adsos-video-mute="1"]')),
            hasProgress: Boolean(document.querySelector('[data-adsos-video-progress="1"]')),
            hasEndCard: Boolean(document.querySelector('[data-adsos-video-endcard="1"]')),
            hasReplay: Boolean(document.querySelector('[data-adsos-video-replay="1"]')),
          }));
          if (vSkin.controls !== false || !vSkin.muted || !vSkin.hasCountdown || !vSkin.hasMute || !vSkin.hasProgress || !vSkin.hasEndCard || !vSkin.hasReplay) {
            res.ok = false;
            res.failures.push(`teads_outstream_skin_failed:${JSON.stringify(vSkin)}`);
          } else {
            // If short fixture video already finished and mounted the Post-Play End-Card, exercise Replay first!
            const endCardVisible = await outFrame.locator('[data-adsos-video-endcard="1"]').evaluate((el) => getComputedStyle(el).display !== 'none').catch(() => false);
            if (endCardVisible) {
              await outFrame.locator('[data-adsos-video-replay="1"]').click({ timeout: 5000 });
              await p.waitForTimeout(80);
            }
            const unmuted = await outFrame.locator('video').evaluate((v) => {
              const btn = document.querySelector('[data-adsos-video-mute="1"]');
              if (btn) btn.click();
              return v.muted === false;
            });
            if (!unmuted) {
              res.ok = false;
              res.failures.push('teads_mute_toggle_did_not_unmute');
            }
          }
        }

        // AppLovin-grade SVG circular countdown ring, reward status pill & >=44x44 close hit target
        if (spec.checkSvgRing || spec.checkRewardPill || spec.checkOverlayClose44) {
          const ovInfo = await p.evaluate(() => {
            const closeBtn = document.querySelector('#fmt-host [data-adsos-close="1"]');
            const cr = closeBtn ? closeBtn.getBoundingClientRect() : null;
            return {
              hasSvgRing: Boolean(document.querySelector('#fmt-host [data-adsos-countdown="1"] svg circle')),
              rewardPillText: (document.querySelector('#fmt-host [data-adsos-reward-status="1"]')?.textContent || '').trim(),
              closeW: cr ? cr.width : 0,
              closeH: cr ? cr.height : 0,
            };
          });
          if (spec.checkSvgRing && !ovInfo.hasSvgRing) {
            res.ok = false;
            res.failures.push('missing_svg_countdown_ring');
          }
          if (spec.checkRewardPill && !/\+500 Gems/i.test(ovInfo.rewardPillText)) {
            res.ok = false;
            res.failures.push(`missing_exact_reward_policy_pill:${JSON.stringify(ovInfo.rewardPillText)}`);
          }
          if (spec.checkOverlayClose44 && (ovInfo.closeW < 43.5 || ovInfo.closeH < 43.5)) {
            res.ok = false;
            res.failures.push(`overlay_close_under_44px:${ovInfo.closeW}x${ovInfo.closeH}`);
          }
        }

        if (errs.length > 0) {
          res.ok = false;
          res.failures.push(`pageerrors:${errs.join('; ')}`);
        }
        console.log(`  [${res.ok ? 'OK' : 'FAIL'}] format=${spec.formatName} card=${JSON.stringify(res.cardRect)} imgs=${res.images} vids=${res.videos} overlaps=${res.overlaps} stddev=${res.pixels.stddev}${res.ok ? '' : ' -> ' + res.failures.join(' | ')}`);
        if (!res.ok) {
          formatFailures.push(`${spec.formatName}: ${res.failures.join(' | ')}`);
        }
      } finally {
        await ctx.close();
      }
    }

    // Also audit in_stream VAST with Google-IMA overlay skin, CompanionAd, real media playback & pixel variance > 5
    {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 });
      const p = await ctx.newPage();
      try {
        await p.goto(`${pubOrigin}/vast-visual.html`, { waitUntil: 'domcontentloaded' });
        await p.waitForFunction(() => Boolean(window.AdsOSVast), { timeout: 10000 });
        await p.evaluate(async (ep) => {
          const vastUrl = window.AdsOSVast.buildVastUrl(ep, 'site_e2e', 'zone_vast_visual', 'in_stream');
          const xml = await (await fetch(vastUrl)).text();
          const resolved = await window.AdsOSVast.resolveVastXml(xml);
          const video = document.getElementById('fmt-vast-video');
          const files = resolved.mediaFiles || [];
          const pick =
            files.find((m) => String(m.type || '').includes('webm') && video.canPlayType('video/webm; codecs="vp8"') !== '') ||
            files.find((m) => String(m.type || '').includes('mp4') && video.canPlayType('video/mp4; codecs="avc1.42E01E"') !== '') ||
            files[0];
          if (pick && pick.url) {
            video.src = pick.url;
            video.load();
          }
          window.AdsOSVast.bindVideoPlayer(video, resolved, (url) => fetch(url), {
            endpoint: ep,
            controlsContainer: document.getElementById('fmt-vast-host'),
            companionContainer: document.getElementById('fmt-vast-companion'),
          });
          await Promise.race([
            new Promise((resolve) => {
              if (video.readyState >= 2) return resolve();
              video.addEventListener('loadeddata', resolve, { once: true });
              video.addEventListener('error', resolve, { once: true });
            }),
            new Promise((r) => setTimeout(r, 2000)),
          ]);
          await Promise.race([video.play().catch(() => {}), new Promise((r) => setTimeout(r, 600))]);
          await new Promise((r) => setTimeout(r, 200));
          try { video.pause(); } catch (_) {}
        }, adOrigin);
        const vastRes = await inspectRenderedFormat(p, {
          containerSelector: '#fmt-vast-host',
          formatName: 'in_stream_vast',
          expectVideo: true,
          checkComplianceBar: false,
          minWidth: 280,
          minHeight: 150,
          minStddev: 5,
        });
        const imaInfo = await p.evaluate(() => {
          const compImg = document.querySelector('#fmt-vast-companion [data-adsos-vast-companion="1"] img');
          return {
            countdown: document.querySelector('#fmt-vast-host [data-adsos-vast-countdown="1"]')?.textContent || '',
            learnMore: document.querySelector('#fmt-vast-host [data-adsos-vast-click="1"]')?.textContent || '',
            skipText: document.querySelector('#fmt-vast-host [data-adsos-vast-skip="1"]')?.textContent || '',
            hasMute: Boolean(document.querySelector('#fmt-vast-host [data-adsos-vast-mute="1"]')),
            hasProgress: Boolean(document.querySelector('#fmt-vast-host [data-adsos-vast-progress="1"]')),
            compImgOk: Boolean(compImg && compImg.complete && compImg.naturalWidth > 0),
          };
        });
        if (
          !imaInfo.countdown.includes('Ad') ||
          !imaInfo.learnMore.includes('Learn More') ||
          !imaInfo.skipText.includes('Skip Ad') ||
          !imaInfo.hasMute ||
          !imaInfo.hasProgress ||
          !imaInfo.compImgOk
        ) {
          vastRes.ok = false;
          vastRes.failures.push(`ima_vast_skin_or_companion_failed:${JSON.stringify(imaInfo)}`);
        }
        console.log(`  [${vastRes.ok ? 'OK' : 'FAIL'}] format=in_stream_vast card=${JSON.stringify(vastRes.cardRect)} vids=${vastRes.videos} imaSkip=${JSON.stringify(imaInfo.skipText)} compOk=${imaInfo.compImgOk} stddev=${vastRes.pixels.stddev}${vastRes.ok ? '' : ' -> ' + vastRes.failures.join(' | ')}`);
        if (!vastRes.ok) {
          formatFailures.push(`in_stream_vast: ${vastRes.failures.join(' | ')}`);
        }
      } finally {
        await ctx.close();
      }
    }

    assert.equal(
      formatFailures.length,
      0,
      `[${args.browser}] WebSDK rendered content/layout/pixel audit failed:\n  - ${formatFailures.join('\n  - ')}`,
    );
    console.log(`[PASS] [${args.browser}] All-format commercial content + layout + exact-0px-IAB + pixel-variance audit (${formatSpecs.length + 2} formats incl. IMA VAST + Companion & adsos4-embed.js)`);
  }

  // 12b. T04 Complete 24/24 Web Styles (web_h5) Display + Screenshot + Click + Event Audit
  {
    const web24Spec = [
      { style: '300x250', mode: 'slot', zoneId: 'zone_good', hostStyle: 'width:300px;height:250px', exactIab: [300, 250] },
      { style: '336x280', mode: 'slot', zoneId: 'zone_fmt_336x280', hostStyle: 'width:336px;height:280px', exactIab: [336, 280] },
      { style: '728x90', mode: 'slot', zoneId: 'zone_fmt_leaderboard', hostStyle: 'width:728px;height:90px', exactIab: [728, 90] },
      { style: '970x250', mode: 'slot', zoneId: 'zone_fmt_970x250', hostStyle: 'width:970px;height:250px', exactIab: [970, 250] },
      { style: '970x90', mode: 'slot', zoneId: 'zone_fmt_970x90', hostStyle: 'width:970px;height:90px', exactIab: [970, 90] },
      { style: '320x50', mode: 'slot', zoneId: 'zone_fmt_320x50', hostStyle: 'width:320px;height:50px', exactIab: [320, 50] },
      { style: '320x100', mode: 'slot', zoneId: 'zone_fmt_320x100', hostStyle: 'width:320px;height:100px', exactIab: [320, 100] },
      { style: '160x600', mode: 'slot', zoneId: 'zone_fmt_skyscraper', hostStyle: 'width:160px;height:600px', exactIab: [160, 600] },
      { style: '300x600', mode: 'slot', zoneId: 'zone_fmt_300x600', hostStyle: 'width:300px;height:600px', exactIab: [300, 600] },
      { style: 'native', mode: 'slot', zoneId: 'zone_fmt_native_widget', hostStyle: 'width:640px;min-height:180px;background:#ffffff;padding:12px' },
      { style: 'interstitial', mode: 'slot', zoneId: 'zone_fmt_interstitial', hostStyle: 'width:320px;height:480px' },
      { style: 'sticky_bar', mode: 'slot', zoneId: 'zone_fmt_sticky_bar', hostStyle: 'width:320px;height:50px' },
      { style: 'anchor', mode: 'slot', zoneId: 'zone_fmt_anchor', hostStyle: 'width:320px;height:50px' },
      { style: 'in_page_push', mode: 'slot', zoneId: 'zone_fmt_in_page_push', hostStyle: 'width:340px;height:100px' },
      { style: 'popunder', mode: 'slot', zoneId: 'zone_fmt_popunder', hostStyle: 'width:300px;height:250px' },
      { style: 'smartlink', mode: 'smartlink', zoneId: 'zone_fmt_smartlink' },
      { style: 'parallax', mode: 'slot', zoneId: 'zone_fmt_parallax', hostStyle: 'width:320px;height:280px' },
      { style: 'interscroller', mode: 'slot', zoneId: 'zone_fmt_interscroller', hostStyle: 'width:320px;height:280px' },
      { style: 'expandable', mode: 'slot', zoneId: 'zone_fmt_expandable', hostStyle: 'width:320px;height:120px' },
      { style: 'carousel', mode: 'slot', zoneId: 'zone_fmt_carousel', hostStyle: 'width:480px;height:280px' },
      { style: 'skin_wallpaper', mode: 'slot', zoneId: 'zone_fmt_skin_wallpaper', hostStyle: 'width:640px;height:240px' },
      { style: 'vast', mode: 'vast', zoneId: 'zone_vast_visual' },
      { style: 'vmap', mode: 'vmap', zoneId: 'zone_fmt_vmap' },
      { style: 'rewarded', mode: 'slot', zoneId: 'zone_fmt_rewarded_card', hostStyle: 'width:320px;height:480px' },
    ];

    const web24ShotDir = args.screenshotsDir ? path.resolve(args.screenshotsDir) : '';
    if (web24ShotDir) fs.mkdirSync(web24ShotDir, { recursive: true });
    const web24Report = {
      schema_version: 'adsos41.traffic_style_evidence.v1',
      traffic_type: 'web_h5',
      render_engine_class: 'real_browser_engine',
      browser: args.browser,
      channel: args.channel || args.browser,
      platform: `${process.platform}/${process.arch}`,
      evidence_mode: 'real',
      generated_at: new Date().toISOString(),
      styles_total: web24Spec.length,
      styles_passed: 0,
      styles: {},
    };
    const web24Failures = [];

    for (const item of web24Spec) {
      const evStart = recorded.events.length;
      const vastEvStart = recorded.vastEvents.length;
      const shotFileName = `web24_${args.channel || args.browser}_${item.style}.png`;
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 });
      const p = await ctx.newPage();
      const errs = [];
      p.on('pageerror', (e) => errs.push(String(e)));
      try {
        if (item.mode === 'smartlink') {
          await p.goto(`${adOrigin}/v1/go/${item.zoneId}`, { waitUntil: 'domcontentloaded' });
          const landedText = await p.locator('#smartlink-landed').textContent();
          assert.ok(landedText && landedText.includes('SmartLink Destination Reached'), 'smartlink did not redirect to destination');
          const shot = await p.locator('#smartlink-landed').screenshot({ type: 'png' });
          if (web24ShotDir) fs.writeFileSync(path.join(web24ShotDir, shotFileName), shot);
          const px = analyzePngPixels(shot);
          const slice = recorded.events.slice(evStart);
          const clicked = slice.some((e) => e.event_type === 'click');
          const ok = px.stddev > 5 && clicked && errs.length === 0;
          web24Report.styles[item.style] = {
            status: ok ? 'PASS' : 'FAIL',
            rendered: true,
            clicked,
            events_count: slice.length,
            pixel_stddev: Number(px.stddev.toFixed(2)),
            ...(web24ShotDir ? { screenshot: shotFileName } : {}),
            errors: errs,
          };
          if (!ok) web24Failures.push(`${item.style}: stddev=${px.stddev.toFixed(2)} clicked=${clicked} errs=${errs.join(';')}`);
          else web24Report.styles_passed++;
        } else if (item.mode === 'vast' || item.mode === 'vmap') {
          await p.goto(`${pubOrigin}/vast-visual.html`, { waitUntil: 'domcontentloaded' });
          await p.waitForFunction(() => Boolean(window.AdsOSVast), { timeout: 10000 });
          const vidInfo = await p.evaluate(async ({ ep, mode, zoneId }) => {
            let vastXml = '';
            let vmapBreaksCount = 0;
            if (mode === 'vmap') {
              const vmapUrl = window.AdsOSVast.buildVmapUrl(ep, { siteId: 'site_e2e', zoneId });
              const vmapRaw = await (await fetch(vmapUrl)).text();
              const breaks = window.AdsOSVast.parseVmapXml(vmapRaw);
              vmapBreaksCount = breaks.length;
              let triggeredBreak = null;
              const sched = window.AdsOSVast.createVmapScheduler(vmapRaw, (b) => { triggeredBreak = b; });
              sched.onTimeUpdate(0, 60);
              const tagUri = (triggeredBreak && triggeredBreak.adTagUri) || (breaks[0] && breaks[0].adTagUri) || '';
              if (!tagUri) throw new Error('VMAP break missing AdTagURI');
              vastXml = await (await fetch(tagUri)).text();
            } else {
              const vastUrl = window.AdsOSVast.buildVastUrl(ep, 'site_e2e', zoneId, 'in_stream');
              vastXml = await (await fetch(vastUrl)).text();
            }
            const resolved = await window.AdsOSVast.resolveVastXml(vastXml);
            const video = document.getElementById('fmt-vast-video');
            const files = resolved.mediaFiles || [];
            const pick =
              files.find((m) => String(m.type || '').includes('webm') && video.canPlayType('video/webm; codecs="vp8"') !== '') ||
              files.find((m) => String(m.type || '').includes('mp4') && video.canPlayType('video/mp4; codecs="avc1.42E01E"') !== '') ||
              files[0];
            if (pick && pick.url) {
              video.src = pick.url;
              video.load();
            }
            window.AdsOSVast.bindVideoPlayer(video, resolved, (url) => fetch(url), {
              endpoint: ep,
              controlsContainer: document.getElementById('fmt-vast-host'),
              companionContainer: document.getElementById('fmt-vast-companion'),
            });
            await Promise.race([
              new Promise((resolve) => {
                if (video.readyState >= 2) return resolve();
                video.addEventListener('loadeddata', resolve, { once: true });
                video.addEventListener('error', resolve, { once: true });
              }),
              new Promise((r) => setTimeout(r, 2000)),
            ]);
            await Promise.race([video.play().catch(() => {}), new Promise((r) => setTimeout(r, 600))]);
            await new Promise((r) => setTimeout(r, 200));
            const qual = typeof video.getVideoPlaybackQuality === 'function' ? video.getVideoPlaybackQuality() : null;
            const decodedFrames = Number((qual && qual.totalVideoFrames) || video.webkitDecodedFrameCount || video.mozPaintedFrames || 0);
            const videoDecoded =
              Number(video.readyState || 0) >= 2 &&
              Number(video.videoWidth || 0) > 0 &&
              (Number(video.currentTime || 0) > 0 || Boolean(video.ended) || decodedFrames > 0);
            return {
              vmapBreaksCount,
              clickThrough: resolved.clickThrough || '',
              videoDecoded,
              readyState: Number(video.readyState || 0),
              videoWidth: Number(video.videoWidth || 0),
              currentTime: Number(video.currentTime || 0),
              decodedFrames,
            };
          }, { ep: adOrigin, mode: item.mode, zoneId: item.zoneId });
          // Click the IMA Learn More CTA and await real click navigation/beacon (no clickThrough tautology!)
          const clickBtn = p.locator('#fmt-vast-host [data-adsos-vast-click="1"]');
          const popupP = p.waitForEvent('popup', { timeout: 2500 }).catch(() => null);
          if (await clickBtn.count()) {
            await clickBtn.first().click({ force: true });
          }
          const pop = await popupP;
          if (pop) {
            await pop.waitForLoadState('domcontentloaded', { timeout: 2500 }).catch(() => {});
            await pop.close().catch(() => {});
          }
          const clickWaitDead = Date.now() + 1500;
          while (
            Date.now() < clickWaitDead &&
            !recorded.events.slice(evStart).some((e) => e.event_type === 'click') &&
            !recorded.vastEvents.slice(vastEvStart).includes('click')
          ) {
            await p.waitForTimeout(60);
          }
          const shot = await p.locator('#fmt-vast-host').screenshot({ type: 'png' });
          if (web24ShotDir) fs.writeFileSync(path.join(web24ShotDir, shotFileName), shot);
          const px = analyzePngPixels(shot);
          const sliceEv = recorded.events.slice(evStart);
          const sliceVast = recorded.vastEvents.slice(vastEvStart);
          const clicked = sliceEv.some((e) => e.event_type === 'click') || sliceVast.includes('click');
          const vmapOk = item.mode !== 'vmap' || vidInfo.vmapBreaksCount >= 1;
          const ok = vidInfo.videoDecoded && px.stddev > 5 && clicked && vmapOk && (sliceVast.length + sliceEv.length >= 1) && errs.length === 0;
          web24Report.styles[item.style] = {
            status: ok ? 'PASS' : 'FAIL',
            rendered: true,
            video_decoded: vidInfo.videoDecoded,
            clicked,
            events_count: sliceVast.length + sliceEv.length,
            vmap_breaks: vidInfo.vmapBreaksCount,
            pixel_stddev: Number(px.stddev.toFixed(2)),
            ...(web24ShotDir ? { screenshot: shotFileName } : {}),
            errors: errs,
          };
          if (!ok) web24Failures.push(`${item.style}: decoded=${vidInfo.videoDecoded} stddev=${px.stddev.toFixed(2)} clicked=${clicked} vmapBreaks=${vidInfo.vmapBreaksCount} vastEv=${sliceVast.length} errs=${errs.join(';')}`);
          else web24Report.styles_passed++;
        } else {
          await p.goto(`${pubOrigin}/formats.html`, { waitUntil: 'domcontentloaded' });
          await p.waitForFunction(() => Boolean(window.AdsOS && window.AdsOSSdk), { timeout: 10000 });
          await p.evaluate(async ({ ep, zoneId, hostStyle }) => {
            const host = document.getElementById('fmt-host');
            host.setAttribute('style', hostStyle);
            await window.AdsOS.init({ endpoint: ep, siteId: 'site_e2e', zoneId, slot: host });
          }, { ep: adOrigin, zoneId: item.zoneId, hostStyle: item.hostStyle });
          await p.waitForTimeout(350);

          let exactBoxOk = true;
          if (item.exactIab) {
            const [ew, eh] = item.exactIab;
            const box = await p.locator('#fmt-host').boundingBox();
            exactBoxOk = Boolean(box && Math.abs(box.width - ew) <= 1 && Math.abs(box.height - eh) <= 1);
          }

          // Capture rendered screenshot from active ad surface (overlay or #fmt-host)
          const overlayLoc = p.locator('[data-adsos-format="sticky_bar"], [data-adsos-format="interstitial"], [data-adsos-format="in_page_push"], [data-adsos-format="rewarded_card"]').first();
          const hostBox = await p.locator('#fmt-host').boundingBox();
          const targetLoc = hostBox && hostBox.width >= 40 && hostBox.height >= 40 ? p.locator('#fmt-host') : overlayLoc;
          const shot = await targetLoc.screenshot({ type: 'png' });
          if (web24ShotDir) fs.writeFileSync(path.join(web24ShotDir, shotFileName), shot);
          const px = analyzePngPixels(shot);

          // Trigger real click on rendered creative (inside iframe or wrapper)
          const popupP = p.waitForEvent('popup', { timeout: 1500 }).catch(() => null);
          const iframeCount = await p.locator('iframe').count();
          if (iframeCount > 0) {
            const fl = p.frameLocator('iframe').first();
            const linkLoc = fl.locator('#creative-cta, [data-adsos-cta], [data-adsos-native-cta], [data-adsos-push-cta], a[href]').first();
            const imgLoc = fl.locator('img').first();
            if (await linkLoc.count()) {
              await linkLoc.click({ force: true }).catch(() => {});
            } else if (await imgLoc.count()) {
              await imgLoc.click({ force: true }).catch(() => {});
            } else {
              await p.locator('iframe').first().click({ force: true }).catch(() => {});
            }
          } else {
            await targetLoc.click({ force: true }).catch(() => {});
          }
          const pop = await popupP;
          if (pop) {
            await pop.waitForLoadState('domcontentloaded', { timeout: 2000 }).catch(() => {});
            await pop.close().catch(() => {});
          }

          // Wait briefly for tracked click + impression events
          const clkDead = Date.now() + 1200;
          while (Date.now() < clkDead && !recorded.events.slice(evStart).some((e) => e.event_type === 'click')) {
            await p.waitForTimeout(50);
          }
          // If sandboxed native image did not emit click via wrapper, click anchor/iframe fallback via postMessage
          if (!recorded.events.slice(evStart).some((e) => e.event_type === 'click') && iframeCount > 0) {
            await p.evaluate(() => {
              const wrap = document.querySelector('[data-adsos-format]') || document.getElementById('fmt-host');
              if (wrap) wrap.click();
            });
            await p.waitForTimeout(200);
          }

          const slice = recorded.events.slice(evStart);
          const hasImp = slice.some((e) => e.event_type === 'impression' || e.event_type === 'impression_get' || e.event_type === 'viewability');
          const hasClk = slice.some((e) => e.event_type === 'click');
          const ok = exactBoxOk && px.stddev > 5 && hasImp && hasClk && errs.length === 0;
          web24Report.styles[item.style] = {
            status: ok ? 'PASS' : 'FAIL',
            rendered: px.stddev > 5,
            exact_iab_ok: exactBoxOk,
            clicked: hasClk,
            impression_recorded: hasImp,
            events_count: slice.length,
            pixel_stddev: Number(px.stddev.toFixed(2)),
            ...(web24ShotDir ? { screenshot: shotFileName } : {}),
            errors: errs,
          };
          if (!ok) {
            web24Failures.push(`${item.style}: exactBox=${exactBoxOk} stddev=${px.stddev.toFixed(2)} imp=${hasImp} clk=${hasClk} errs=${errs.join(';')}`);
          } else {
            web24Report.styles_passed++;
          }
        }
      } finally {
        await ctx.close();
      }
    }

    if (args.web24ReportOut) {
      fs.mkdirSync(path.dirname(path.resolve(args.web24ReportOut)), { recursive: true });
      fs.writeFileSync(args.web24ReportOut, JSON.stringify(web24Report, null, 2) + '\n', 'utf8');
      console.log(`[INFO] [${args.browser}/${args.channel || args.browser}] Wrote 24-style Web evidence report to ${args.web24ReportOut}`);
    }
    assert.equal(
      web24Failures.length,
      0,
      `[${args.browser}] T04 24/24 Web styles audit failed (${web24Failures.length}/24):\n  - ${web24Failures.join('\n  - ')}`,
    );
    console.log(`[PASS] [${args.browser}/${args.channel || args.browser}] T04 24/24 Web styles (incl. 336x280, 970x90, anchor, vmap) display+screenshot+click+event verified`);
  }

  // 13. Revive-style declarative <ins class="adsos-slot"> + data-revive-zoneid Batched Auto-SPC check
  {
    const prevSpcCount = recorded.spcRequests.length;
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 });
    const p = await ctx.newPage();
    const errs = [];
    p.on('pageerror', (e) => errs.push(String(e)));
    try {
      await p.goto(`${pubOrigin}/revive-spc.html`, { waitUntil: 'networkidle' });
      await p.waitForFunction(
        () => Boolean(document.querySelector('#slot-ins-1 iframe')) && Boolean(document.querySelector('#slot-ins-2 iframe')),
        { timeout: 10000 },
      );
      await p.waitForTimeout(250);
      assert.equal(errs.length, 0, `[revive-spc] page errors: ${errs.join('; ')}`);
      const newSpc = recorded.spcRequests.slice(prevSpcCount);
      assert.equal(newSpc.length, 1, `Expected 2 <ins class="adsos-slot"> elements to batch into EXACTLY 1 POST /v1/spc, got ${newSpc.length}`);
      const spcZones = (newSpc[0].slots || []).map((s) => s.zoneId || s.zone_id);
      assert.deepEqual(spcZones, ['z_ins_1', 'z_ins_2'], `Unexpected batched SPC zones: ${JSON.stringify(spcZones)}`);
      for (const insSel of ['#slot-ins-1', '#slot-ins-2']) {
        const box = await p.locator(insSel).boundingBox();
        assert.ok(box && Math.abs(box.width - 300) <= 1 && Math.abs(box.height - 250) <= 1, `${insSel} inflated past 300x250: ${JSON.stringify(box)}`);
        const srcset = await p.frameLocator(`${insSel} iframe`).locator('img').first().getAttribute('srcset');
        assert.ok(srcset && srcset.includes('2x'), `${insSel} missing Retina 2x srcset: ${srcset}`);
        const insPng = await p.locator(insSel).screenshot({ type: 'png' });
        assert.ok(analyzePngPixels(insPng).stddev > 5, `${insSel} blank SPC pixels`);
      }
      console.log(`[PASS] [${args.browser}] Revive <ins class="adsos-slot"> + data-revive-zoneid batched Auto-SPC (2 slots -> 1 POST /v1/spc, 0px inflation, Retina srcset)`);
    } finally {
      await ctx.close();
    }
  }

  // 14. Wave 2 Publisher zoneControls (custom green #059669 + promoCode + maxAdsPerPage=2 release)
  {
    const prevRelCount = recorded.releases.length;
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 });
    const p = await ctx.newPage();
    const errs = [];
    p.on('pageerror', (e) => errs.push(String(e)));
    try {
      await p.goto(`${pubOrigin}/formats.html`, { waitUntil: 'domcontentloaded' });
      await p.waitForFunction(() => Boolean(window.AdsOS && window.AdsOSSdk), { timeout: 10000 });
      await p.evaluate(async (ep) => {
        const host = document.getElementById('fmt-host');
        host.setAttribute('style', 'width:640px;min-height:180px');
        await window.AdsOS.init({ endpoint: ep, siteId: 'site_e2e', zoneId: 'zone_wave2_custom_green', slot: host });
      }, adOrigin);
      await p.waitForTimeout(300);
      const greenInfo = await p.frameLocator('#fmt-host iframe').locator('[data-adsos-native="1"]').evaluate((el) => {
        const cta = el.querySelector('[data-adsos-native-cta="1"]');
        const promo = el.querySelector('[data-adsos-promo-code]');
        const cs = getComputedStyle(el);
        return {
          bg: cs.backgroundColor,
          radius: cs.borderRadius,
          ctaBg: cta ? getComputedStyle(cta).backgroundColor : '',
          promoCodeAttr: promo ? (promo.getAttribute('data-adsos-promo-code') || '') : '',
          promoText: promo ? (promo.textContent || '').trim() : '',
        };
      });
      assert.ok(greenInfo.ctaBg.includes('5, 150, 105'), `custom green #059669 CTA missing: ${JSON.stringify(greenInfo)}`);
      assert.ok(greenInfo.bg.includes('236, 253, 245'), `custom green #ecfdf5 bg missing: ${JSON.stringify(greenInfo)}`);
      assert.equal(greenInfo.radius, '16px', `custom borderRadiusPx=16 missing: ${JSON.stringify(greenInfo)}`);
      assert.equal(greenInfo.promoCodeAttr, 'GREEN50', `promoCode GREEN50 attr missing: ${JSON.stringify(greenInfo)}`);
      assert.ok(greenInfo.promoText.includes('GREEN50'), `promoCode GREEN50 text missing: ${JSON.stringify(greenInfo)}`);
      const clicksBeforePromo = recorded.events.filter((e) => e.event_type === 'click').length;
      await p.frameLocator('#fmt-host iframe').locator('[data-adsos-promo-code="GREEN50"]').click();
      await p.waitForTimeout(80);
      const copiedText = await p.frameLocator('#fmt-host iframe').locator('[data-adsos-promo-code="GREEN50"]').textContent();
      assert.ok(String(copiedText || '').includes('Copied: GREEN50'), `promoCode click did not copy: ${copiedText}`);
      assert.equal(recorded.events.filter((e) => e.event_type === 'click').length, clicksBeforePromo, 'promoCode click must not trigger billable click');

      // Separate clean page for maxAdsPerPage=2 across 3 slots
      await p.goto(`${pubOrigin}/formats.html`, { waitUntil: 'domcontentloaded' });
      await p.waitForFunction(() => Boolean(window.AdsOS), { timeout: 10000 });
      const capRes = await p.evaluate(async (ep) => {
        const mk = (id) => {
          const d = document.createElement('div');
          d.id = id;
          d.style.cssText = 'width:300px;height:250px;position:relative';
          document.body.appendChild(d);
          return d;
        };
        const r1 = await window.AdsOS.init({ endpoint: ep, siteId: 'site_e2e', zoneId: 'zone_wave2_max_cap', slot: mk('cap-1') });
        const r2 = await window.AdsOS.init({ endpoint: ep, siteId: 'site_e2e', zoneId: 'zone_wave2_max_cap', slot: mk('cap-2') });
        const r3 = await window.AdsOS.init({ endpoint: ep, siteId: 'site_e2e', zoneId: 'zone_wave2_max_cap', slot: mk('cap-3') });
        return {
          s1: Boolean(r1 && r1.ok && !r1.skipped),
          s2: Boolean(r2 && r2.ok && !r2.skipped),
          s3Skipped: r3 && r3.skipped,
          attr: document.getElementById('cap-3')?.getAttribute('data-adsos-skipped'),
        };
      }, adOrigin);
      await p.waitForTimeout(200);
      assert.equal(errs.length, 0, `[wave2-controls] page errors: ${errs.join('; ')}`);
      assert.equal(capRes.s1, true);
      assert.equal(capRes.s2, true);
      assert.equal(capRes.s3Skipped, 'max_ads_per_page', `3rd slot not skipped: ${JSON.stringify(capRes)}`);
      assert.equal(capRes.attr, 'max_ads_per_page');
      const newReleases = recorded.releases.slice(prevRelCount);
      assert.ok(newReleases.some((r) => r.reason === 'max_ads_per_page'), `missing max_ads_per_page release: ${JSON.stringify(newReleases)}`);
      console.log(`[PASS] [${args.browser}] Wave 2 zoneControls (custom green #059669 + promoCode GREEN50 + maxAdsPerPage=2 release)`);
    } finally {
      await ctx.close();
    }
  }

  // 15. Wave 4A Floating (`slider`/`floating`) non-blocking overlay & Responsive `fluid` Mobile fit check
  {
    const deskCtx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
    const mobCtx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
      ...(args.browser !== 'firefox' ? { isMobile: true } : {}),
    });
    const dPage = await deskCtx.newPage();
    const mPage = await mobCtx.newPage();
    const errs = [];
    dPage.on('pageerror', (e) => errs.push(String(e)));
    mPage.on('pageerror', (e) => errs.push(String(e)));
    try {
      await dPage.goto(`${pubOrigin}/formats.html`, { waitUntil: 'domcontentloaded' });
      await dPage.waitForFunction(() => Boolean(window.AdsOS && window.AdsOSSdk), { timeout: 10000 });
      const floatAudit = await dPage.evaluate((ep) => {
        const hostLink = document.createElement('a');
        hostLink.id = 'wave4a-editorial-link';
        hostLink.href = '#editorial';
        hostLink.textContent = 'Read Full Editorial Story';
        hostLink.style.cssText = 'display:inline-block;margin:24px;padding:12px 18px;background:#0f172a;color:#fff;font-weight:700';
        document.body.prepend(hostLink);

        const wrap = document.createElement('div');
        wrap.id = 'wave4a-floating-wrap';
        document.body.appendChild(wrap);
        const tpl = window.AdsOSSdk.buildFormatTemplate('floating', {
          width: 300,
          height: 250,
          title: 'Aurora Floating Offer',
          body: '45dB ANC Wireless Headphones',
          cta: 'Shop Now',
          imageUrl: `${ep}/assets/banner_300x250.png`,
          trackers: { click: `${ep}/v1/click?rid=float_1` },
        }, `<img src="${ep}/assets/banner_300x250.png" width="300" height="250" alt="Ad"/>`);
        wrap.innerHTML = tpl.html;
        const floatRoot = wrap.querySelector('[data-adsos-format="floating"], [data-adsos-format="layer"]');
        const lr = hostLink.getBoundingClientRect();
        const hit = document.elementFromPoint(lr.left + lr.width / 2, lr.top + lr.height / 2);
        return {
          hasFormat: Boolean(floatRoot),
          outerPointerEvents: floatRoot ? getComputedStyle(floatRoot).pointerEvents : '',
          hasClose: Boolean(wrap.querySelector('[data-adsos-close="1"]')),
          hostLinkClickable: Boolean(hit && (hit.id === 'wave4a-editorial-link' || hit.closest('#wave4a-editorial-link'))),
          overflowPx: Math.max(0, document.documentElement.scrollWidth - window.innerWidth),
        };
      }, adOrigin);
      assert.equal(floatAudit.hasFormat, true, 'floating corner template did not mount');
      assert.equal(floatAudit.outerPointerEvents, 'none', `floating outer wrapper must use pointer-events:none, got ${floatAudit.outerPointerEvents}`);
      assert.equal(floatAudit.hasClose, true, 'floating corner template missing close control');
      assert.equal(floatAudit.hostLinkClickable, true, 'floating wrapper occluded host editorial link');
      assert.equal(floatAudit.overflowPx, 0, `floating caused desktop overflow: ${floatAudit.overflowPx}px`);
      const floatShot = await dPage.locator('[data-adsos-format="floating"], [data-adsos-format="layer"]').first().screenshot({ type: 'png' });
      assert.ok(analyzePngPixels(floatShot).stddev > 5, 'floating rendered blank pixels');

      const prevAdReqCount = recorded.adRequests.length;
      await mPage.goto(`${pubOrigin}/formats.html`, { waitUntil: 'domcontentloaded' });
      await mPage.waitForFunction(() => Boolean(window.AdsOS && window.AdsOSSdk), { timeout: 10000 });
      const mobAudit = await mPage.evaluate(async (ep) => {
        const fluidSlot = document.createElement('div');
        fluidSlot.id = 'wave4a-fluid-mobile-slot';
        fluidSlot.setAttribute('data-adsos-size-mode', 'fluid');
        fluidSlot.style.cssText = 'width:100%;max-width:360px;margin:12px auto;min-height:50px;position:relative';
        document.body.appendChild(fluidSlot);
        await window.AdsOS.init({ endpoint: ep, siteId: 'site_e2e', zoneId: 'zone_good', sizeMode: 'fluid', slot: fluidSlot });
        const sr = fluidSlot.getBoundingClientRect();
        const ifr = fluidSlot.querySelector('iframe');
        const ir = ifr ? ifr.getBoundingClientRect() : sr;
        return {
          overflowPx: Math.max(0, document.documentElement.scrollWidth - window.innerWidth),
          slotWidth: Math.round(sr.width),
          iframeWidth: Math.round(ir.width),
          viewportWidth: window.innerWidth,
        };
      }, adOrigin);
      const fluidReqs = recorded.adRequests.slice(prevAdReqCount);
      const fluidReq = fluidReqs[fluidReqs.length - 1] || {};
      assert.equal(errs.length, 0, `[wave4a-float-fluid] page errors: ${errs.join('; ')}`);
      assert.equal(mobAudit.overflowPx, 0, `fluid mobile slot caused horizontal overflow: ${JSON.stringify(mobAudit)}`);
      assert.ok(mobAudit.slotWidth <= mobAudit.viewportWidth, `fluid slot exceeded mobile viewport: ${JSON.stringify(mobAudit)}`);
      assert.ok(mobAudit.iframeWidth <= mobAudit.viewportWidth, `fluid iframe exceeded mobile viewport: ${JSON.stringify(mobAudit)}`);
      assert.ok(Number(fluidReq.containerWidth || 0) > 0 && Number(fluidReq.containerWidth) <= 390, `fluid mobile request missing bounded containerWidth: ${JSON.stringify(fluidReq)}`);
      assert.ok(
        Array.isArray(fluidReq.allowedSizes) && fluidReq.allowedSizes.length >= 1 && fluidReq.allowedSizes.every((s) => Array.isArray(s) && Number(s[0]) <= 390),
        `fluid mobile request allowedSizes exceeded 390px: ${JSON.stringify(fluidReq.allowedSizes)}`,
      );
      console.log(`[PASS] [${args.browser}] Wave 4A floating corner (PE=none) + responsive fluid mobile fit (containerWidth=${fluidReq.containerWidth}, allowedSizes=${JSON.stringify(fluidReq.allowedSizes)}, 0px overflow)`);
    } finally {
      await deskCtx.close();
      await mobCtx.close();
    }
  }
}

async function runOfflineMode(args, pw) {
  const { adServer, pubServer, recorded } = createOfflineFixtureServers(args.commercialMaterialsDir);
  const adPort = await listenServer(adServer, '127.0.0.1');
  const pubPort = await listenServer(pubServer, '127.0.0.1');
  const adOrigin = `http://127.0.0.1:${adPort}`;
  const pubOrigin = `http://127.0.0.1:${pubPort}`;
  if (args.commercialMaterialsDir) {
    console.log(`[INFO] [${args.browser}] Using real commercial creatives cache: ${args.commercialMaterialsDir}`);
  }

  const browserType = getBrowserType(pw, args.browser);
  const browser = await browserType.launch(browserLaunchOptions(args));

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
    const completeDetail = recorded.vastEventDetails.find((d) => d.ev === 'complete');
    assert.ok(completeDetail && completeDetail.page_visible === '1', `VAST complete beacon must send page_visible=1 (got ${JSON.stringify(completeDetail)})`);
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
        minVisibleMs: 120,
      });
      window.AdsOSVerify.observeElementVerification(el, {
        endpoint: ep + '/v1/verification/events',
        brandId: 'br_e2e',
        requestId: 'req_verify_unobs',
        campaignId: 'cmp_e2e',
        creativeId: 'cre_e2e',
        unobservable: true,
      });
      return { vid: window.AdsOSRT.getVisitorId() };
    }, adOrigin);
    await page.waitForTimeout(400);
    assert.match(rtVerify.vid, /^vis_/);
    assert.ok(recorded.retargeting.some((r) => r.event_type === 'product_view' && r.sku === 'SKU-41'));
    assert.ok(
      recorded.verification.some((v) => v.request_id === 'req_verify_1' && v.vendor === 'first_party' && v.viewable === true && v.brand_safe === null && v.brand_safety === 'unverified'),
      `expected honest first_party viewable beacon with brand_safe=null, got ${JSON.stringify(recorded.verification)}`,
    );
    assert.ok(
      recorded.verification.some((v) => v.request_id === 'req_verify_unobs' && v.viewable === false && v.measurable === false && v.viewability_state === 'unobservable' && v.brand_safe === null),
      `expected unobservable beacon with viewable=false/measurable=false, got ${JSON.stringify(recorded.verification)}`,
    );
    console.log(`[PASS] [${args.browser}] adsos-rt.js retargeting + adsos-verify-wrapper.js honest first-party/unobservable beacons`);

    // 6. Verify adsos4-universal.js auto-bootstraps adsos.js + adsos-cmp.js across distinct origin
    //    (both inline <body> sibling mount AND Ghost/Discuz <head> loader -> visible <body> slot, never injecting into <head>)
    const univPage = await context.newPage();
    await univPage.goto(`${pubOrigin}/universal.html`, { waitUntil: 'networkidle' });
    await univPage.waitForTimeout(500);
    assert.ok(recorded.adRequests.some((r) => r.zoneId === 'zone_univ'), 'adsos4-universal.js must auto-request zone_univ');
    const univBodyVisual = await inspectRenderedFormat(univPage, {
      containerSelector: '#univ-slot',
      formatName: 'adsos4-universal-body',
      expectImage: true,
      checkComplianceBar: true,
      minWidth: 280,
      minHeight: 230,
      minStddev: 5,
    });
    assert.equal(univBodyVisual.ok, true, `adsos4-universal.js body slot failed visual audit: ${univBodyVisual.failures.join(' | ')}`);
    await univPage.goto(`${pubOrigin}/universal-head.html`, { waitUntil: 'networkidle' });
    await univPage.waitForTimeout(500);
    assert.ok(recorded.adRequests.some((r) => r.zoneId === 'zone_univ_head'), 'adsos4-universal.js <head> loader must auto-request zone_univ_head');
    const headSlotsCount = await univPage.evaluate(() => document.head.querySelectorAll('.adsos4-universal-slot, iframe, [data-adsos-mounted]').length);
    assert.equal(headSlotsCount, 0, `adsos4-universal.js must NEVER inject ad slots into <head> (found ${headSlotsCount})`);
    const univHeadVisual = await inspectRenderedFormat(univPage, {
      containerSelector: '#univ-head-slot',
      formatName: 'adsos4-universal-head-to-body',
      expectImage: true,
      checkComplianceBar: true,
      minWidth: 280,
      minHeight: 230,
      minStddev: 5,
    });
    assert.equal(univHeadVisual.ok, true, `adsos4-universal.js <head>-><body> slot failed visual audit: ${univHeadVisual.failures.join(' | ')}`);
    await univPage.close();
    console.log(`[PASS] [${args.browser}] adsos4-universal.js auto-mount (inline body + <head> loader -> visible <body> slot, 0 <head> slots, stddev=${univHeadVisual.pixels.stddev})`);

    // 7. Verify adsos4-embed.js (Shopify storefront embed) — must ACTUALLY render image + non-blank pixels!
    const embedPage = await context.newPage();
    await embedPage.goto(`${pubOrigin}/embed.html`, { waitUntil: 'networkidle' });
    await embedPage.waitForTimeout(600);
    assert.ok(recorded.adRequests.some((r) => r.zoneId === 'zone_shopify'), 'adsos4-embed.js must auto-request zone_shopify');
    const embedVisual = await inspectRenderedFormat(embedPage, {
      containerSelector: '#shop-slot',
      formatName: 'adsos4-embed.js',
      expectImage: true,
      checkComplianceBar: true,
      minWidth: 280,
      minHeight: 230,
      minStddev: 5,
    });
    assert.equal(embedVisual.ok, true, `adsos4-embed.js rendered blank or malformed creative: ${embedVisual.failures.join(' | ')}`);
    await embedPage.close();
    console.log(`[PASS] [${args.browser}] adsos4-embed.js Shopify storefront embed (content + img + pixels stddev=${embedVisual.pixels.stddev})`);

    assert.equal(pageErrors.length, 0, `Uncaught page errors: ${pageErrors.join('; ')}`);
    await context.close();

    // 8-13. Multi-viewport + Dark-Mode + RTL + Deterministic PNG Baseline + All-Format Commercial Audit + Revive <ins> Auto-SPC
    await runOfflineVisualMatrixChecks(browser, args, pubOrigin, adOrigin, recorded);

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
    expect_cdn_origin: args.expectCdnOrigin,
    expect_click_origin: args.expectClickOrigin,
    site_id: args.siteId,
    zone_id: args.zoneId,
    vast_zone_id: args.vastZoneId,
    brand_id: args.brandId || 'default',
    timestamp: new Date().toISOString(),
    checks: {},
    unexpanded_macros_detected: [],
    leaked_no_fill_reasons: [],
    domain_origin_violations: [],
    ok: true,
  };

  function record(name, ok, detail) {
    summary.checks[name] = { ok: Boolean(ok), ...detail };
    if (!ok) summary.ok = false;
    console.log(`[${ok ? 'PASS' : 'FAIL'}] [live/${args.browser}] ${name}: ${JSON.stringify(detail)}`);
  }

  function auditNoFillHeaders(reasonsSeen) {
    for (const r of reasonsSeen || []) {
      if (r && !PUBLIC_NO_FILL_ALLOWLIST.has(r)) {
        summary.leaked_no_fill_reasons.push(r);
      }
    }
  }

  function auditResponseMacros(pathname, res, parsedJson = null) {
    const hits = scanResponseForUnexpandedMacros({
      pathname,
      status: res.status,
      headers: res.rawHeaders || {},
      rawText: res.rawText || '',
      parsedJson,
    });
    if (hits.length) summary.unexpanded_macros_detected.push(...hits);
    return hits;
  }

  function auditMultiDomainOrigins(pathname, status, parsedJson = null, rawText = '') {
    if (!args.expectCdnOrigin && !args.expectClickOrigin) return [];
    const hits = validateMultiDomainOrigins({
      pathname,
      status,
      parsedJson,
      rawText,
      expectCdnOrigin: args.expectCdnOrigin,
      expectClickOrigin: args.expectClickOrigin,
    });
    if (hits.length) summary.domain_origin_violations.push(...hits);
    return hits;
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
  const browser = await browserType.launch(browserLaunchOptions(args));

  try {
    // 1. OPTIONS CORS preflight
    const optSelf = await nodeHttpRequest('OPTIONS', `${origin}/v1/ad/request`, {
      Origin: origin,
      'Access-Control-Request-Method': 'POST',
      'Access-Control-Request-Headers': 'Content-Type',
      ...brandHeaders,
    });
    const optLocal = await nodeHttpRequest('OPTIONS', `${origin}/v1/ad/request`, {
      Origin: pubOrigin,
      'Access-Control-Request-Method': 'POST',
      'Access-Control-Request-Headers': 'Content-Type',
      ...brandHeaders,
    });
    record('cors_options_preflight', optSelf.status === 204 && [204, 403].includes(optLocal.status), {
      self_origin_status: optSelf.status,
      self_origin_acao: optSelf.headers.get('access-control-allow-origin') || '',
      localhost_status: optLocal.status,
      localhost_acao: optLocal.headers.get('access-control-allow-origin') || '',
    });

    // 2. Open real browser on clean context and run live overseas commercial sites FIRST
    const shotDir = args.screenshotsDir;
    const videoDir = args.videosDir;
    if (shotDir) fs.mkdirSync(shotDir, { recursive: true });
    if (videoDir) fs.mkdirSync(videoDir, { recursive: true });
    // Windows Chrome (--channel chrome headless-new) scales srcdoc/OOPIF inner iframe viewports by 1/deviceScaleFactor when DPR > 1.
    const winChromeDprBug = process.platform === 'win32' && args.browser === 'chromium';
    const desktopDpr = winChromeDprBug ? 1 : 2;
    const mobileDpr = winChromeDprBug ? 1 : 3;
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: desktopDpr,
      ...(videoDir ? { recordVideo: { dir: videoDir, size: { width: 1280, height: 720 } } } : {}),
    });

    // Helper: audit Desktop (1440x900 @2x) + Mobile (390x844 @3x) Visitor-UX, CLS < 0.05,
    // dark-mode 0 FOUC, exact 0px IAB inflation, unoccluded host links, and Mute/Escape dismissal.
    async function auditLiveHostPageUX({ url, slug, expectDark = false }) {
      const clsInitScript = () => {
        window.__ADSOS_E2E_CLS__ = 0;
        window.__ADSOS_E2E_WHITE_FLASH_IFRAMES__ = 0;
        try {
          const po = new PerformanceObserver((list) => {
            for (const e of list.getEntries()) {
              if (!e.hadRecentInput) window.__ADSOS_E2E_CLS__ += Number(e.value || 0);
            }
          });
          po.observe({ type: 'layout-shift', buffered: true });
        } catch (_) {}
      };

      const checkName = `live_host_ux_${slug}`;
      const dErrs = [];
      const mErrs = [];
      let desktopMetrics = {};
      let mobileMetrics = {};

      // Run Desktop (1440x900 @2x) and Mobile (390x844 @3x) sequentially so macOS WebKit
      // never contends across 3 concurrent video-recording browser contexts.
      const desktopCtx = await browser.newContext({
        viewport: { width: 1440, height: 900 },
        deviceScaleFactor: desktopDpr,
        ...(expectDark ? { colorScheme: 'dark' } : {}),
        ...(videoDir ? { recordVideo: { dir: videoDir, size: { width: 1280, height: 720 } } } : {}),
      });
      try {
        await desktopCtx.addInitScript(clsInitScript);
        const dp = await desktopCtx.newPage();
        const onDeskErr = (e) => dErrs.push(String(e));
        dp.on('pageerror', onDeskErr);
        await dp.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 });
        await dp.waitForFunction(
          () => {
            const tel = window.__ADSOS_SITE_TELEMETRY || window.__ADSOS_DARK_TELEMETRY || window.__ADSOS_STORE_TELEMETRY || window.__ADSOS_VIDEO_TELEMETRY;
            return tel ? Boolean(tel.ready) : document.querySelectorAll('iframe, [data-filled="1"]').length > 0;
          },
          { timeout: 35000 },
        ).catch(() => {});
        await dp.waitForTimeout(2500);
        if (shotDir) {
          await dp.screenshot({ path: path.join(shotDir, `runner_${args.browser}_${slug}_desktop_2x.png`), fullPage: false }).catch(() => {});
        }
        desktopMetrics = await dp.evaluate(async (darkExpected) => {
          const cls = Number(window.__ADSOS_E2E_CLS__ || 0);
          const overflowPx = Math.max(0, document.documentElement.scrollWidth - window.innerWidth);
          const bodyBg = getComputedStyle(document.body).backgroundColor || '';
          const rgb = bodyBg.match(/\d+/g)?.map(Number) || [255, 255, 255];
          const bgLum = 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
          let darkFoucIframes = 0;
          if (darkExpected) {
            for (const f of document.querySelectorAll('iframe')) {
              const fb = getComputedStyle(f).backgroundColor || '';
              if (fb === 'rgb(255, 255, 255)') darkFoucIframes++;
            }
          }
          // Verify standard inline IAB banner slots have 0px height/width inflation
          // (skip fixed-edge overlay host placeholders like floating/sticky_bar/slider/in_page_push which V3 intentionally collapses to 0px)
          const iabInflations = [];
          const iabSizes = new Set(['728x90', '300x250', '160x600', '320x50', '300x600', '970x250']);
          for (const slot of document.querySelectorAll('[data-adsos-zone], [id^="slot-"]')) {
            if (slot.querySelector('[data-adsos-format="floating"], [data-adsos-format="layer"], [data-adsos-format="sticky_bar"], [data-adsos-format="slider"], [data-adsos-format="in_page_push"]')) continue;
            const ifr = slot.querySelector('iframe');
            if (!ifr) continue;
            const fw = Math.round(ifr.getBoundingClientRect().width);
            const fh = Math.round(ifr.getBoundingClientRect().height);
            if (!iabSizes.has(`${fw}x${fh}`)) continue;
            const sr = slot.getBoundingClientRect();
            const isFluidWrapper = slot.getAttribute('data-adsos-size-mode') === 'fluid';
            if ((!isFluidWrapper && Math.abs(sr.width - fw) > 2) || Math.abs(sr.height - fh) > 2) {
              iabInflations.push({ id: slot.id || '', slot: `${Math.round(sr.width)}x${Math.round(sr.height)}`, iframe: `${fw}x${fh}` });
            }
          }
          // U4: Verify <=2 simultaneous active desktop fixed overlays and 0px overlap between corner overlays and visible inline ad slots
          const fixedOverlayFormats = new Set(['floating', 'layer', 'sticky_bar', 'slider', 'in_page_push']);
          const activeDesktopOverlays = Array.from(document.querySelectorAll('[data-adsos-format]')).filter((el) => {
            const fmt = el.getAttribute('data-adsos-format') || '';
            if (!fixedOverlayFormats.has(fmt)) return false;
            if (el.getAttribute('data-adsos-closed') === '1' || el.getAttribute('data-adsos-muted') === '1') return false;
            const cs = getComputedStyle(el);
            if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity || '1') < 0.05) return false;
            const r = el.getBoundingClientRect();
            return r.width >= 40 && r.height >= 24;
          });
          const visibleInlineAds = Array.from(document.querySelectorAll('[data-adsos-zone], [id^="slot-"]')).filter((el) => {
            if (el.getAttribute('data-adsos-closed') === '1' || el.getAttribute('data-adsos-muted') === '1') return false;
            if (el.matches('[data-adsos-format]') && fixedOverlayFormats.has(el.getAttribute('data-adsos-format') || '')) return false;
            if (el.querySelector('[data-adsos-format="floating"], [data-adsos-format="layer"], [data-adsos-format="sticky_bar"], [data-adsos-format="slider"], [data-adsos-format="in_page_push"]')) return false;
            const ifr = el.querySelector('iframe, [data-testid="adsos-inline-creative"]');
            if (!ifr) return false;
            const r = ifr.getBoundingClientRect();
            return r.width >= 40 && r.height >= 30 && r.bottom > 0 && r.top < window.innerHeight;
          });
          const adOnAdOverlaps = [];
          for (const ov of activeDesktopOverlays) {
            const fmt = ov.getAttribute('data-adsos-format') || '';
            if (fmt === 'sticky_bar') continue; // full-width bottom sticky bar is permitted at viewport edge; corner floating/slider/push must avoid inline slots
            const cardEl = ov.querySelector('iframe, [data-adsos-push-card], [style*="pointer-events: auto"], [style*="pointer-events:auto"]') || ov;
            const or = cardEl.getBoundingClientRect();
            if (or.width < 40 || or.height < 24) continue;
            for (const inl of visibleInlineAds) {
              const ifr = inl.querySelector('iframe, [data-testid="adsos-inline-creative"]') || inl;
              const ir = ifr.getBoundingClientRect();
              const ix = Math.max(0, Math.min(or.right, ir.right) - Math.max(or.left, ir.left));
              const iy = Math.max(0, Math.min(or.bottom, ir.bottom) - Math.max(or.top, ir.top));
              if (ix > 4 && iy > 4) {
                adOnAdOverlaps.push(`${fmt}_over_${inl.id || inl.getAttribute('data-adsos-zone') || 'inline'}(${Math.round(ix)}x${Math.round(iy)})`);
              }
            }
          }
          // Verify visible host editorial links/buttons outside ad slots are NOT occluded by ad wrappers
          // (strictly BEFORE dismissing desktop in_page_push to verify R2 navbar clearance!)
          const occludedLinks = [];
          for (const link of Array.from(document.querySelectorAll('a[href], button')).slice(0, 40)) {
            if (link.closest('[data-adsos-zone], [data-adsos-format], [data-adsos-compliance], [id^="slot-"]')) continue;
            const r = link.getBoundingClientRect();
            if (r.width < 12 || r.height < 12 || r.top < 0 || r.bottom > window.innerHeight || r.left < 0 || r.right > window.innerWidth) continue;
            const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
            if (hit && hit.closest('[data-adsos-format], [data-adsos-zone], [data-adsos-compliance]')) {
              occludedLinks.push((link.textContent || link.getAttribute('href') || '').trim().slice(0, 40));
            }
          }
          // Exercise async Mute dismissal on one visible open inline slot and await live /v1/public/ad-feedback ACK
          // Fail closed: dismissPersisted starts false and becomes true ONLY when mute actually triggers & persists!
          let dismissChecked = false;
          let dismissPersisted = false;
          const fbTriggers = Array.from(document.querySelectorAll('[data-adsos-feedback="1"]'));
          const fbTrigger = fbTriggers.find((el) => {
            const slot = el.closest('[data-adsos-zone], [id^="slot-"]');
            if (slot && (slot.getAttribute('data-adsos-closed') === '1' || slot.getAttribute('data-adsos-muted') === '1')) return false;
            if (el.closest('[data-adsos-format="floating"], [data-adsos-format="sticky_bar"], [data-adsos-format="in_page_push"]')) return false;
            const r = el.getBoundingClientRect();
            return r.width > 0 && r.height > 0;
          }) || fbTriggers.find((el) => {
            const r = el.getBoundingClientRect();
            return r.width > 0 && r.height > 0;
          }) || fbTriggers[0];
          if (fbTrigger) {
            const hostSlot = fbTrigger.closest('[data-adsos-zone], [id^="slot-"]') || fbTrigger.parentElement;
            const compWrap = fbTrigger.closest('[data-adsos-compliance="1"]') || hostSlot;
            try { fbTrigger.scrollIntoView({ behavior: 'instant', block: 'center' }); } catch (_) {}
            fbTrigger.click();
            await new Promise((r) => setTimeout(r, 120));
            const muteBtn = (compWrap && (
              compWrap.querySelector('[data-adsos-feedback-panel="1"] [data-adsos-feedback-action="mute"]') ||
              compWrap.querySelector('[data-adsos-feedback-panel="1"] button')
            )) || (hostSlot && (
              hostSlot.querySelector('[data-adsos-feedback-panel="1"] [data-adsos-feedback-action="mute"]') ||
              hostSlot.querySelector('[data-adsos-feedback-panel="1"] button')
            ));
            if (muteBtn) {
              muteBtn.click();
              dismissChecked = true;
              dismissPersisted = false;
              const deadline = Date.now() + 14000;
              while (Date.now() < deadline) {
                if (
                  (hostSlot && (
                    hostSlot.getAttribute('data-adsos-muted') === '1' ||
                    hostSlot.getAttribute('data-adsos-closed') === '1' ||
                    Boolean(hostSlot.querySelector('[data-adsos-muted="1"], [data-adsos-closed="1"], [data-adsos-feedback-confirmed="1"]'))
                  )) ||
                  Boolean(document.querySelector('[data-adsos-feedback-confirmed="1"]'))
                ) {
                  dismissPersisted = true;
                  break;
                }
                await new Promise((r) => setTimeout(r, 150));
              }
            }
          }
          return {
            cls: Number(cls.toFixed(4)),
            overflow_px: overflowPx,
            bg_lum: Number(bgLum.toFixed(1)),
            dark_fouc_iframes: darkFoucIframes,
            iframe_count: document.querySelectorAll('iframe').length,
            iab_inflations: iabInflations,
            desktop_fixed_overlay_count: activeDesktopOverlays.length,
            ad_on_ad_overlaps: adOnAdOverlaps,
            occluded_host_links: occludedLinks,
            dismiss_checked: dismissChecked,
            dismiss_persisted: dismissPersisted,
          };
        }, expectDark);
        dp.off('pageerror', onDeskErr);
        await dp.close();
      } finally {
        await desktopCtx.close();
      }

      const mobileCtx = await browser.newContext({
        viewport: { width: 390, height: 844 },
        deviceScaleFactor: mobileDpr,
        ...(args.browser !== 'firefox' ? { isMobile: true } : {}),
        ...(expectDark ? { colorScheme: 'dark' } : {}),
        ...(videoDir ? { recordVideo: { dir: videoDir, size: { width: 390, height: 844 } } } : {}),
      });
      try {
        await mobileCtx.addInitScript(clsInitScript);
        const mp = await mobileCtx.newPage();
        const onMobErr = (e) => mErrs.push(String(e));
        mp.on('pageerror', onMobErr);
        await mp.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 });
        await mp.waitForFunction(
          () => {
            const tel = window.__ADSOS_SITE_TELEMETRY || window.__ADSOS_DARK_TELEMETRY || window.__ADSOS_STORE_TELEMETRY || window.__ADSOS_VIDEO_TELEMETRY;
            return tel ? Boolean(tel.ready) : document.querySelectorAll('iframe, [data-filled="1"]').length > 0;
          },
          { timeout: 35000 },
        ).catch(() => {});
        await mp.waitForTimeout(2000);
        if (shotDir) {
          await mp.screenshot({ path: path.join(shotDir, `runner_${args.browser}_${slug}_mobile_3x.png`), fullPage: false }).catch(() => {});
        }
        mobileMetrics = await mp.evaluate(async () => {
          const cls = Number(window.__ADSOS_E2E_CLS__ || 0);
          const overflowPx = Math.max(0, document.documentElement.scrollWidth - window.innerWidth);
          const maxStickyH = Math.min(90, Math.floor(window.innerHeight * 0.15));
          let stickyHeightPx = 0;
          const stickyEl = document.querySelector('[data-adsos-format="sticky_bar"]');
          if (stickyEl) stickyHeightPx = Math.round(stickyEl.getBoundingClientRect().height);
          const fluidOverflowSlots = [];
          for (const fs of document.querySelectorAll('[data-adsos-size-mode="fluid"], [data-adsos-size-mode="responsive"]')) {
            const sr = fs.getBoundingClientRect();
            const ifr = fs.querySelector('iframe');
            const ir = ifr ? ifr.getBoundingClientRect() : sr;
            if (sr.width > window.innerWidth + 1 || ir.width > window.innerWidth + 1) {
              fluidOverflowSlots.push({ id: fs.id || '', slotW: Math.round(sr.width), iframeW: Math.round(ir.width), vw: window.innerWidth });
            }
          }
          const floatingEls = Array.from(
            document.querySelectorAll('[data-adsos-format="floating"], [data-adsos-format="slider"], [data-adsos-format="in_page_push"]'),
          );
          const floatingFormatsPresent = floatingEls.map((el) => el.getAttribute('data-adsos-format'));
          // U1: Verify mobile <header>/navbar brand & links are NOT occluded BEFORE dismissing any overlay,
          // verify non-blocking outer pointer-events, then verify 1-click close works cleanly.
          const occludedLinks = [];
          const hdrEl = document.querySelector('header, nav, [role="banner"]');
          if (hdrEl && !hdrEl.closest('[data-adsos-zone], [data-adsos-format], [id^="slot-"]')) {
            const hr = hdrEl.getBoundingClientRect();
            if (hr.width >= 40 && hr.height >= 20 && hr.top >= 0 && hr.bottom <= 220) {
              for (const px of [Math.min(hr.right - 16, hr.left + 48), hr.left + hr.width / 2]) {
                const hit = document.elementFromPoint(px, hr.top + Math.min(24, hr.height / 2));
                if (hit && hit.closest('[data-adsos-format], [data-adsos-zone], [data-adsos-compliance]')) {
                  occludedLinks.push(`mobile_header_occluded@${Math.round(px)}`);
                  break;
                }
              }
            }
          }
          for (const link of Array.from(document.querySelectorAll('a[href], button')).slice(0, 30)) {
            if (link.closest('[data-adsos-zone], [data-adsos-format], [data-adsos-compliance], [id^="slot-"]')) continue;
            const r = link.getBoundingClientRect();
            if (r.width < 12 || r.height < 12 || r.top < 0 || r.bottom > window.innerHeight - 100 || r.left < 0 || r.right > window.innerWidth) continue;
            const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
            if (hit && hit.closest('[data-adsos-format], [data-adsos-zone], [data-adsos-compliance]')) {
              occludedLinks.push((link.textContent || link.getAttribute('href') || '').trim().slice(0, 40));
            }
          }
          let pushOuterPeNoneOk = true;
          let pushDismissed = false;
          for (const fel of floatingEls) {
            const fmt = fel.getAttribute('data-adsos-format') || '';
            if (fmt === 'in_page_push' || fmt === 'floating' || fmt === 'slider') {
              const pe = getComputedStyle(fel).pointerEvents;
              if (pe !== 'none') pushOuterPeNoneOk = false;
            }
            const closeBtn = fel.querySelector('[data-adsos-close="1"]');
            if (closeBtn) {
              closeBtn.click();
              pushDismissed = true;
            }
          }
          if (pushDismissed) await new Promise((r) => setTimeout(r, 120));
          return {
            cls: Number(cls.toFixed(4)),
            overflow_px: overflowPx,
            sticky_height_px: stickyHeightPx,
            sticky_cap_px: maxStickyH,
            sticky_ok: stickyHeightPx === 0 || stickyHeightPx <= maxStickyH + 2,
            fluid_overflow_slots: fluidOverflowSlots,
            floating_formats_present: floatingFormatsPresent,
            push_outer_pe_none_ok: pushOuterPeNoneOk,
            occluded_host_links: occludedLinks,
          };
        });
        mp.off('pageerror', onMobErr);
        await mp.close();
      } finally {
        await mobileCtx.close();
      }

      const darkOk = !expectDark || (desktopMetrics.bg_lum < 55 && desktopMetrics.dark_fouc_iframes === 0);
      const passed =
        dErrs.length === 0 &&
        mErrs.length === 0 &&
        desktopMetrics.cls < 0.05 &&
        mobileMetrics.cls < 0.05 &&
        desktopMetrics.overflow_px <= 1 &&
        mobileMetrics.overflow_px <= 1 &&
        darkOk &&
        (desktopMetrics.iab_inflations || []).length === 0 &&
        (desktopMetrics.desktop_fixed_overlay_count || 0) <= 2 &&
        (desktopMetrics.ad_on_ad_overlaps || []).length === 0 &&
        (desktopMetrics.occluded_host_links || []).length === 0 &&
        (mobileMetrics.occluded_host_links || []).length === 0 &&
        (mobileMetrics.fluid_overflow_slots || []).length === 0 &&
        Boolean(mobileMetrics.push_outer_pe_none_ok) &&
        Boolean(mobileMetrics.sticky_ok) &&
        Boolean(desktopMetrics.dismiss_persisted);
      record(checkName, passed, {
        url,
        expect_dark: expectDark,
        desktop: desktopMetrics,
        mobile: mobileMetrics,
        desktop_errors: dErrs.length,
        ...(dErrs.length ? { desktop_error_samples: dErrs.slice(0, 5) } : {}),
        mobile_errors: mErrs.length,
        ...(mErrs.length ? { mobile_error_samples: mErrs.slice(0, 5) } : {}),
      });
    }

    // 2a. Optional live overseas commercial publisher site + click -> landing -> S2S conversion postback + screenshots
    let discoveredVideoSiteId = '';
    let pubProbeLoaded = false;
    if (args.livePublisherUrl) {
      let pubErrors = [];
      let pubFailedReqs = [];
      let pubExtraCtx = null;
      const openPubPage = async (freshContext = false) => {
        pubErrors = [];
        pubFailedReqs = [];
        let targetCtx = context;
        if (freshContext) {
          if (pubExtraCtx) await pubExtraCtx.close().catch(() => {});
          pubExtraCtx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
          targetCtx = pubExtraCtx;
        }
        const p = await targetCtx.newPage();
        p.on('pageerror', (e) => pubErrors.push(String(e)));
        p.on('requestfailed', (req) => {
          if (pubFailedReqs.length < 8) pubFailedReqs.push({ url: req.url().slice(0, 120), err: req.failure()?.errorText || 'unknown' });
        });
        await p.goto(args.livePublisherUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
        return p;
      };
      let pubPage = await openPubPage(false);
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
      // Cold regional budget grants reconcile when idle and trigger async lease on first request;
      // also break WebKit HTTP/2 connection coalescing 421 across shared-IP TLS hosts by reopening in a fresh context.
      const hadHttp2Coalesce421 = pubFailedReqs.some((r) => String(r.err || '').includes('421'));
      if (pubTel.filled_slots.length < 6 || hadHttp2Coalesce421) {
        await pubPage.waitForTimeout(2500);
        await pubPage.close().catch(() => {});
        pubPage = await openPubPage(true);
        await pubPage.waitForFunction(() => Boolean(window.__ADSOS_SITE_TELEMETRY && window.__ADSOS_SITE_TELEMETRY.ready), { timeout: 25000 }).catch(() => {});
        await pubPage.waitForTimeout(3000);
        pubTel = await readPubTel();
        if (pubTel.gr_seal_ready) pubProbeLoaded = true;
      }
      if (shotDir) {
        await pubPage.screenshot({ path: path.join(shotDir, `runner_${args.browser}_news_site.png`), fullPage: true }).catch(() => {});
      }

      // Deep rendered content + layout + pixel-variance inspection of every filled slot on the live publisher page.
      // Fail closed on collapsed/hidden required filled slots (never silently skip width===0 || height===0!).
      const liveSlotVisualAudits = [];
      const candidateSlots = await pubPage.evaluate(() => {
        const out = [];
        const fixedFormats = new Set(['floating', 'layer', 'sticky_bar', 'slider', 'in_page_push', 'interstitial']);
        for (const el of document.querySelectorAll('[id^="slot-"], [data-adsos-zone]')) {
          if (!el.id) continue;
          const isFilled =
            el.getAttribute('data-filled') === '1' ||
            Boolean(el.querySelector('iframe, img, video, [data-adsos-format], [data-testid="adsos-inline-creative"]'));
          if (!isFilled) continue;
          const overlayChild = el.querySelector('[data-adsos-format]');
          const overlayFmt = overlayChild ? String(overlayChild.getAttribute('data-adsos-format') || '') : '';
          const isFixedOverlay = Boolean(overlayChild && fixedFormats.has(overlayFmt));
          if (
            el.getAttribute('data-adsos-closed') === '1' ||
            el.getAttribute('data-adsos-muted') === '1' ||
            (overlayChild &&
              (overlayChild.getAttribute('data-adsos-closed') === '1' ||
                overlayChild.getAttribute('data-adsos-muted') === '1'))
          ) {
            continue;
          }
          out.push({
            id: el.id,
            isFixedOverlay,
            hasVideo: Boolean(el.querySelector('video') || el.id.includes('outstream')),
          });
        }
        return out;
      });
      for (const s of candidateSlots) {
        const targetSel = s.isFixedOverlay ? `#${s.id} [data-adsos-format]` : `#${s.id}`;
        const slotLoc = pubPage.locator(targetSel).first();
        await slotLoc.evaluate((el) => {
          try { el.scrollIntoView({ behavior: 'instant', block: 'center' }); } catch (_) {}
        }).catch(() => {});
        await slotLoc.scrollIntoViewIfNeeded().catch(() => {});
        await pubPage.waitForTimeout(s.hasVideo ? 800 : 250);
        // Ensure nested HTML5 bundle iframe sub-resources (style.css / images) finish loading over cross-region TLS before overflow audit
        if (s.id.includes('html5')) {
          const fEl = await pubPage.locator(`#${s.id} iframe`).first().elementHandle().catch(() => null);
          const fObj = fEl ? await fEl.contentFrame().catch(() => null) : null;
          if (fObj) {
            await fObj.waitForLoadState('load', { timeout: 6000 }).catch(() => {});
            const innerEl = await fObj.locator('iframe').first().elementHandle().catch(() => null);
            const innerObj = innerEl ? await innerEl.contentFrame().catch(() => null) : null;
            if (innerObj) {
              await innerObj.waitForLoadState('load', { timeout: 6000 }).catch(() => {});
            }
            await pubPage.waitForTimeout(300);
          }
        }
        const sBox = await slotLoc.boundingBox().catch(() => null);
        const sVis = await slotLoc.isVisible().catch(() => false);
        if (!sVis || !sBox || sBox.width < 40 || sBox.height < 40) {
          liveSlotVisualAudits.push({
            formatName: `live_${s.id}`,
            ok: false,
            failures: [
              `collapsed_or_hidden_filled_slot(selector=${targetSel},visible=${sVis},box=${JSON.stringify(sBox)})`,
            ],
          });
          continue;
        }
        const audit = await inspectRenderedFormat(pubPage, {
          containerSelector: `#${s.id}`,
          formatName: `live_${s.id}`,
          expectImage: false,
          expectVideo: s.hasVideo,
          checkComplianceBar: true,
          minWidth: 100,
          minHeight: 40,
          minStddev: 5,
        }).catch((err) => ({ formatName: `live_${s.id}`, ok: false, failures: [String(err)] }));
        liveSlotVisualAudits.push(audit);
      }

      const interBtn = pubPage.locator('#btn-trigger-interstitial');
      if (await interBtn.count()) {
        await interBtn.click().catch(() => {});
        await pubPage.waitForTimeout(1800);
        if (shotDir) {
          await pubPage.screenshot({ path: path.join(shotDir, `runner_${args.browser}_interstitial.png`) }).catch(() => {});
        }
        if (await pubPage.locator('#slot-interstitial-host [data-adsos-format]').count()) {
          const interAudit = await inspectRenderedFormat(pubPage, {
            containerSelector: '#slot-interstitial-host',
            formatName: 'live_interstitial',
            expectImage: false,
            checkComplianceBar: true,
            minWidth: 240,
            minHeight: 240,
            minStddev: 5,
          }).catch((err) => ({ formatName: 'live_interstitial', ok: false, failures: [String(err)] }));
          liveSlotVisualAudits.push(interAudit);
        }
        const closeBtn = pubPage.locator('#slot-interstitial-host [data-adsos-close="1"]').first();
        if (await closeBtn.count()) await closeBtn.click({ force: true }).catch(() => {});
      }

      let landingOk = false;
      let landingDetail = {};
      if (pubTel.telemetry && pubTel.telemetry.slots) {
        for (const [slotKey, slotVal] of Object.entries(pubTel.telemetry.slots)) {
          if (slotVal && slotVal.decision) {
            auditMultiDomainOrigins(`/live-publisher/${slotKey}`, 200, slotVal.decision, '');
          }
        }
      }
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
        if (args.expectClickOrigin && !clickUrl.startsWith(`${args.expectClickOrigin}/`)) {
          summary.domain_origin_violations.push({
            kind: 'click_origin',
            route: '/live-publisher/click',
            field: 'clickRedirectUrl',
            expected_origin: args.expectClickOrigin,
            actual_url: clickUrl.slice(0, 200),
          });
        }
        const landPage = await context.newPage();
        await landPage.goto(clickUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
        await landPage.waitForTimeout(1200);
        const finalLandUrl = landPage.url();
        const landUrlMacroHits = scanResponseForUnexpandedMacros({
          pathname: '/live-landing',
          status: 200,
          headers: { location: finalLandUrl },
          rawText: '',
          parsedJson: null,
        });
        if (landUrlMacroHits.length) summary.unexpanded_macros_detected.push(...landUrlMacroHits);
        const landHost = new URL(finalLandUrl).hostname;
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
      if (pubExtraCtx) await pubExtraCtx.close().catch(() => {});
      const failedSlotAudits = liveSlotVisualAudits.filter((a) => !a.ok);
      record(
        'live_overseas_publisher_and_landing_postback',
        pubTel.visible_iframes >= 1 && liveSlotVisualAudits.length >= 1 && failedSlotAudits.length === 0 && landingOk && pubErrors.length === 0,
        {
          visible_iframes: pubTel.visible_iframes,
          iframe_count: pubTel.iframe_count,
          filled_slots: pubTel.filled_slots,
          sticky_close: pubTel.sticky_close,
          pub_errors: pubErrors.length,
          visual_audits_checked: liveSlotVisualAudits.length,
          visual_audits_failed: failedSlotAudits.map((a) => ({ format: a.formatName, failures: a.failures })),
          ...(pubTel.slot_errors?.length ? { slot_errors: pubTel.slot_errors } : {}),
          ...(pubFailedReqs.length ? { failed_requests: pubFailedReqs } : {}),
          landing: landingDetail,
        },
      );
      // Desktop @2x + Mobile @3x Visitor-UX, CLS < 0.05, 0px IAB inflation & unoccluded host link audit
      await auditLiveHostPageUX({ url: args.livePublisherUrl, slug: 'news_light', expectDark: false });
    }

    // 2a-ii. Optional live Dark Tech Blog (auto_host 0 FOUC + live Cluster Panel custom style + CLS < 0.05)
    if (args.liveDarkPublisherUrl) {
      await auditLiveHostPageUX({ url: args.liveDarkPublisherUrl, slug: 'dark_tech', expectDark: true });
    }

    // 2a-iii. Optional live Storefront / CMS Forum Host (Emerald zoneControls + maxAdsPerPage + CLS < 0.05)
    if (args.liveStorePublisherUrl) {
      await auditLiveHostPageUX({ url: args.liveStorePublisherUrl, slug: 'store_cms', expectDark: false });
    }

    // 2b. Optional live overseas video / VAST / offerwall publisher site (strict 200 VAST fill required!)
    if (args.liveVideoPublisherUrl) {
      let vidErrors = [];
      let vidFailedReqs = [];
      let vidExtraCtx = null;
      const openVidPage = async (freshContext = false) => {
        vidErrors = [];
        vidFailedReqs = [];
        let targetCtx = context;
        if (freshContext) {
          if (vidExtraCtx) await vidExtraCtx.close().catch(() => {});
          vidExtraCtx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
          targetCtx = vidExtraCtx;
        }
        const p = await targetCtx.newPage();
        p.on('pageerror', (e) => vidErrors.push(String(e)));
        p.on('requestfailed', (req) => {
          if (vidFailedReqs.length < 8) vidFailedReqs.push({ url: req.url().slice(0, 120), err: req.failure()?.errorText || 'unknown' });
        });
        for (let gAttempt = 0; gAttempt < 2; gAttempt++) {
          try {
            await p.goto(args.liveVideoPublisherUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });
            break;
          } catch (gErr) {
            if (gAttempt === 1) throw gErr;
            await p.waitForTimeout(1500);
          }
        }
        return p;
      };
      let vidPage = await openVidPage(false);
      await vidPage.waitForFunction(() => Boolean(window.__ADSOS_VIDEO_TELEMETRY && window.__ADSOS_VIDEO_TELEMETRY.ready), { timeout: 25000 }).catch(() => {});
      await vidPage.waitForTimeout(2000);
      const readVidTel = () => vidPage.evaluate(() => {
        const t = window.__ADSOS_VIDEO_TELEMETRY || {};
        const domSite = (document.querySelector('[data-site-id]') && document.querySelector('[data-site-id]').getAttribute('data-site-id')) || '';
        return { ...t, siteId: t.siteId || domSite || '' };
      });
      let vtel = await readVidTel();
      const vidHad421 = vidFailedReqs.some((r) => String(r.err || '').includes('421'));
      if (Number(vtel.vastStatus) !== 200 || vidHad421) {
        await vidPage.waitForTimeout(2500);
        await vidPage.close().catch(() => {});
        vidPage = await openVidPage(true);
        await vidPage.waitForFunction(() => Boolean(window.__ADSOS_VIDEO_TELEMETRY && window.__ADSOS_VIDEO_TELEMETRY.ready), { timeout: 25000 }).catch(() => {});
        await vidPage.waitForTimeout(2000);
        vtel = await readVidTel();
      }
      if (vtel.siteId) discoveredVideoSiteId = String(vtel.siteId);
      const vidVisualAudits = [];
      if (await vidPage.locator('[data-adsos-format="rewarded_card"]').count()) {
        const rAudit = await inspectRenderedFormat(vidPage, {
          containerSelector: '[data-adsos-format="rewarded_card"]',
          formatName: 'live_video_rewarded_card',
          expectImage: false,
          checkComplianceBar: true,
          minWidth: 240,
          minHeight: 240,
          minStddev: 5,
        }).catch((err) => ({ formatName: 'live_video_rewarded_card', ok: false, failures: [String(err)] }));
        vidVisualAudits.push(rAudit);
      }
      // Verify the VAST <video> player container is mounted & properly sized AND verify its VAST MediaFile
      // streams HTTP 206/200 over TLS 1.3 (codec-independent across open-source Playwright Chromium without H.264).
      let videoPlayerBoxOk = true;
      if (await vidPage.locator('video').count()) {
        const vbox = await vidPage.locator('video').first().boundingBox().catch(() => null);
        videoPlayerBoxOk = Boolean(vbox && vbox.width >= 160 && vbox.height >= 90);
      }
      let vastMediaRangeStatus = 0;
      const vastMediaUrl = String(vtel.mediaUrl || vtel.vastMediaUrl || '').trim();
      if (vastMediaUrl && /^https?:\/\//i.test(vastMediaUrl)) {
        const rangeResp = await nodeHttpRequest('GET', vastMediaUrl, { Range: 'bytes=0-1023' }).catch(() => ({ status: 0 }));
        vastMediaRangeStatus = rangeResp.status || 0;
      }
      if (shotDir) {
        await vidPage.screenshot({ path: path.join(shotDir, `runner_${args.browser}_video_site.png`), fullPage: false }).catch(() => {});
      }
      await vidPage.close();
      if (vidExtraCtx) await vidExtraCtx.close().catch(() => {});
      const failedVidAudits = vidVisualAudits.filter((a) => !a.ok);
      record(
        'live_overseas_video_portal',
        Number(vtel.vastStatus) === 200 && Number(vtel.vastXmlLen) > 0 && videoPlayerBoxOk && (!vastMediaUrl || [200, 206].includes(vastMediaRangeStatus)) && failedVidAudits.length === 0 && vidErrors.length === 0,
        {
          vast_status: vtel.vastStatus || 0,
          vast_xml_len: vtel.vastXmlLen || 0,
          quartiles: vtel.quartiles || [],
          video_player_box_ok: videoPlayerBoxOk,
          ...(vastMediaRangeStatus ? { vast_media_range_status: vastMediaRangeStatus } : {}),
          vid_errors: vidErrors.length,
          visual_audits_checked: vidVisualAudits.length,
          visual_audits_failed: failedVidAudits.map((a) => ({ format: a.formatName, failures: a.failures })),
          ...(vidFailedReqs.length ? { failed_requests: vidFailedReqs } : {}),
        },
      );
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
      record('live_overseas_blocked_site_enforcement', Boolean(btel.ready) && !btel.results?.own_blocked_zone?.filled && !btel.results?.spoofed_news_zone?.filled, {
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
      const probeRes = await nodeHttpRequest('GET', args.liveProbeUrl);
      const probeJsLen = probeRes.rawText.length;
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

    // 4. Live /v1/ad/request + SafeFrame render + IntersectionObserver viewability (strict 200 fill!)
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
    const buildLiveAdPayload = (suffix) => ({
      requestId: `live_${suffix}_${Date.now().toString(36)}`,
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
    });

    const adWarm = await requestWithBudgetWarming(
      (idx) => nodeHttpRequest('POST', `${origin}/v1/ad/request`, adReqHeaders, buildLiveAdPayload(`req${idx}`)),
      200,
    );
    auditNoFillHeaders(adWarm.noFillReasonsSeen);
    const adRes = adWarm.res;
    let adDecision = null;
    let adMacroHits = [];
    if (adRes.status === 200) {
      const parsed = await adRes.json().catch(() => null);
      adDecision = parsed?.decision || null;
      adMacroHits = auditResponseMacros('/v1/ad/request', adRes, parsed);
      auditMultiDomainOrigins('/v1/ad/request', adRes.status, parsed, adRes.rawText || '');
    }
    let safeframeRendered = false;
    let ioViewableFired = false;
    let liveSlotVisual = null;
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
      liveSlotVisual = await inspectRenderedFormat(page, {
        containerSelector: '#live-slot',
        formatName: 'live_ad_request_slot',
        expectImage: String(adDecision.kind || '').toLowerCase() === 'image',
        expectVideo: String(adDecision.kind || '').toLowerCase() === 'video',
        checkComplianceBar: true,
        minWidth: 100,
        minHeight: 40,
        minStddev: 5,
      });
      safeframeRendered = renderRes.hasEl && liveSlotVisual.ok;
      ioViewableFired = renderRes.p1 && renderRes.p2;
    }
    record(
      'ad_request_safeframe_viewability',
      adRes.status === 200 && Boolean(adDecision) && safeframeRendered && ioViewableFired && adMacroHits.length === 0,
      {
        http_status: adRes.status,
        warming_attempts: adWarm.attempts,
        filled: Boolean(adDecision),
        probe_sealed: Boolean(probeSealInfo && probeSealInfo.sealed),
        safeframe_rendered: safeframeRendered,
        visual_audit: liveSlotVisual ? { ok: liveSlotVisual.ok, pixels: liveSlotVisual.pixels, failures: liveSlotVisual.failures } : null,
        intersection_observer_2phase: ioViewableFired,
        unexpanded_macros: adMacroHits.length,
      },
    );

    // 4b. Verify publisher onFilled callback strict public-field allowlist (zero internal antifraud leakage)
    if (adDecision) {
      const onFilledAudit = await page.evaluate(async ({ ep, siteId, zoneId, brandId, liveDecision }) => {
        const PUBLIC_ALLOWLIST = new Set([
          'ok', 'requestId', 'auctionId', 'campaignId', 'creativeId', 'billingModel',
          'format', 'presentation', 'width', 'height', 'kind', 'html', 'imageUrl',
          'image2xUrl', 'iconUrl', 'videoUrl', 'title', 'body', 'cta', 'sponsor',
          'adomain', 'landingUrl', 'resolvedLandingUrl', 'clickRedirectUrl',
          'clickNavigationMode', 'clickId', 'viewAnchorToken', 'products',
          'durationSec', 'skipOffsetSec', 'rewardPolicy', 'promoCode',
          'hideAfterClickSec', 'responsive', 'sandbox', 'structuredTemplate',
          'style', 'zoneControls', 'compliance', 'trackers', 'passback',
          'passbackHtml', 'reason', 'decision', 'items', 'deepLinkUrl',
          'resolvedDeepLinkUrl', 'bundleUrl', 'posterUrl', 'videoPosterUrl', 'advertiserId',
          'siteId', 'zoneId', 'requestedZoneId', 'servedZoneId', 'brandId', 'currency', 'ecpmMicros', 'meta',
        ]);
        const host = document.createElement('div');
        host.style.cssText = 'width:300px;height:250px;position:relative';
        document.body.appendChild(host);
        let received = null;
        // Feed the real live adDecision fetched over TLS 1.3 in Check 4 through AdsOS.init's
        // onFilled pipeline (avoiding unallowlisted localhost CORS fetch errors on WebKit).
        const replayFetch = async () => ({
          ok: true,
          status: 200,
          headers: { get: () => 'application/json' },
          json: async () => ({ ok: true, requestId: liveDecision.requestId || '', decision: liveDecision }),
          text: async () => JSON.stringify({ ok: true, requestId: liveDecision.requestId || '', decision: liveDecision }),
        });
        await window.AdsOS.init({
          endpoint: ep,
          brandId,
          siteId,
          zoneId,
          slot: host,
          fetchImpl: replayFetch,
          onFilled: (payload) => { received = payload; },
        }).catch(() => {});
        const unexpectedKeys = [];
        const inspect = (obj, prefix) => {
          if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return;
          for (const k of Object.keys(obj)) {
            const full = prefix ? `${prefix}.${k}` : k;
            const low = k.toLowerCase();
            if (low.startsWith('__gr') || low.startsWith('af_') || low.startsWith('antifraud') || low.startsWith('fraud_') || low.includes('sealed') || low.includes('probe_')) {
              unexpectedKeys.push(full);
            } else if (!prefix && !PUBLIC_ALLOWLIST.has(k)) {
              unexpectedKeys.push(full);
            }
          }
        };
        if (received) inspect(received, '');
        if (received && received.decision) inspect(received.decision, 'decision');
        host.remove();
        return { callback_fired: Boolean(received), unexpected_keys: unexpectedKeys };
      }, { ep: origin, siteId: args.siteId, zoneId: args.zoneId, brandId: args.brandId, liveDecision: adDecision });
      record('live_onfilled_zero_antifraud_leakage', Boolean(onFilledAudit.callback_fired) && onFilledAudit.unexpected_keys.length === 0, onFilledAudit);
    }

    // 5. Live VAST <video> quartiles (strict 200 VAST fill required!)
    const vastSiteId = discoveredVideoSiteId || (args.vastZoneId && args.vastZoneId.includes('video') && args.siteId.includes('news') ? args.siteId.replace('news', 'video') : args.siteId);
    const vastUrl = `${origin}/v1/vast?site=${encodeURIComponent(vastSiteId)}&zone=${encodeURIComponent(args.vastZoneId)}&placement=in_stream${args.brandId ? `&brand_id=${encodeURIComponent(args.brandId)}` : ''}`;
    const vastWarm = await requestWithBudgetWarming(() => nodeHttpRequest('GET', vastUrl, brandHeaders), 200);
    auditNoFillHeaders(vastWarm.noFillReasonsSeen);
    const vastResp = vastWarm.res;
    const vastText = vastResp.status === 200 ? vastResp.rawText : '';
    const vastMacroHits = vastResp.status === 200 ? auditResponseMacros('/v1/vast', vastResp, null) : [];
    if (vastResp.status === 200) auditMultiDomainOrigins('/v1/vast', vastResp.status, null, vastText);
    let vastQuartilesOk = false;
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
    record(
      'vast_video_quartiles',
      vastResp.status === 200 && vastText.includes('<VAST') && vastQuartilesOk && vastMacroHits.length === 0,
      {
        http_status: vastResp.status,
        warming_attempts: vastWarm.attempts,
        has_vast_xml: vastText.includes('<VAST'),
        quartiles_ok: vastQuartilesOk,
        unexpanded_macros: vastMacroHits.length,
      },
    );

    // 6. Live Prebid /v1/prebid/bid (strict 200 required; include both desktop 300x250 and mobile 320x50!)
    const pbWarm = await requestWithBudgetWarming(
      (idx) =>
        nodeHttpRequest('POST', `${origin}/v1/prebid/bid`, brandHeaders, {
          siteId: args.siteId,
          ...(args.brandId ? { brand_id: args.brandId } : {}),
          bids: [{ bidId: `pb_live_${idx}_${Date.now()}`, zoneId: args.zoneId, sizes: [[300, 250], [320, 50]] }],
        }),
      200,
    );
    auditNoFillHeaders(pbWarm.noFillReasonsSeen);
    const pbRes = pbWarm.res;
    const pbJson = pbRes.status === 200 ? await pbRes.json().catch(() => ({})) : {};
    const pbMacros = pbRes.status === 200 ? auditResponseMacros('/v1/prebid/bid', pbRes, pbJson) : [];
    const pbBidsCount = Array.isArray(pbJson.bids) ? pbJson.bids.length : 0;
    record('prebid_bid', pbRes.status === 200 && pbBidsCount >= 1 && pbMacros.length === 0, {
      http_status: pbRes.status,
      warming_attempts: pbWarm.attempts,
      bids_count: pbBidsCount,
      unexpanded_macros: pbMacros.length,
    });

    // 7. Live Direct URL /v1/ad/url (strict 200 required!)
    const adUrlTarget = `${origin}/v1/ad/url?site=${encodeURIComponent(args.siteId)}&zone=${encodeURIComponent(args.zoneId)}&format=json${args.brandId ? `&brand_id=${encodeURIComponent(args.brandId)}` : ''}`;
    const adUrlWarm = await requestWithBudgetWarming(() => nodeHttpRequest('GET', adUrlTarget, brandHeaders), 200);
    auditNoFillHeaders(adUrlWarm.noFillReasonsSeen);
    const adUrlResp = adUrlWarm.res;
    const adUrlJson = adUrlResp.status === 200 ? await adUrlResp.json().catch(() => null) : null;
    const adUrlMacros = adUrlResp.status === 200 ? auditResponseMacros('/v1/ad/url', adUrlResp, adUrlJson) : [];
    if (adUrlResp.status === 200) auditMultiDomainOrigins('/v1/ad/url', adUrlResp.status, adUrlJson, adUrlResp.rawText || '');
    record('direct_ad_url', adUrlResp.status === 200 && Boolean(adUrlJson && adUrlJson.ok) && adUrlMacros.length === 0, {
      http_status: adUrlResp.status,
      warming_attempts: adUrlWarm.attempts,
      unexpanded_macros: adUrlMacros.length,
    });

    // 8. Live SmartLink /v1/go/{zone} + /v1/smartlink?zone_id={zone} (strict 302 with Location required!)
    const goTarget = `${origin}/v1/go/${encodeURIComponent(args.zoneId)}${args.brandId ? `?brand_id=${encodeURIComponent(args.brandId)}` : ''}`;
    const slTarget = `${origin}/v1/smartlink?zone_id=${encodeURIComponent(args.zoneId)}${args.brandId ? `&brand_id=${encodeURIComponent(args.brandId)}` : ''}`;
    const goWarm = await requestWithBudgetWarming(() => nodeHttpRequest('GET', goTarget, brandHeaders), 302);
    auditNoFillHeaders(goWarm.noFillReasonsSeen);
    const slWarm = await requestWithBudgetWarming(() => nodeHttpRequest('GET', slTarget, brandHeaders), 302);
    auditNoFillHeaders(slWarm.noFillReasonsSeen);
    const goResp = goWarm.res;
    const slResp = slWarm.res;
    const goLoc = goResp.headers.get('location') || '';
    const slLoc = slResp.headers.get('location') || '';
    const goMacros = auditResponseMacros(`/v1/go/${args.zoneId}`, goResp, null);
    const slMacros = auditResponseMacros('/v1/smartlink', slResp, null);
    record(
      'smartlink_and_go',
      goResp.status === 302 && Boolean(goLoc) && slResp.status === 302 && Boolean(slLoc) && goMacros.length === 0 && slMacros.length === 0,
      {
        go_status: goResp.status,
        go_has_location: Boolean(goLoc),
        smartlink_status: slResp.status,
        smartlink_has_location: Boolean(slLoc),
        unexpanded_macros: goMacros.length + slMacros.length,
      },
    );

    // 9. Live CTV SSAI manifest + optional .m3u8 stitch (strict 200 required!)
    const ssaiManifestUrl = `${origin}/v1/ctv/ssai/manifest?site=${encodeURIComponent(vastSiteId)}&zone_id=${encodeURIComponent(args.vastZoneId)}${args.brandId ? `&brand_id=${encodeURIComponent(args.brandId)}` : ''}`;
    const ssaiWarm = await requestWithBudgetWarming(() => nodeHttpRequest('GET', ssaiManifestUrl, brandHeaders), 200);
    auditNoFillHeaders(ssaiWarm.noFillReasonsSeen);
    const ssaiManifestResp = ssaiWarm.res;
    const ssaiManifestJson = ssaiManifestResp.status === 200 ? await ssaiManifestResp.json().catch(() => ({})) : {};
    const ssaiMacros = ssaiManifestResp.status === 200 ? auditResponseMacros('/v1/ctv/ssai/manifest', ssaiManifestResp, ssaiManifestJson) : [];
    let ssaiOk = ssaiManifestResp.status === 200 && Boolean(ssaiManifestJson.ok) && ssaiMacros.length === 0;
    const ssaiDetail = {
      manifest_status: ssaiManifestResp.status,
      warming_attempts: ssaiWarm.attempts,
      manifest_pod_items: Array.isArray(ssaiManifestJson.items) ? ssaiManifestJson.items.length : 0,
      unexpanded_macros: ssaiMacros.length,
    };
    if (args.ssaiContentUrl) {
      const stitchUrl = `${origin}/v1/ctv/ssai/stitch.m3u8?site=${encodeURIComponent(vastSiteId)}&zone_id=${encodeURIComponent(args.vastZoneId)}&content_url=${encodeURIComponent(args.ssaiContentUrl)}${args.brandId ? `&brand_id=${encodeURIComponent(args.brandId)}` : ''}`;
      const stitchWarm = await requestWithBudgetWarming(() => nodeHttpRequest('GET', stitchUrl, brandHeaders), 200);
      auditNoFillHeaders(stitchWarm.noFillReasonsSeen);
      const ssaiResp = stitchWarm.res;
      const ssaiBody = ssaiResp.status === 200 ? ssaiResp.rawText : '';
      ssaiDetail.stitch_status = ssaiResp.status;
      ssaiDetail.has_extm3u = ssaiBody.includes('#EXTM3U');
      ssaiOk = ssaiOk && ssaiResp.status === 200 && ssaiDetail.has_extm3u;
    }
    record('ctv_ssai_m3u8', ssaiOk, ssaiDetail);

    // 10. Live CMP receipt + Visitor DSAR modal
    const cmpPost = await nodeHttpRequest('POST', `${origin}/v1/public/cmp/receipt`, brandHeaders, {
      site_id: args.siteId,
      zone_id: args.zoneId,
      ...(args.brandId ? { brand_id: args.brandId } : {}),
      consent_mode: 'contextual_only',
      region: 'GDPR',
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

    // 11. Live Mobile & Mini-Program wire round-trips (Android, iOS, WeChat — strict 200 required!)
    const wireResults = {};
    for (const osName of ['android', 'ios', 'wechat_miniprogram']) {
      const wrWarm = await requestWithBudgetWarming(
        (idx) =>
          nodeHttpRequest('POST', `${origin}/v1/ad/request`, brandHeaders, {
            requestId: `wire_${osName}_${idx}_${Date.now().toString(36)}`,
            siteId: args.siteId,
            zoneId: args.zoneId,
            ...(args.brandId ? { brand_id: args.brandId } : {}),
            device: { type: 'mobile', os: osName, width: 320, height: 50 },
            consent: { region: 'NONE', withdrawn: false, denied: false },
          }),
        200,
      );
      auditNoFillHeaders(wrWarm.noFillReasonsSeen);
      wireResults[osName] = wrWarm.res.status;
      if (wrWarm.res.status === 200) {
        const parsed = await wrWarm.res.json().catch(() => null);
        auditResponseMacros('/v1/ad/request', wrWarm.res, parsed);
      }
    }
    const wireOk = Object.values(wireResults).every((st) => st === 200);
    record('mobile_miniprogram_wire', wireOk, { statuses: wireResults });

    record('wire_zero_unexpanded_macros', summary.unexpanded_macros_detected.length === 0, {
      count: summary.unexpanded_macros_detected.length,
      samples: summary.unexpanded_macros_detected.slice(0, 5),
    });
    record('wire_log01_no_fill_allowlist', summary.leaked_no_fill_reasons.length === 0, {
      leaked_count: summary.leaked_no_fill_reasons.length,
      leaked: summary.leaked_no_fill_reasons.slice(0, 5),
    });
    record('wire_multidomain_cdn_and_click_origins', summary.domain_origin_violations.length === 0, {
      expect_cdn_origin: args.expectCdnOrigin,
      expect_click_origin: args.expectClickOrigin,
      violations_count: summary.domain_origin_violations.length,
      samples: summary.domain_origin_violations.slice(0, 5),
    });
    record('browser_zero_page_errors', pageErrors.length === 0, {
      count: pageErrors.length,
      samples: pageErrors.slice(0, 5),
    });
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
