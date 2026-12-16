___TERMS_OF_SERVICE___

AdsOS 4.0 Universal Google Tag Manager Custom Template — MIT License.

___INFO___

{
  "type": "TAG",
  "id": "cvt_adsos4_universal",
  "version": 1,
  "securityGroups": [],
  "displayName": "AdsOS 4 Universal Ad & CMP Tag",
  "brand": {
    "id": "adsos4",
    "displayName": "AdsOS 4",
    "thumbnail": ""
  },
  "description": "Loads AdsOS 4 Universal SDK + WCAG 2.2 AA 10-language CMP with multi-brand routing.",
  "containerContexts": ["WEB"],
  "categories": ["ADVERTISING"]
}

___TEMPLATE_PARAMETERS___

[
  {"type": "TEXT", "name": "displayOrigin", "displayName": "Display Origin (https://...)", "simpleValueType": true},
  {"type": "TEXT", "name": "proxyOrigin", "displayName": "First-Party Proxy Base URL (optional)", "simpleValueType": true, "defaultValue": ""},
  {"type": "TEXT", "name": "brandId", "displayName": "Brand ID (optional; leave empty for host routing)", "simpleValueType": true, "defaultValue": ""},
  {"type": "TEXT", "name": "siteId", "displayName": "Site ID", "simpleValueType": true},
  {"type": "TEXT", "name": "zoneId", "displayName": "Zone ID", "simpleValueType": true},
  {"type": "CHECKBOX", "name": "reportEnabled", "checkboxText": "Enable Report / Mute Ad Control", "simpleValueType": true, "defaultValue": true},
  {"type": "SELECT", "name": "cmpMode", "displayName": "CMP Mode", "selectItems": [
    {"value": "auto", "displayValue": "Auto"},
    {"value": "modal", "displayValue": "Modal"},
    {"value": "off", "displayValue": "Off"}
  ], "simpleValueType": true, "defaultValue": "auto"},
  {"type": "TEXT", "name": "locale", "displayName": "Locale (auto or 10 supported)", "simpleValueType": true, "defaultValue": "auto"}
]

___SANDBOXED_JS_FOR_WEB_TEMPLATE___

const injectScript = require('injectScript');
const encodeUriComponent = require('encodeUriComponent');
const isConsentGranted = require('isConsentGranted');
const addConsentListener = require('addConsentListener');
const setInWindow = require('setInWindow');
const callInWindow = require('callInWindow');
const copyFromWindow = require('copyFromWindow');

const origin = (data.proxyOrigin || data.displayOrigin || '').replace(/\/+$/, '');
if (!origin) {
  data.gtmOnFailure();
  return;
}

const brandId = data.brandId || '';
const siteId = data.siteId || '';
const zoneId = data.zoneId || '';
const cmpMode = data.cmpMode || 'auto';
const locale = data.locale || 'auto';
const reportEnabled = data.reportEnabled !== false;

const readConsentModeV2 = () => ({
  ad_storage: isConsentGranted('ad_storage') ? 'granted' : 'denied',
  ad_user_data: isConsentGranted('ad_user_data') ? 'granted' : 'denied',
  ad_personalization: isConsentGranted('ad_personalization') ? 'granted' : 'denied',
  analytics_storage: isConsentGranted('analytics_storage') ? 'granted' : 'denied'
});

let consentModeV2 = readConsentModeV2();

const buildTagConfig = () => ({
  endpoint: origin,
  brandId: brandId,
  siteId: siteId,
  zoneId: zoneId,
  cmp: cmpMode,
  locale: locale,
  reportEnabled: reportEnabled,
  consentModeV2: consentModeV2,
  attributes: {
    'data-brand': brandId,
    'data-site': siteId,
    'data-zone': zoneId,
    'data-cmp': cmpMode,
    'data-locale': locale
  }
});

setInWindow('__ADSOS4_GTM_CONFIG__', buildTagConfig(), true);

const syncConsentUpdate = () => {
  consentModeV2 = readConsentModeV2();
  setInWindow('__ADSOS4_GTM_CONFIG__', buildTagConfig(), true);
  if (copyFromWindow('AdsosCMP')) {
    callInWindow('AdsosCMP.savePreferences', {
      personalized: consentModeV2.ad_personalization === 'granted',
      consentModeV2: consentModeV2
    });
  }
};

addConsentListener('ad_storage', syncConsentUpdate);
addConsentListener('ad_user_data', syncConsentUpdate);
addConsentListener('ad_personalization', syncConsentUpdate);
addConsentListener('analytics_storage', syncConsentUpdate);

const scriptUrl =
  origin +
  '/sdk/adsos4-universal.js' +
  '?site=' + encodeUriComponent(siteId) +
  '&zone=' + encodeUriComponent(zoneId) +
  '&cmp=' + encodeUriComponent(cmpMode) +
  '&locale=' + encodeUriComponent(locale) +
  (brandId ? '&brand=' + encodeUriComponent(brandId) : '');

