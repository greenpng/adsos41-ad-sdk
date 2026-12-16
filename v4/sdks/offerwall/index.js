'use strict';

function buildOfferwallAdRequest(opts) {
  const o = opts || {};
  const brand = String(o.brandId || '').trim();
  const payload = {
    requestId: o.requestId || 'ow_' + Date.now(),
    siteId: o.siteId,
    zoneId: o.zoneId,
    publisherId: o.publisherId,
    presentation: o.presentation || 'rewarded_card',
    userKey: o.userId || o.userKey || '',
    consent: o.consent || { region: 'NONE', withdrawn: false, denied: false },
    device: { type: o.deviceType || 'mobile', language: o.language || 'en' }
  };
  if (brand) payload.brand_id = brand;
  return payload;
}

class AdsosOfferwallClient {
  constructor(endpoint, brandId = '') {
    this.endpoint = String(endpoint || '').replace(/\/+$/, '');
    this.brandId = String(brandId || '').trim();
  }

  async _post(path, payload, brandOverride) {
    const brand = String(brandOverride !== undefined ? brandOverride : this.brandId).trim();
    const headers = { 'Content-Type': 'application/json' };
    if (brand) headers['X-AdsOS-Brand-ID'] = brand;
    const res = await fetch(this.endpoint + path, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload)
    });
    const body = res.status === 204 ? null : await res.json().catch(() => null);
    return { status: res.status, body };
  }

  requestOffer(opts) {
    const o = opts || {};
    return this._post('/v1/ad/request', buildOfferwallAdRequest(o), o.brandId);
  }

  submitTaskCallback(opts) {
    const o = opts || {};
    const brand = String(o.brandId !== undefined ? o.brandId : this.brandId).trim();
    const payload = {
      publisher_id: o.publisherId,
      site_id: o.siteId || '',
      zone_id: o.zoneId || '',
      campaign_id: o.campaignId || '',
      task_id: o.taskId,
      user_id: o.userId,
      nonce: o.nonce,
      payout_micros: o.payoutMicros || 0,
      currency: o.currency || 'USD',
      signature: o.signature || ''
    };
    if (brand) payload.brand_id = brand;
    return this._post('/v1/offerwall/callback', payload, brand);
  }

  reportAd(opts) {
    const o = opts || {};
    const brand = String(o.brandId !== undefined ? o.brandId : this.brandId).trim();
    const payload = {
      request_id: o.requestId || '',
      campaign_id: o.campaignId || '',
      creative_id: o.creativeId || '',
      site_id: o.siteId || '',
      zone_id: o.zoneId || '',
      publisher_id: o.publisherId || '',
      reason_code: o.reasonCode || 'misleading',
      action: o.action || 'report',
      comment: o.comment || '',
      user_key: o.userKey || ''
    };
    if (brand) payload.brand_id = brand;
    return this._post('/v1/public/ad-feedback', payload, brand);
  }

  submitCmpReceipt(opts) {
    const o = opts || {};
    const brand = String(o.brandId !== undefined ? o.brandId : this.brandId).trim();
    const payload = {
      receipt_id: o.receiptId || '',
      site_id: o.siteId || '',
      zone_id: o.zoneId || '',
      user_key: o.userKey || '',
      cmp_vendor: o.cmpVendor || 'offerwall',
      consent_mode: o.consentMode || 'unknown',
      region: o.region || 'NONE',
      gdpr_applies: Boolean(o.gdprApplies),
      tcf_string: o.tcfString || '',
      us_privacy: o.usPrivacy || '',
      gpp_string: o.gppString || ''
    };
    if (brand) payload.brand_id = brand;
    return this._post('/v1/public/cmp/receipt', payload, brand);
  }
}

module.exports = { AdsosOfferwallClient, buildOfferwallAdRequest };
