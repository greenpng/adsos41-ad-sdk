'use strict';

const core = require('../miniprogram/douyin/index.js');

const AD_REQUEST_PATH = '/v1/ad/request';

function buildMiniAppAdRequest(opts) {
  const o = opts || {};
  const brand = String(o.brandId || '').trim();
  const payload = {
    requestId: o.requestId || 'tt_' + Date.now(),
    siteId: o.siteId,
    zoneId: o.zoneId,
    publisherId: o.publisherId,
    userKey: o.openId || o.userKey || '',
    consent: core.normalizeConsent(o.consent || { region: 'NONE', withdrawn: false, denied: false }),
    device: { type: 'mobile', os: 'douyin_miniapp', language: o.language || 'zh-CN' }
  };
  if (brand) payload.brand_id = brand;
  return payload;
}

function parseTrackerProof(trackerUrl) {
  return core.parseProof(trackerUrl || '');
}

class AdsosDouyinClient {
  constructor(endpoint, transport, brandId = '', options = null) {
    if (endpoint && typeof endpoint === 'object') {
      const cfg = endpoint;
      this.endpoint = String(cfg.endpoint || '').replace(/\/+$/, '');
      this.transport = cfg.transport || (typeof tt !== 'undefined' ? tt.request.bind(tt) : null);
      this.brandId = String(cfg.brandId || cfg.brand_id || '').trim();
      this.eventsOrigin = String(cfg.eventsOrigin || cfg.events_origin || cfg.eventsBatchUrl || '').trim();
      this.sdkConfig = (cfg.sdkConfig && typeof cfg.sdkConfig === 'object') ? cfg.sdkConfig : null;
    } else {
      let optsObj = options && typeof options === 'object' ? options : null;
      let resolvedBrand = brandId;
      if (brandId && typeof brandId === 'object') {
        optsObj = brandId;
        resolvedBrand = optsObj.brandId || optsObj.brand_id || '';
      }
      this.endpoint = String(endpoint || '').replace(/\/+$/, '');
      this.transport = transport || (typeof tt !== 'undefined' ? tt.request.bind(tt) : null);
      this.brandId = String(resolvedBrand || '').trim();
      this.eventsOrigin = String((optsObj && (optsObj.eventsOrigin || optsObj.events_origin || optsObj.eventsBatchUrl)) || '').trim();
      this.sdkConfig = (optsObj && optsObj.sdkConfig && typeof optsObj.sdkConfig === 'object') ? optsObj.sdkConfig : null;
    }
  }

  _cfg(brandOverride) {
    const self = this;
    const brand = String(brandOverride !== undefined ? brandOverride : this.brandId).trim();
    return {
      endpoint: this.endpoint,
      eventsOrigin: this.eventsOrigin,
      sdkConfig: this.sdkConfig,
      brandId: brand,
      request(opts) {
        if (typeof fetch === 'function' && !self.transport) {
          return fetch(opts.url, {
            method: opts.method || 'POST',
            headers: opts.headers || { 'Content-Type': 'application/json' },
            body: opts.method === 'GET' ? undefined : JSON.stringify(opts.body)
          }).then(async (res) => ({
            status: res.status,
            body: res.status === 204 ? null : await res.json().catch(() => null)
          }));
        }
        return new Promise((resolve, reject) => {
          if (!self.transport) return reject(new Error('douyin_transport_unavailable'));
          self.transport({
            url: opts.url,
            method: opts.method || 'POST',
            header: opts.headers || { 'Content-Type': 'application/json' },
            data: opts.body,
            success: (res) => resolve({ status: res.statusCode, body: res.data }),
            fail: reject
          });
        });
      }
    };
  }

  getEventsBatchUrl() {
    return core.resolveEventsBatchUrl(this._cfg());
  }

  async fetchSdkConfig() {
    const cfg = this._cfg();
    const res = await core.fetchSdkConfig(cfg);
    if (cfg.sdkConfig && typeof cfg.sdkConfig === 'object') {
      this.sdkConfig = cfg.sdkConfig;
    }
    return res;
  }

  _post(path, data, brandOverride) {
    const brand = String(brandOverride !== undefined ? brandOverride : this.brandId).trim();
    const headers = { 'Content-Type': 'application/json' };
    if (brand) headers['X-AdsOS-Brand-ID'] = brand;
    const targetUrl = path === '/v1/events/batch' ? this.getEventsBatchUrl() : (this.endpoint + path);
    return this._cfg(brand).request({
      url: targetUrl,
      method: 'POST',
      headers,
      body: data
    });
  }

  verifyMiniAppSession(publisherId, appId, codeOrToken) {
    return core.verifyMiniAppSession(this._cfg(), publisherId, appId, codeOrToken);
  }

  async requestAd(opts) {
    const o = opts || {};
    const brand = String(o.brandId !== undefined ? o.brandId : this.brandId).trim();
    const res = await core.requestAd(this._cfg(brand), Object.assign({ path: AD_REQUEST_PATH }, o));
    if (res.passback) {
      return {
        status: 200,
        body: { ok: true, fill: false, passback: true, passback_html: res.passbackHtml, decision: res.decision }
      };
    }
    if (!res.filled) return { status: 204, body: null };
    return { status: 200, body: { ok: true, decision: res.decision } };
  }

  trackImpression(decision, appId, sessionVerified = true) {
    return core.trackEvent(this._cfg(), decision, 'impression', {
      rendered: true,
      publisherType: 'mini_app',
      typeSignals: {
        miniapp_session: {
          platform: 'douyin',
          app_id: appId,
          openid_present: true,
          session_verified: Boolean(sessionVerified)
        }
      }
    });
  }

  trackClick(decision, opts) {
    return core.trackEvent(this._cfg(), decision, 'click', opts);
  }

  reportAd(opts) {
    return core.reportAd(this._cfg(opts && opts.brandId), opts);
  }

  submitCmpReceipt(opts) {
    return core.submitCmpReceipt(this._cfg(opts && opts.brandId), opts);
  }

  releaseOnNoRender(decision, reason = 'no_render') {
    return core.releaseReservation(this._cfg(), decision, reason).then((r) => (r && typeof r.status === 'number' ? r.status : r));
  }
}

module.exports = {
  AdsosDouyinClient,
  buildMiniAppAdRequest,
  parseTrackerProof,
  COMPLIANCE_I18N_LABELS: core.COMPLIANCE_I18N_LABELS,
  sanitizePassbackHtml: core.sanitizePassbackHtml,
  sanitizeStyleTokenValue: core.sanitizeStyleTokenValue,
  resolveZoneControls: core.resolveZoneControls,
  resolveRewardDisplay: core.resolveRewardDisplay,
  recordCreativeClickHide: core.recordCreativeClickHide,
  isCreativeHidden: core.isCreativeHidden,
  clearHiddenCreatives: core.clearHiddenCreatives,
  resolveStyleTokens: core.resolveStyleTokens,
  buildStyleVarString: core.buildStyleVarString,
  resolvePresentation: core.resolvePresentation,
  resolveEventsBatchUrl: core.resolveEventsBatchUrl,
  requestVast: core.requestVast,
  collectMiniAppSession: core.collectMiniAppSession
};