injectScript(
  scriptUrl,
  function () {
    const tagEl = callInWindow('document.querySelector', 'script[src*="/sdk/adsos4-universal.js"]');
    if (tagEl && typeof tagEl.setAttribute === 'function') {
      tagEl.setAttribute('data-brand', brandId);
      tagEl.setAttribute('data-site', siteId);
      tagEl.setAttribute('data-zone', zoneId);
      tagEl.setAttribute('data-cmp', cmpMode);
      tagEl.setAttribute('data-locale', locale);
    }
    if (copyFromWindow('AdsosUniversal')) {
      callInWindow('AdsosUniversal.mountConfig', {
        endpoint: origin,
        brandId: brandId,
        siteId: siteId,
        zoneId: zoneId,
        cmp: cmpMode,
        locale: locale,
        reportEnabled: reportEnabled,
        consentModeV2: consentModeV2
      });
    }
    data.gtmOnSuccess();
  },
  data.gtmOnFailure,
  'adsos4-universal'
);

___WEB_PERMISSIONS___

[
  {
    "instance": {
      "key": {
        "publicId": "inject_script",
        "versionId": "1"
      },
      "param": [
        {
          "key": "urls",
          "value": {
            "type": 2,
            "listItem": [
              {"type": 1, "string": "https://*/sdk/*"}
            ]
          }
        }
      ]
    },
    "clientAnnotations": {
      "isRequiredByUser": true
    },
    "isRequired": true
  },
  {
    "instance": {
      "key": {
        "publicId": "access_consent",
        "versionId": "1"
      },
      "param": [
        {
          "key": "consentTypes",
          "value": {
            "type": 2,
            "listItem": [
              {"type": 3, "mapKey": [{"type": 1, "string": "consentType"}, {"type": 1, "string": "read"}, {"type": 1, "string": "write"}], "mapValue": [{"type": 1, "string": "ad_storage"}, {"type": 8, "boolean": true}, {"type": 8, "boolean": false}]},
              {"type": 3, "mapKey": [{"type": 1, "string": "consentType"}, {"type": 1, "string": "read"}, {"type": 1, "string": "write"}], "mapValue": [{"type": 1, "string": "ad_user_data"}, {"type": 8, "boolean": true}, {"type": 8, "boolean": false}]},
              {"type": 3, "mapKey": [{"type": 1, "string": "consentType"}, {"type": 1, "string": "read"}, {"type": 1, "string": "write"}], "mapValue": [{"type": 1, "string": "ad_personalization"}, {"type": 8, "boolean": true}, {"type": 8, "boolean": false}]},
              {"type": 3, "mapKey": [{"type": 1, "string": "consentType"}, {"type": 1, "string": "read"}, {"type": 1, "string": "write"}], "mapValue": [{"type": 1, "string": "analytics_storage"}, {"type": 8, "boolean": true}, {"type": 8, "boolean": false}]}
            ]
          }
        }
      ]
    },
    "clientAnnotations": {
      "isRequiredByUser": true
    },
    "isRequired": true
  },
  {
    "instance": {
      "key": {
        "publicId": "access_globals",
        "versionId": "1"
      },
      "param": [
        {
          "key": "keys",
          "value": {
            "type": 2,
            "listItem": [
              {"type": 3, "mapKey": [{"type": 1, "string": "key"}, {"type": 1, "string": "read"}, {"type": 1, "string": "write"}, {"type": 1, "string": "execute"}], "mapValue": [{"type": 1, "string": "__ADSOS4_GTM_CONFIG__"}, {"type": 8, "boolean": true}, {"type": 8, "boolean": true}, {"type": 8, "boolean": false}]},
              {"type": 3, "mapKey": [{"type": 1, "string": "key"}, {"type": 1, "string": "read"}, {"type": 1, "string": "write"}, {"type": 1, "string": "execute"}], "mapValue": [{"type": 1, "string": "AdsosUniversal.mountConfig"}, {"type": 8, "boolean": true}, {"type": 8, "boolean": false}, {"type": 8, "boolean": true}]},
              {"type": 3, "mapKey": [{"type": 1, "string": "key"}, {"type": 1, "string": "read"}, {"type": 1, "string": "write"}, {"type": 1, "string": "execute"}], "mapValue": [{"type": 1, "string": "AdsosCMP.savePreferences"}, {"type": 8, "boolean": true}, {"type": 8, "boolean": false}, {"type": 8, "boolean": true}]},
              {"type": 3, "mapKey": [{"type": 1, "string": "key"}, {"type": 1, "string": "read"}, {"type": 1, "string": "write"}, {"type": 1, "string": "execute"}], "mapValue": [{"type": 1, "string": "document.querySelector"}, {"type": 8, "boolean": true}, {"type": 8, "boolean": false}, {"type": 8, "boolean": true}]}
            ]
          }
        }
      ]
    },
    "clientAnnotations": {
      "isRequiredByUser": true
    },
    "isRequired": true
  }
]

___TESTS___

scenarios: []
