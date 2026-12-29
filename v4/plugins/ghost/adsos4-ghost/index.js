/* AdsOS 4.0 Ghost Integration & HMAC-Signed Strict-TLS First-Party Proxy — MIT License */
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const https = require('https');
const { URL } = require('url');

const ALLOWED_PROXY_PATHS = new Set([
  '/v1/ad/request',
  '/v1/ad/url',
  '/v1/bid',
  '/v1/events',
  '/v1/events/batch',
  '/v1/imp',
  '/v1/view',
  '/v1/click',
  '/v1/track/click',
  '/v1/sdk/config',
  '/sdk/adsos.js',
  '/sdk/adsos-vast.js',
  '/sdk/adsos4-universal.js',
  '/sdk/adsos-rt.js',
  '/sdk/adsos-cmp.js',
  '/sdk/adsos-verify-wrapper.js',
  '/v1/vast',
  '/v1/ad/vast',
  '/v1/reservations/release',
  '/v1/verification/events',
  '/v1/spc',
  '/v1/why-this-ad',
  '/v1/public/ad-feedback',
  '/v1/public/cmp/receipt',
  '/v1/public/privacy/visitor-dsar'
]);

const ALLOWED_METHODS = new Set(['GET', 'POST', 'OPTIONS']);
const VERSIONED_SDK_RE = /^\/sdk\/v[0-9A-Za-z._-]{1,32}\/[A-Za-z0-9._-]+\.(js|mjs|json|css|map)$/;
const CUSTOM_SDK_RE = /^\/sdk\/custom\/[0-9a-f]{64}\/[A-Za-z0-9._/-]+\.(js|mjs|json|css|map)$/;

function resolveAllowedProxyContentType(cleanPath) {
  if (ALLOWED_PROXY_PATHS.has(cleanPath)) {
    return cleanPath.endsWith('.js') ? 'application/javascript; charset=utf-8' : 'application/json';
  }
  if (cleanPath.includes('//')) return '';
  const m = cleanPath.match(VERSIONED_SDK_RE) || cleanPath.match(CUSTOM_SDK_RE);
  if (!m) return '';
  const ext = m[1].toLowerCase();
  if (ext === 'css') return 'text/css; charset=utf-8';
  if (ext === 'json' || ext === 'map') return 'application/json';
  return 'application/javascript; charset=utf-8';
}

