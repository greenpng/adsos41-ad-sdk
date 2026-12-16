/* AdsOS 4.0 Web Push Service Worker — handles push payloads, click/close beacons, and safe URL opens. */
'use strict';

function isSafeOpenURL(raw) {
  if (!raw || typeof raw !== 'string') return false;
  try {
    var u = new URL(raw, self.location && self.location.origin ? self.location.origin : 'https://localhost');
    return u.protocol === 'https:' || (self.location && u.origin === self.location.origin);
  } catch (e) {
    return false;
  }
}

function sendPushEventBeacon(apiBase, brandId, deliveryId, ev) {
  if (!deliveryId) return Promise.resolve();
  var fallbackOrigin = (typeof self !== 'undefined' && self.location && self.location.origin) ? self.location.origin : '';
  var base = String(apiBase || fallbackOrigin || '').replace(/\/$/, '');
  var url = base + '/v1/push/event';
  var headers = { 'Content-Type': 'application/json' };
  if (brandId) headers['X-AdsOS-Brand-ID'] = brandId;
  return fetch(url, {
    method: 'POST',
    headers: headers,
    body: JSON.stringify({
      brand_id: brandId || '',
      delivery_id: deliveryId,
      event: ev,
    }),
    keepalive: true,
  }).catch(function () {});
}

self.addEventListener('push', function (event) {
  var data = {};
  if (event && event.data) {
    try {
      data = event.data.json();
    } catch (e) {
      data = { title: 'Notification', body: event.data.text ? event.data.text() : '' };
    }
  }
  var title = data.title || 'Sponsored Notification';
  var deliveryId = data.delivery_id || data.deliveryId || '';
  var brandId = data.brand_id || data.brandId || '';
  var apiBase = data.api_base || data.apiBase || (self.location && self.location.origin ? self.location.origin : '');
  var options = {
    body: data.body || '',
    icon: data.icon || data.icon_url || undefined,
    data: {
      delivery_id: deliveryId,
      campaign_id: data.campaign_id || data.campaignId || '',
      brand_id: brandId,
      click_url: data.click_url || data.clickUrl || '',
      api_base: apiBase,
    },
    tag: deliveryId || data.campaign_id || 'adsos-push',
  };
  event.waitUntil(
    self.registration.showNotification(title, options).then(function () {
      return sendPushEventBeacon(options.data.api_base, options.data.brand_id, options.data.delivery_id, 'shown');
    })
  );
});

self.addEventListener('notificationclick', function (event) {
  if (event && event.notification) {
    event.notification.close();
  }
  var d = (event && event.notification && event.notification.data) || {};
  var tasks = [sendPushEventBeacon(d.api_base, d.brand_id, d.delivery_id, 'clicked')];
  if (isSafeOpenURL(d.click_url) && self.clients && typeof self.clients.openWindow === 'function') {
    tasks.push(self.clients.openWindow(d.click_url).catch(function () {}));
  }
  event.waitUntil(Promise.all(tasks));
});

self.addEventListener('notificationclose', function (event) {
  var d = (event && event.notification && event.notification.data) || {};
  event.waitUntil(sendPushEventBeacon(d.api_base, d.brand_id, d.delivery_id, 'closed'));
});

if (typeof module === 'object' && module.exports) {
  module.exports = { isSafeOpenURL: isSafeOpenURL, sendPushEventBeacon: sendPushEventBeacon };
}
