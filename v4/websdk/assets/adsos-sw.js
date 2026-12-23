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

function getAllowedApiOrigins(extraAllowed) {
  var out = [];
  var fallbackOrigin = (typeof self !== 'undefined' && self.location && self.location.origin) ? self.location.origin : '';
  if (fallbackOrigin && fallbackOrigin !== 'null') {
    out.push(fallbackOrigin);
  }
  var configured = [];
  if (Array.isArray(extraAllowed)) {
    configured = configured.concat(extraAllowed);
  }
  if (typeof self !== 'undefined' && Array.isArray(self.__ADSOS_ALLOWED_API_ORIGINS__)) {
    configured = configured.concat(self.__ADSOS_ALLOWED_API_ORIGINS__);
  }
  for (var i = 0; i < configured.length; i++) {
    var entry = configured[i];
    if (!entry || typeof entry !== 'string') continue;
    try {
      var parsed = new URL(entry);
      if (parsed.protocol === 'https:' && !parsed.username && !parsed.password && out.indexOf(parsed.origin) === -1) {
        out.push(parsed.origin);
      }
    } catch (e) {
      // Ignore malformed allowlist entry.
    }
  }
  return out;
}

function resolveSafeApiBase(raw, allowedOrigins) {
  var fallbackOrigin = (typeof self !== 'undefined' && self.location && self.location.origin) ? self.location.origin : '';
  var candidate = (typeof raw === 'string' && raw.trim()) ? raw.trim() : fallbackOrigin;
  if (!candidate) return '';
  try {
    var u = new URL(candidate, fallbackOrigin || undefined);
    if (u.username || u.password) return '';
    var sameOrigin = Boolean(fallbackOrigin && fallbackOrigin !== 'null' && u.origin === fallbackOrigin);
    if (u.protocol !== 'https:' && !sameOrigin) {
      return '';
    }
    var allowed = getAllowedApiOrigins(allowedOrigins);
    if (allowed.length > 0 && allowed.indexOf(u.origin) === -1) {
      return '';
    }
    if (allowed.length === 0 && u.protocol !== 'https:') {
      return '';
    }
    var cleanPath = u.pathname ? u.pathname.replace(/\/+$/, '') : '';
    return u.origin + cleanPath;
  } catch (e) {
    return '';
  }
}

function sendPushEventBeacon(apiBase, brandId, deliveryId, ev, options) {
  if (!deliveryId) return Promise.resolve({ ok: false, skipped: true, reason: 'missing_delivery_id' });
  var base = resolveSafeApiBase(apiBase, options && options.allowedOrigins);
  if (!base) {
    if (typeof console !== 'undefined' && typeof console.warn === 'function') {
      console.warn('adsos-sw: rejected untrusted api_base for push event beacon', {
        event: ev,
        delivery_id: deliveryId,
      });
    }
    return Promise.resolve({ ok: false, skipped: true, reason: 'untrusted_api_base' });
  }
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
  }).then(function (res) {
    if (!res || !res.ok) {
      var status = res && typeof res.status === 'number' ? res.status : 0;
      if (typeof console !== 'undefined' && typeof console.warn === 'function') {
        console.warn('adsos-sw: push event beacon non-ok response', {
          event: ev,
          delivery_id: deliveryId,
          status: status,
        });
      }
      return { ok: false, status: status, reason: 'http_error' };
    }
    return { ok: true, status: res.status };
  }).catch(function (err) {
    var msg = err && err.message ? err.message : String(err);
    if (typeof console !== 'undefined' && typeof console.error === 'function') {
      console.error('adsos-sw: push event beacon delivery failed', {
        event: ev,
        delivery_id: deliveryId,
        error: msg,
      });
    }
    return { ok: false, reason: 'network_error', error: msg };
  });
}

if (typeof self !== 'undefined' && typeof self.addEventListener === 'function') {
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
    var safeApiBase = resolveSafeApiBase(data.api_base || data.apiBase || '');
    var options = {
      body: data.body || '',
      icon: data.icon || data.icon_url || undefined,
      data: {
        delivery_id: deliveryId,
        campaign_id: data.campaign_id || data.campaignId || '',
        brand_id: brandId,
        click_url: data.click_url || data.clickUrl || '',
        api_base: safeApiBase,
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
      tasks.push(
        self.clients.openWindow(d.click_url).catch(function (err) {
          if (typeof console !== 'undefined' && typeof console.error === 'function') {
            console.error('adsos-sw: openWindow failed', { error: err && err.message ? err.message : String(err) });
          }
        })
      );
    }
    event.waitUntil(Promise.all(tasks));
  });

  self.addEventListener('notificationclose', function (event) {
    var d = (event && event.notification && event.notification.data) || {};
    event.waitUntil(sendPushEventBeacon(d.api_base, d.brand_id, d.delivery_id, 'closed'));
  });
}

if (typeof module === 'object' && module.exports) {
  module.exports = {
    isSafeOpenURL: isSafeOpenURL,
    resolveSafeApiBase: resolveSafeApiBase,
    sendPushEventBeacon: sendPushEventBeacon,
  };
}