function loadBundledConfig() {
  try {
    const raw = fs.readFileSync(path.join(__dirname, 'adsos4-config.json'), 'utf8');
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch (_) {
    return {};
  }
}

function normalizeConfig(cfg) {
  const bundled = loadBundledConfig();
  const raw = Object.assign({}, bundled, cfg || {});
  const displayOrigin = String(raw.display_origin || raw.displayOrigin || raw.sdk_origin || raw.cdn_origin || '').replace(/\/+$/, '');
  const sdkOrigin = String(raw.sdk_origin || raw.sdkOrigin || raw.cdn_origin || raw.cdnOrigin || '').replace(/\/+$/, '');
  const cdnOrigin = String(raw.cdn_origin || raw.cdnOrigin || '').replace(/\/+$/, '');
  const sdkUrl = String(raw.sdk_url || raw.sdkUrl || '').trim();
  const universalSdkUrl = String(raw.universal_sdk_url || raw.universalSdkUrl || '').trim();
  const sriSha384 = String(raw.sri_sha384 || raw.sriSha384 || raw.sdk_sri || raw.sdkSri || '').trim();
  const universalSriSha384 = String(raw.universal_sri_sha384 || raw.universalSriSha384 || '').trim();
  const publisherApiOrigin = String(raw.publisher_api_origin || raw.publisherApiOrigin || displayOrigin).replace(/\/+$/, '');
  const brandId = String(raw.brand_id || raw.brandId || '');
  const proxySecret = String(raw.proxy_secret || raw.proxySecret || bundled.proxy_secret || '');
  const siteId = String(raw.site_id || raw.siteId || '');
  const defaultZoneId = String(raw.default_zone_id || raw.defaultZoneId || raw.zone_id || raw.zoneId || '');
  const locale = String(raw.locale || 'auto');
  const format = String(raw.format || 'banner');
  const cmpEnabled = raw.cmp_enabled !== undefined ? Boolean(raw.cmp_enabled) : (raw.cmpEnabled !== undefined ? Boolean(raw.cmpEnabled) : raw.cmpMode !== 'off');
  const cmpMode = cmpEnabled ? String(raw.cmp_mode || raw.cmpMode || 'auto') : 'off';
  const antiAdblockProxy = raw.anti_adblock_proxy !== undefined ? Boolean(raw.anti_adblock_proxy) : (raw.antiAdblockProxy !== undefined ? Boolean(raw.antiAdblockProxy) : true);
  return {
    displayOrigin,
    sdkOrigin,
    cdnOrigin,
    sdkUrl,
    universalSdkUrl,
    sriSha384,
    universalSriSha384,
    publisherApiOrigin,
    brandId,
    proxySecret,
    siteId,
    defaultZoneId,
    zoneId: String(raw.zoneId || raw.zone_id || defaultZoneId),
    format,
    locale,
    cmpEnabled,
    cmpMode,
    antiAdblockProxy
  };
}

function escapeAttr(val) {
  return String(val || '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function isSecureOrigin(raw) {
  try {
    const u = new URL(String(raw || '').trim());
    if (u.protocol === 'https:') return true;
    if (u.protocol === 'http:') {
      const h = String(u.hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
      return h === 'localhost' || h === '127.0.0.1' || h === '::1';
    }
    return false;
  } catch (_) {
    return false;
  }
}

function renderHeadSnippet(cfg) {
  const norm = normalizeConfig(cfg);
  if (!norm.displayOrigin || !norm.zoneId) return '';
  if (!norm.antiAdblockProxy && !isSecureOrigin(norm.displayOrigin)) return '';
  const srcBase = norm.antiAdblockProxy ? '/adsos4-proxy' : norm.displayOrigin;
  const scriptOrigin = norm.sdkOrigin || norm.cdnOrigin || norm.displayOrigin;
  const resolvedUrl = norm.universalSdkUrl || norm.sdkUrl;
  const resolvedSri = norm.universalSdkUrl
    ? (norm.universalSriSha384 || norm.sriSha384)
    : (norm.sriSha384 || norm.universalSriSha384);
  let sdkPath = '/sdk/adsos4-universal.js';
  if (resolvedUrl) {
    try {
      const pu = new URL(resolvedUrl, scriptOrigin + '/');
      if (pu.pathname && pu.pathname.startsWith('/sdk/') && !pu.pathname.includes('..')) {
        sdkPath = pu.pathname;
      }
    } catch (_) {}
  }
  const scriptSrc = norm.antiAdblockProxy
    ? `${srcBase}${sdkPath}`
    : (resolvedUrl && isSecureOrigin(resolvedUrl) ? resolvedUrl : `${isSecureOrigin(scriptOrigin) ? scriptOrigin : norm.displayOrigin}/sdk/adsos4-universal.js`);
  const brandAttr = norm.brandId ? ` data-brand="${escapeAttr(norm.brandId)}"` : '';
  const sriAttr = resolvedSri ? ` integrity="${escapeAttr(resolvedSri)}" crossorigin="anonymous"` : '';
  return `<script async src="${escapeAttr(scriptSrc)}"${sriAttr} data-endpoint="${escapeAttr(srcBase)}"${brandAttr} data-site="${escapeAttr(norm.siteId)}" data-zone="${escapeAttr(norm.zoneId)}" data-cmp="${escapeAttr(norm.cmpMode)}" data-locale="${escapeAttr(norm.locale)}" data-format="${escapeAttr(norm.format)}"></script>`;
}

function adsos4ZoneHelper(options) {
  const hash = (options && options.hash) || {};
  const zoneId = String(hash.zone || hash.zone_id || hash.id || '');
  if (!zoneId) return '';
  const siteId = String(hash.site || hash.site_id || '');
  const brandId = String(hash.brand || hash.brand_id || '');
  const format = String(hash.format || 'banner');
  const width = Number(hash.width || 300) || 300;
  const height = Number(hash.height || 250) || 250;
  const brandAttr = brandId ? ` data-adsos-brand="${escapeAttr(brandId)}"` : '';
  const isFluid = ['native', 'native_widget', 'native_feed', 'native_content', 'dpa', 'carousel', 'out_stream'].includes(format.toLowerCase());
  const isSticky = format.toLowerCase() === 'sticky_bar';
  const styleStr = isSticky
    ? 'position:relative;width:100%;max-width:100%;min-height:0px;background:transparent;color:inherit;box-sizing:border-box;'
    : (isFluid
      ? 'position:relative;width:100%;max-width:100%;min-height:250px;background:transparent;color:inherit;margin:12px auto;box-sizing:border-box;'
      : `position:relative;width:${width}px;height:${height}px;min-height:${height}px;max-width:100%;overflow:hidden;background:transparent;color:inherit;margin:12px auto;box-sizing:border-box;`);
  return `<div class="adsos4-zone" data-adsos-zone="${escapeAttr(zoneId)}" data-adsos-site="${escapeAttr(siteId)}" data-adsos-format="${escapeAttr(format)}" data-adsos-presentation="${escapeAttr(format)}"${brandAttr} style="${styleStr}"></div>`;
}

function signProxyRequest(secret, ts, siteId, forwardedFor, forwardedUa, method, requestUri) {
  const canonical = `${ts}\n${siteId}\n${forwardedFor}\n${forwardedUa}\n${method.toUpperCase()}\n${requestUri}`;
  return crypto.createHmac('sha256', secret).update(canonical, 'utf8').digest('hex');
}

function strictTLSProxyRequest(displayOrigin, brandId, method, pathAndQuery, body, proxyOpts) {
  return new Promise((resolve, reject) => {
    const normMethod = String(method || 'GET').trim().toUpperCase();
    if (!ALLOWED_METHODS.has(normMethod)) {
      return resolve({ status: 405, contentType: 'application/json', body: '{"ok":false,"error":"method_not_allowed"}' });
    }
    const raw = String(pathAndQuery || '').trim();
    const qIdx = raw.indexOf('?');
    const pathPart = qIdx >= 0 ? raw.slice(0, qIdx) : raw;
    const queryPart = qIdx >= 0 ? raw.slice(qIdx + 1) : '';
    if (pathPart.includes('..')) {
      return resolve({ status: 403, contentType: 'application/json', body: '{"ok":false,"error":"forbidden_proxy_path"}' });
    }
    const cleanPath = '/' + pathPart.replace(/^\/+/, '');
    const defaultCt = resolveAllowedProxyContentType(cleanPath);
    if (!defaultCt) {
      return resolve({ status: 403, contentType: 'application/json', body: '{"ok":false,"error":"forbidden_proxy_path"}' });
    }
    if (normMethod === 'OPTIONS') {
      return resolve({ status: 204, contentType: 'application/json', body: '' });
    }
    const requestUri = queryPart ? `${cleanPath}?${queryPart}` : cleanPath;
    const u = new URL(requestUri, String(displayOrigin).replace(/\/+$/, '') + '/');
    if (u.protocol !== 'https:') {
      return reject(new Error('Strict TLS requires https:// display_origin'));
    }
    const opts = proxyOpts || {};
    const fwdFor = String(opts.forwardedFor || '').trim();
    const fwdUa = String(opts.forwardedUa || '').trim().slice(0, 512);
    const siteId = String(opts.siteId || '').trim();
    const ts = String(opts.timestamp || Math.floor(Date.now() / 1000));
    const secret = String(opts.proxySecret || '').trim();
    const headers = {
      'X-AdsOS-Proxy-Site-ID': siteId,
      'X-AdsOS-Proxy-Timestamp': ts
    };
    if (normMethod === 'POST') {
      headers['Content-Type'] = 'application/json';
    }
    if (brandId && String(brandId).trim()) {
      headers['X-AdsOS-Brand-ID'] = String(brandId).trim();
    }
    if (fwdFor) {
      headers['X-AdsOS-Forwarded-For'] = fwdFor;
    }
    if (fwdUa) {
      headers['X-AdsOS-Forwarded-UA'] = fwdUa;
      headers['User-Agent'] = fwdUa;
    }
    if (secret && fwdFor) {
      headers['X-AdsOS-Proxy-Signature'] = signProxyRequest(secret, ts, siteId, fwdFor, fwdUa, normMethod, requestUri);
    }

    const req = https.request(
      u,
      {
        method: normMethod,
        rejectUnauthorized: true,
        minVersion: 'TLSv1.3',
        timeout: 5000,
        headers
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => resolve({
          status: res.statusCode || 200,
          contentType: (res.headers && res.headers['content-type']) || (cleanPath.endsWith('.js') ? 'application/javascript; charset=utf-8' : 'application/json'),
          body: Buffer.concat(chunks).toString('utf8')
        }));
      }
    );
    req.on('error', reject);
    if (normMethod === 'POST' && body) req.write(body);
    req.end();
  });
}

function fetchStrictHttpsText(urlObj, headers) {
  return new Promise((resolve, reject) => {
    const req = https.request(
      urlObj,
      {
        method: 'GET',
        rejectUnauthorized: true,
        minVersion: 'TLSv1.3',
        timeout: 5000,
        headers
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => resolve(res.statusCode === 200 ? Buffer.concat(chunks).toString('utf8') : ''));
      }
    );
    req.on('error', reject);
    req.end();
  });
}

async function syncAdsTxt(cfg) {
  const norm = normalizeConfig(cfg);
  if (!norm.siteId || !norm.publisherApiOrigin) {
    return '';
  }
  const publicUrl = new URL('/v1/public/ads.txt?site_id=' + encodeURIComponent(norm.siteId), norm.publisherApiOrigin + '/');
  const authFallbackUrl = new URL('/v1/sites/' + encodeURIComponent(norm.siteId) + '/ads-txt', norm.publisherApiOrigin + '/');
  if (publicUrl.protocol !== 'https:') {
    throw new Error('Strict TLS requires https:// publisher_api_origin');
  }
  const headers = { 'Accept': 'text/plain' };
  if (norm.brandId) headers['X-AdsOS-Brand-ID'] = norm.brandId;
  try {
    const pubBody = await fetchStrictHttpsText(publicUrl, headers);
    if (pubBody && pubBody.trim()) return pubBody;
  } catch (_) {}
  return fetchStrictHttpsText(authFallbackUrl, headers);
}

function createGhostMiddleware(cfg) {
  const norm = normalizeConfig(cfg);
  return async function adsos4GhostMiddleware(req, res, next) {
    const rawUrl = String(req.url || '');
    const qIdx = rawUrl.indexOf('?');
    const urlPath = qIdx >= 0 ? rawUrl.slice(0, qIdx) : rawUrl;
    const queryStr = qIdx >= 0 ? rawUrl.slice(qIdx + 1) : '';
    if (urlPath === '/ads.txt' && norm.siteId && norm.publisherApiOrigin) {
      try {
        const content = await syncAdsTxt(norm);
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end(content);
      } catch (_) {
        if (typeof next === 'function') next();
      }
      return;
    }
    if (norm.antiAdblockProxy && urlPath.startsWith('/adsos4-proxy/')) {
      const targetPath = '/' + urlPath.slice('/adsos4-proxy/'.length) + (queryStr ? '?' + queryStr : '');
      const fwdFor = String((req.socket && req.socket.remoteAddress) || req.ip || '').trim();
      const fwdUa = String((req.headers && req.headers['user-agent']) || '').trim();
      try {
        const out = await strictTLSProxyRequest(norm.displayOrigin, norm.brandId, req.method, targetPath, req.rawBody || '', {
          proxySecret: norm.proxySecret,
          siteId: norm.siteId,
          forwardedFor: fwdFor,
          forwardedUa: fwdUa
        });
        if (out.status === 204) {
          res.writeHead(204);
          res.end();
          return;
        }
        res.writeHead(out.status, { 'Content-Type': out.contentType || 'application/json' });
        res.end(out.body);
      } catch (_) {
        res.writeHead(502, { 'Content-Type': 'application/json' });
        res.end('{"ok":false,"error":"upstream_tls_error"}');
      }
      return;
    }
    if (typeof next === 'function') next();
  };
}

module.exports = {
  license: 'MIT',
  ALLOWED_PROXY_PATHS,
  loadBundledConfig,
  normalizeConfig,
  renderHeadSnippet,
  adsos4ZoneHelper,
  signProxyRequest,
  strictTLSProxyRequest,
  syncAdsTxt,
  createGhostMiddleware,
  adsos4ProxyMiddleware: createGhostMiddleware
};
