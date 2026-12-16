'use strict';

const core = require('../miniprogram/wechat/index.js');

const AD_REQUEST_PATH = '/v1/ad/request';

function buildMiniAppAdRequest(opts) {
  const o = opts || {};
  const brand = String(o.brandId || '').trim();
  const payload = {
    requestId: o.requestId || 'wx_' + Date.now(),
    siteId: o.siteId,
    zoneId: o.zoneId,
    publisherId: o.publisherId,
    userKey: o.openId || o.userKey || '',
    consent: core.normalizeConsent(o.consent || { region: 'NONE', withdrawn: false, denied: false }),
    device: { type: 'mobile', os: 'wechat_miniapp', language: o.language || 'zh-CN' }
  };
  if (brand) payload.brand_id = brand;
  return payload;
}

function parseTrackerProof(trackerUrl) {
  return core.parseProof(trackerUrl || '');
}

class AdsosWeChatClient {
  constructor(endpoint, transport, brandId = '') {
    this.endpoint = String(endpoint || '').replace(/\/+$/, '');
    this.transport = transport || (typeof wx !== 'undefined' ? wx.request.bind(wx) : null);
    this.brandId = String(brandId || '').trim();
  }

  _cfg(brandOverride) {
    const self = this;
    const brand = String(brandOverride !== undefined ? brandOverride : this.brandId).trim();
    return {
      endpoint: this.endpoint,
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
          if (!self.transport) return reject(new Error('wechat_transport_unavailable'));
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

  _post(path, data, brandOverride) {
    const brand = String(brandOverride !== undefined ? brandOverride : this.brandId).trim();
    const headers = { 'Content-Type': 'application/json' };
    if (brand) headers['X-AdsOS-Brand-ID'] = brand;
    return this._cfg(brand).request({
      url: this.endpoint + path,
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
          platform: 'wechat',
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
  AdsosWeChatClient,
  buildMiniAppAdRequest,
  parseTrackerProof,
  COMPLIANCE_I18N_LABELS: core.COMPLIANCE_I18N_LABELS,
  sanitizePassbackHtml: core.sanitizePassbackHtml,
  requestVast: core.requestVast
};
