#!/usr/bin/env node
/**
 * AdsOS 4.1 Transparent SDK Wire-Contract Recording & Differential Proxy.
 *
 * Sits transparently between REAL SDK runtimes (Web/Playwright, WeChat/Alipay/Douyin,
 * Offerwall, React Native, Cocos/Cocos-Creator, Uni-App, Android Kotlin/JVM, iOS Swift,
 * Flutter Dart, Unity C#) and a live ad-display origin, enforcing 4 strict wire invariants:
 *
 *   1. Zero unknown or misplaced JSON request fields vs authoritative ad-display Go structs
 *      (types.go, http.go, trackers.go, commercial_endpoints.go, openrtb.go,
 *       wave8_pubtypes_billing.go, wave6_retargeting_dpa.go, verification.go, wave16_sync.go).
 *      Explicitly detects misplaced fields such as `device.app_bundle` (must be top-level `appId`).
 *   2. Zero unexpanded macros (`{...}`, `%7B...%7D`, `%%...%%`, `${...}`) in any 200/302 JSON
 *      response, Location / X-AdsOS-Fallback-URL header, rendered HTML, or VAST/VMAP XML.
 *   3. Strict external `X-AdsOS-No-Fill-Reason` header & public no-fill/passback `reason`
 *      allowlist (LOG-01: NO_AD | NOT_ELIGIBLE | SLOT_CONFIG | CONSENT_REQUIRED | SERVICE_BUSY;
 *      never leaking internal antifraud/budget/pacing/freeze codes).
 *   4. PIPL consent honesty check (IR-05: denied/withdrawn consent MUST NOT send
 *      `piplConsent=true`, `pipl_consent=true`, or cross-border consent true).
 *
 * Emits a machine-verifiable JSON diff report with:
 *   unknown_client_fields == 0
 *   unexpanded_macros == 0
 *   leaked_internal_reasons == 0
 *   pipl_consent_violations == 0
 *
 * Usage:
 *   node tools/sdk_wire_contract_proxy.mjs --upstream https://display.example --port 18787 --report-out report.json
 *   node tools/sdk_wire_contract_proxy.mjs --self-test
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Authoritative LOG-01 5-value public no-fill allowlist (services/ad-display/src/display/public_redaction.go).
export const PUBLIC_NO_FILL_ALLOWLIST = new Set([
  'NO_AD',
  'NOT_ELIGIBLE',
  'SLOT_CONFIG',
  'CONSENT_REQUIRED',
  'SERVICE_BUSY',
]);

// Reusable nested struct schemas mirroring services/ad-display/src/display/types.go & verticals.go.
const DEVICE_ATTESTATION_SCHEMA = {
  fields: new Set(['platform', 'kind', 'token', 'timestamp', 'app_id', 'session_id']),
};

const CLIENT_HINTS_SCHEMA = {
  fields: new Set(['ua', 'mobile', 'platform', 'platform_version', 'model', 'arch', 'bitness', 'full_version_list']),
};

const DEVICE_CONTEXT_SCHEMA = {
  fields: new Set([
    'type',
    'language',
    'languages',
    'width',
    'height',
    'os',
    'osVersion',
    'browser',
    'browserVersion',
    'brand',
    'model',
    'isMobile',
    'isBot',
    'deviceSource',
    'clientHints',
    'screenBucket',
    'webdriver',
    'integrity',
    'attestation',
  ]),
  nested: {
    attestation: DEVICE_ATTESTATION_SCHEMA,
    clientHints: CLIENT_HINTS_SCHEMA,
  },
  misplacedHints: {
    app_bundle: 'Use top-level `appId` (or `app_id`) instead of `device.app_bundle` (DeviceContext ignores app_bundle)',
    appBundle: 'Use top-level `appId` (or `app_id`) instead of `device.appBundle` (DeviceContext ignores appBundle)',
    bundle_id: 'Use top-level `appId` instead of `device.bundle_id`',
    bundleId: 'Use top-level `appId` instead of `device.bundleId`',
    app_id: 'Use top-level `appId` or `device.attestation.app_id` instead of `device.app_id`',
    appId: 'Use top-level `appId` instead of `device.appId`',
  },
};

const GEO_CONTEXT_SCHEMA = {
  fields: new Set(['country', 'region', 'city', 'asn', 'isp', 'connectionType', 'lat', 'lng', 'lon']),
};

const CONSENT_SIGNAL_SCHEMA = {
  fields: new Set([
    'region',
    'consent_country',
    'consentCountry',
    'tcf',
    'gpp',
    'gppSid',
    'ccpa',
    'gpc',
    'consentModeV2',
    'piplConsent',
    'piplCrossBorderConsent',
    'coppaChildDirected',
    'visitorAge',
    'purposeConsents',
    'withdrawn',
    'denied',
  ]),
  freeformFields: new Set(['consentModeV2']),
  misplacedHints: {
    gpp_sid: 'Use `consent.gppSid` (camelCase) inside ConsentSignal',
    pipl_consent: 'Use `consent.piplConsent` (camelCase) inside ConsentSignal',
    coppa_child_directed: 'Use `consent.coppaChildDirected` (camelCase) inside ConsentSignal',
    visitor_age: 'Use `consent.visitorAge` (camelCase) inside ConsentSignal',
  },
};

const RETAIL_CONTEXT_SCHEMA = {
  fields: new Set(['retailer_id', 'sku_ids', 'category_path', 'search_query']),
};

const OFFLINE_DOM_SAMPLE_SCHEMA = {
  fields: new Set([
    'width',
    'height',
    'x',
    'y',
    'hidden',
    'stacked_occluded',
    'slots_on_page',
    'refresh_interval_sec',
  ]),
};

const TRACK_EVENT_INPUT_SCHEMA = {
  fields: new Set([
    'brand_id',
    'request_id',
    'event_id',
    'event_type',
    'exp',
    'sig',
    'probe_session_id',
    'sealed_evidence',
    'rendered',
    'prefetch',
    'visible_ratio_bps',
    'continuous_visible_ms',
    'page_visible',
    'occluded',
    'stacked_occluded',
    'iframe_depth',
    'time_to_click_ms',
    'completion_pct_bps',
    'promo_code',
    'sub1',
    'sub2',
    'sub3',
    'sub4',
    'sub5',
    'ip_country',
    'ip_class',
    'first_viewable_at',
    'view_anchor_sig',
    'reason',
    'publisher_type',
    'type_signals',
    'mobile_signals',
    'miniapp_session',
    'interaction',
    'dom_sample',
    'dom_sample_seq',
    'muted',
    'viewport_px_seen',
  ]),
  nested: {
    dom_sample: OFFLINE_DOM_SAMPLE_SCHEMA,
  },
  freeformFields: new Set(['type_signals', 'mobile_signals', 'miniapp_session']),
  misplacedHints: {
    requestId: 'Use snake_case `request_id` on trackEventInput',
    eventType: 'Use snake_case `event_type` on trackEventInput',
    eventId: 'Use snake_case `event_id` on trackEventInput',
    visibleRatioBps: 'Use snake_case `visible_ratio_bps` on trackEventInput',
    continuousVisibleMs: 'Use snake_case `continuous_visible_ms` on trackEventInput',
    pageVisible: 'Use snake_case `page_visible` on trackEventInput',
    viewAnchorSig: 'Use snake_case `view_anchor_sig` on trackEventInput',
    firstViewableAt: 'Use snake_case `first_viewable_at` on trackEventInput',
    timeToClickMs: 'Use snake_case `time_to_click_ms` on trackEventInput',
  },
};

const SPC_SLOT_SCHEMA = {
  fields: new Set([
    'slotId',
    'zoneId',
    'zone_id',
    'presentation',
    'format',
    'width',
    'height',
    'allowedSizes',
    'allowed_sizes',
    'containerWidth',
    'container_width',
    'companionGroup',
    'sandbox',
  ]),
};

const PREBID_GDPR_SCHEMA = {
  fields: new Set(['gdprApplies', 'consentString']),
};

const PREBID_BID_UNIT_SCHEMA = {
  fields: new Set([
    'bidId',
    'zoneId',
    'zone_id',
    'sizes',
    'bidFloor',
    'bidFloorCurrency',
    'mediaType',
    'mediaTypes',
  ]),
  freeformFields: new Set(['mediaTypes']),
};

// Authoritative endpoint request contracts keyed by normalized pathname.
export const WIRE_CONTRACTS = {
  '/v1/ad/request': {
    fields: new Set([
      'requestId',
      'request_id',
      'brand_id',
      'brandId',
      'country',
      'siteId',
      'site_id',
      'zoneId',
      'zone_id',
      'publisherId',
      'publisher_id',
      'pageUrl',
      'page_url',
      'referrer',
      'userAgent',
      'userKey',
      'user_key',
      'buyerUid',
      'buyer_uid',
      'sessionId',
      'session_id',
      'probe_session_id',
      'probeSessionId',
      'sealed_evidence',
      'sealedEvidence',
      'visitorId',
      'device',
      'geo',
      'keywords',
      'customKv',
      'custom_kv',
      'kv',
      'consent',
      'cmp_receipt_id',
      'cmpReceiptId',
      'consent_country',
      'consentCountry',
      'gdpr',
      'gdpr_consent',
      'gpp',
      'gpp_sid',
      'dealId',
      'deal_id',
      'presentation',
      'companionGroup',
      'format',
      'width',
      'height',
      'allowedSizes',
      'allowed_sizes',
      'containerWidth',
      'container_width',
      'test',
      'retail_context',
      'retailContext',
      'pageTitle',
      'page_title',
      'metaKeywords',
      'meta_keywords',
      'pageSnippet',
      'page_snippet',
      'bcat',
      'badv',
      'bapp',
      'siteCategories',
      'site_categories',
      'appId',
      'app_id',
      'sandbox',
      'sub1',
      'sub2',
      'sub3',
      'sub4',
      'sub5',
      'promo_code',
      'promoCode',
      'mobile_signals',
      'miniapp_session',
    ]),
    nested: {
      device: DEVICE_CONTEXT_SCHEMA,
      geo: GEO_CONTEXT_SCHEMA,
      consent: CONSENT_SIGNAL_SCHEMA,
      retail_context: RETAIL_CONTEXT_SCHEMA,
      retailContext: RETAIL_CONTEXT_SCHEMA,
    },
    freeformFields: new Set(['customKv', 'custom_kv', 'kv', 'mobile_signals', 'miniapp_session']),
    misplacedHints: {
      app_bundle: 'Use top-level `appId` (or `app_id`) instead of `app_bundle`',
      appBundle: 'Use top-level `appId` (or `app_id`) instead of `appBundle`',
      visitor_id: 'Use camelCase `visitorId` on /v1/ad/request',
    },
  },

  '/v1/bid': {
    fields: new Set([
      'brand_id',
      'site_id',
      'zone_id',
      'publisher_id',
      'user_key',
      'buyer_uid',
      'session_id',
      'probe_session_id',
      'sealed_evidence',
      'device',
      'geo',
      'keywords',
      'consent',
      'gdpr',
      'gdpr_consent',
      'gpp',
      'gpp_sid',
      'deal_id',
      'page_url',
      'retail_context',
    ]),
    nested: {
      device: DEVICE_CONTEXT_SCHEMA,
      geo: GEO_CONTEXT_SCHEMA,
      consent: CONSENT_SIGNAL_SCHEMA,
      retail_context: RETAIL_CONTEXT_SCHEMA,
    },
  },

  '/v1/spc': {
    fields: new Set([
      'brand_id',
      'brandId',
      'country',
      'siteId',
      'site_id',
      'publisherId',
      'publisher_id',
      'pageUrl',
      'referrer',
      'userAgent',
      'userKey',
      'visitorId',
      'sessionId',
      'probe_session_id',
      'sealed_evidence',
      'device',
      'geo',
      'keywords',
      'customKv',
      'consent',
      'cmp_receipt_id',
      'cmpReceiptId',
      'slots',
    ]),
    nested: {
      device: DEVICE_CONTEXT_SCHEMA,
      geo: GEO_CONTEXT_SCHEMA,
      consent: CONSENT_SIGNAL_SCHEMA,
    },
    arrayItemNested: {
      slots: SPC_SLOT_SCHEMA,
    },
    freeformFields: new Set(['customKv']),
  },

  '/v1/events/batch': {
    fields: new Set(['brand_id', 'events']),
    arrayItemNested: {
      events: TRACK_EVENT_INPUT_SCHEMA,
    },
  },

  '/v1/events': TRACK_EVENT_INPUT_SCHEMA,

  '/v1/s2s/postback': {
    fields: new Set([
      'tracker_id',
      'advertiser_id',
      'click_id',
      'tx_id',
      'conversion_id',
      'event_type',
      'payout',
      'payout_micros',
      'value_micros',
      'amount_micros',
      'currency',
      'promo_code',
      'sub1',
      'sub2',
      'sub3',
      'sub4',
      'sub5',
      'custom_vars',
      'order_id',
      'sku',
      'category',
      'occurred_at',
      'consent',
      'probe_session_id',
      'sealed_evidence',
      'refund_id',
      'refund_gmv_micros',
      'user_ip',
      'user_ua',
    ]),
    nested: {
      consent: CONSENT_SIGNAL_SCHEMA,
    },
    freeformFields: new Set(['custom_vars']),
  },

  '/v1/reservations/release': {
    fields: new Set(['brand_id', 'request_id', 'exp', 'sig', 'reason']),
  },

  '/v1/prebid/bid': {
    fields: new Set([
      'requestId',
      'brand_id',
      'country',
      'siteId',
      'site_id',
      'publisherId',
      'pageUrl',
      'pageTitle',
      'probe_session_id',
      'sealed_evidence',
      'siteCategories',
      'bcat',
      'badv',
      'bapp',
      'currency',
      'gdprConsent',
      'uspConsent',
      'gppString',
      'gppSid',
      'gpc',
      'consentModeV2',
      'piplConsent',
      'piplCrossBorderConsent',
      'coppaChildDirected',
      'visitorAge',
      'schain',
      'bids',
    ]),
    nested: {
      gdprConsent: PREBID_GDPR_SCHEMA,
    },
    arrayItemNested: {
      bids: PREBID_BID_UNIT_SCHEMA,
    },
    freeformFields: new Set(['consentModeV2', 'schain']),
  },

  '/v1/public/ad-feedback': {
    fields: new Set([
      'brand_id',
      'request_id',
      'campaign_id',
      'creative_id',
      'advertiser_id',
      'publisher_id',
      'zone_id',
      'site_id',
      'action',
      'reason_code',
      'comment',
      'reason_text',
      'user_key',
      'page_url',
    ]),
  },

  '/v1/public/cmp/receipt': {
    fields: new Set([
      'receipt_id',
      'receipt_token',
      'request_id',
      'brand_id',
      'site_id',
      'zone_id',
      'user_key',
      'visitor_id',
      'visitor_sig',
      'cmp_vendor',
      'consent_mode',
      'region',
      'gdpr_applies',
      'gpc',
      'ccpa',
      'us_privacy',
      'gpp_sid',
      'tcf_string',
      'tcf',
      'gpp_string',
      'gpp',
      'consent_mode_v2',
      'pipl_consent',
      'pipl_cross_border_consent',
      'purposes',
    ]),
    freeformFields: new Set(['consent_mode_v2', 'purposes']),
  },

  '/v1/public/privacy/visitor-dsar': {
    fields: new Set([
      'brand_id',
      'action',
      'request_type',
      'cmp_receipt_id',
      'receipt_id',
      'receipt_token',
      'visitor_token',
      'visitor_sig',
      'visitor_key',
      'visitor_id',
      'visitor_terminal_id',
      'visitor_key_hash',
      'subject_hash',
    ]),
  },

  '/v1/offerwall/callback': {
    fields: new Set([
      'brand_id',
      'publisher_id',
      'site_id',
      'zone_id',
      'campaign_id',
      'request_id',
      'user_id',
      'task_id',
      'task_start_token',
      'nonce',
      'currency',
      'payout_micros',
      'signature',
    ]),
  },

  '/v1/offerwall/task-start': {
    fields: new Set([
      'brand_id',
      'publisher_id',
      'site_id',
      'zone_id',
      'campaign_id',
      'request_id',
      'user_id',
      'task_id',
    ]),
  },

  '/v1/track/lp-quality': {
    fields: new Set([
      'adsos_lpt',
      'token',
      'stage',
      'dwell_ms',
      'visible_dwell_ms',
      'max_scroll_pct',
      'engaged_interaction',
      'interaction_count',
      'immediate_bounce',
      'click_to_lp_load_ms',
    ]),
  },

  '/v1/attestation/challenge': {
    fields: new Set(['brand_id', 'platform', 'publisher_id', 'app_id', 'key_id']),
  },

  '/v1/attestation/verify': {
    fields: new Set([
      'brand_id',
      'request_id',
      'zone_id',
      'nonce_id',
      'platform',
      'publisher_id',
      'app_id',
      'package_name',
      'key_id',
      'token',
      'integrity_token',
      'attestation_object',
      'assertion',
      'client_data_hash',
      'counter',
      'code',
      'signature',
      'device_verdicts',
    ]),
  },

  '/v1/retargeting/event': {
    fields: new Set([
      'brand_id',
      'visitor_id',
      'user_key',
      'event_type',
      'url',
      'sku',
      'skus',
      'currency',
      'value_micros',
      'order_id',
    ]),
  },

  '/v1/verification/events': {
    fields: new Set([
      'brand_id',
      'event_id',
      'request_id',
      'campaign_id',
      'creative_id',
      'vendor',
      'viewable',
      'measurable',
      'viewability_state',
      'status',
      'view_time_ms',
      'brand_safe',
      'brand_safety',
      'brand_safety_status',
      'invalid_traffic',
      'raw',
    ]),
    freeformFields: new Set(['raw']),
  },
};

// Alias S2S postback routes share the same Go struct.
WIRE_CONTRACTS['/v1/s2s/conversion'] = WIRE_CONTRACTS['/v1/s2s/postback'];
WIRE_CONTRACTS['/v1/s2s/refund'] = WIRE_CONTRACTS['/v1/s2s/postback'];

// Known AdsOS / OpenRTB macro patterns (zero false positives on CSS `{margin:0}`).
const RE_PERCENT_MACRO = /%%[A-Za-z][A-Za-z0-9_.-]{1,63}%%/g;
const RE_URLENC_BRACE_MACRO = /%7[Bb][A-Za-z][A-Za-z0-9_.-]{1,63}%7[Dd]/g;
const RE_DOLLAR_BRACE_MACRO = /\$\{[A-Za-z][A-Za-z0-9_.-]{1,63}\}/g;
const RE_UPPER_BRACE_MACRO = /\{[A-Z][A-Z0-9_]{1,63}\}/g;
const RE_KNOWN_LOWER_MACRO = new RegExp(
  '\\{(?:clickurl|click_url|clickurl_esc|landing_url|landingurl|click_id|clickid|' +
    'request_id|req_id|auction_id|creative_id|creativeid|advertiser_id|advertiserid|' +
    'cb|cachebuster|zone_id|zoneid|country|gdpr|gdpr_consent|gpp|payout|currency|' +
    'tx_id|event_type|sub[1-5]|publisher_id|site_id|campaign_id|promo_code|' +
    'user_id|visitor_id|timestamp|random)\\}',
  'gi',
);
const RE_URL_ANY_BRACE_MACRO = /\{[A-Za-z][A-Za-z0-9_.-]{1,63}\}/g;

const URL_LIKE_FIELD_RE = /(?:url|uri|href|src|location|redirect|nurl|burl|impression|viewability|click|tracking|progress|complete|fallback)/i;

function isPlainObject(v) {
  return Boolean(v && typeof v === 'object' && !Array.isArray(v));
}

/**
 * Recursively validate a JSON request body against the authoritative Go wire schema.
 * Returns an array of unknown/misplaced field findings.
 */
export function validateRequestFields(pathname, body) {
  const schema = WIRE_CONTRACTS[pathname];
  if (!schema || !isPlainObject(body)) return [];
  const findings = [];

  function walkObject(obj, sc, prefix) {
    for (const key of Object.keys(obj)) {
      const fullPath = prefix ? `${prefix}.${key}` : key;
      if (!sc.fields.has(key)) {
        const hint = (sc.misplacedHints && sc.misplacedHints[key]) || 'field not present in authoritative ad-display Go struct';
        findings.push({ route: pathname, field: fullPath, hint });
        continue;
      }
      if (sc.freeformFields && sc.freeformFields.has(key)) {
        continue;
      }
      const val = obj[key];
      if (sc.nested && sc.nested[key] && isPlainObject(val)) {
        walkObject(val, sc.nested[key], fullPath);
      } else if (sc.arrayItemNested && sc.arrayItemNested[key] && Array.isArray(val)) {
        val.forEach((item, idx) => {
          if (isPlainObject(item)) {
            walkObject(item, sc.arrayItemNested[key], `${fullPath}[${idx}]`);
          }
        });
      }
    }
  }

  walkObject(body, schema, '');
  return findings;
}

/**
 * IR-05 PIPL consent honesty check:
 * Denied or withdrawn consent MUST NEVER emit `piplConsent: true` or `piplCrossBorderConsent: true`.
 */
export function checkPiplConsentHonesty(pathname, body) {
  if (!isPlainObject(body)) return [];
  const violations = [];

  function inspectConsentObj(c, prefix) {
    if (!isPlainObject(c)) return;
    const cmv2Denied = isPlainObject(c.consentModeV2) && c.consentModeV2.ad_personalization === 'denied';
    const isDeniedOrWithdrawn =
      c.denied === true ||
      c.withdrawn === true ||
      (String(c.region || '').toUpperCase() === 'PIPL' && cmv2Denied);
    if (isDeniedOrWithdrawn && c.piplConsent === true) {
      violations.push({
        route: pathname,
        field: `${prefix}.piplConsent`,
        reason: 'IR-05 violation: denied/withdrawn consent sent piplConsent=true',
      });
    }
    if (isDeniedOrWithdrawn && c.piplCrossBorderConsent === true) {
      violations.push({
        route: pathname,
        field: `${prefix}.piplCrossBorderConsent`,
        reason: 'IR-05 violation: denied/withdrawn consent sent piplCrossBorderConsent=true',
      });
    }
  }

  if (isPlainObject(body.consent)) {
    inspectConsentObj(body.consent, 'consent');
  }

  if (pathname === '/v1/public/cmp/receipt') {
    const mode = String(body.consent_mode || '').toLowerCase().trim();
    if ((mode === 'denied' || mode === 'withdrawn') && body.pipl_consent === true) {
      violations.push({
        route: pathname,
        field: 'pipl_consent',
        reason: `IR-05 violation: CMP receipt consent_mode=${mode} sent pipl_consent=true`,
      });
    }
    if ((mode === 'denied' || mode === 'withdrawn') && body.pipl_cross_border_consent === true) {
      violations.push({
        route: pathname,
        field: 'pipl_cross_border_consent',
        reason: `IR-05 violation: CMP receipt consent_mode=${mode} sent pipl_cross_border_consent=true`,
      });
    }
  }

  if (pathname === '/v1/prebid/bid') {
    const cmv2Denied = isPlainObject(body.consentModeV2) && body.consentModeV2.ad_personalization === 'denied';
    if ((body.gpc === true || cmv2Denied) && body.piplConsent === true) {
      violations.push({
        route: pathname,
        field: 'piplConsent',
        reason: 'IR-05 violation: Prebid denied/GPC request sent piplConsent=true',
      });
    }
  }

  return violations;
}

/**
 * Response-side PIPL enforcement:
 * When a PIPL-denied / withdrawn ad request receives HTTP 200 with a filled decision,
 * the decision MUST declare `compliance.privacy_mode === "contextual_only"` (never personalized or omitted).
 */
export function checkPiplResponseCompliance({ pathname, reqJson, status, parsedJson }) {
  if (status !== 200 || !isPlainObject(reqJson) || !isPlainObject(parsedJson)) return [];
  if (pathname !== '/v1/ad/request' && pathname !== '/v1/spc') return [];
  const c = isPlainObject(reqJson.consent) ? reqJson.consent : null;
  if (!c) return [];
  const region = String(c.region || '').toUpperCase().trim();
  const piplDenied =
    region === 'PIPL' &&
    (c.denied === true ||
      c.withdrawn === true ||
      c.piplConsent === false ||
      (isPlainObject(c.consentModeV2) && c.consentModeV2.ad_personalization === 'denied'));
  if (!piplDenied) return [];

  const violations = [];
  const inspectDecision = (dec, label) => {
    if (!isPlainObject(dec) || dec.passback === true) return;
    const pm = isPlainObject(dec.compliance) ? String(dec.compliance.privacy_mode || '').trim() : '';
    if (pm !== 'contextual_only') {
      violations.push({
        route: pathname,
        field: `${label}.compliance.privacy_mode`,
        reason: `IR-05 violation: PIPL-denied HTTP 200 fill returned privacy_mode=${JSON.stringify(pm || null)} (must be "contextual_only")`,
      });
    }
  };

  if (pathname === '/v1/ad/request' && isPlainObject(parsedJson.decision)) {
    inspectDecision(parsedJson.decision, 'decision');
  } else if (pathname === '/v1/spc') {
    const items = Array.isArray(parsedJson.results)
      ? parsedJson.results
      : Array.isArray(parsedJson.slots)
        ? parsedJson.slots
        : [];
    items.forEach((slot, idx) => {
      if (isPlainObject(slot) && isPlainObject(slot.decision)) {
        inspectDecision(slot.decision, `results[${idx}].decision`);
      }
    });
  }
  return violations;
}

// Standard OpenRTB 2.5/2.6 Section 4.4 exchange-side auction macros legitimately
// emitted by a bidder inside nurl/burl/lurl on /v1/prebid/bid or /v1/openrtb2/bid
// (expanded by the SSP/Prebid header-bidder upon auction settlement).
const OPENRTB_EXCHANGE_WIN_MACROS = new Set([
  '${AUCTION_ID}',
  '${AUCTION_BID_ID}',
  '${AUCTION_IMP_ID}',
  '${AUCTION_SEAT_ID}',
  '${AUCTION_AD_ID}',
  '${AUCTION_PRICE}',
  '${AUCTION_CURRENCY}',
  '${AUCTION_LOSS}',
]);

function isOpenRtbExchangeWinNoticePath(pathname, jsonPath) {
  if (pathname !== '/v1/prebid/bid' && pathname !== '/v1/openrtb2/bid') return false;
  return /(?:^|\.)(?:nurl|burl|lurl)$/i.test(String(jsonPath || ''));
}

/**
 * Scan a string for unexpanded ad-serving macros (`{...}`, `%7B...%7D`, `%%...%%`, `${...}`).
 */
export function scanStringForUnexpandedMacros(
  text,
  locationLabel,
  { isUrlLike = false, allowOpenRtbExchangeWinMacros = false } = {},
) {
  const s = String(text || '');
  if (!s) return [];
  const hits = new Set();

  // Scan ${...} first and mask matched spans so ${FOO} is not double-reported as {FOO}.
  let masked = s;
  RE_DOLLAR_BRACE_MACRO.lastIndex = 0;
  masked = masked.replace(RE_DOLLAR_BRACE_MACRO, (m) => {
    if (!(allowOpenRtbExchangeWinMacros && OPENRTB_EXCHANGE_WIN_MACROS.has(m))) {
      hits.add(m);
    }
    return '_'.repeat(m.length);
  });

  for (const re of [RE_PERCENT_MACRO, RE_URLENC_BRACE_MACRO, RE_UPPER_BRACE_MACRO, RE_KNOWN_LOWER_MACRO]) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(masked)) !== null) {
      hits.add(m[0]);
    }
  }

  const looksLikeUrl = isUrlLike || /^https?:\/\//i.test(masked.trim()) || /[?&][a-zA-Z0-9_]+=%7[Bb]/.test(masked);
  if (looksLikeUrl) {
    RE_URL_ANY_BRACE_MACRO.lastIndex = 0;
    let m;
    while ((m = RE_URL_ANY_BRACE_MACRO.exec(masked)) !== null) {
      hits.add(m[0]);
    }
  }

  // Also scan URLs embedded inside HTML href/src attributes or XML CDATA blocks.
  if (masked.includes('<') && (masked.includes('href=') || masked.includes('src=') || masked.includes('CDATA['))) {
    const attrRe = /(?:href|src)\s*=\s*["']([^"']+)["']/gi;
    let am;
    while ((am = attrRe.exec(masked)) !== null) {
      RE_URL_ANY_BRACE_MACRO.lastIndex = 0;
      let bm;
      while ((bm = RE_URL_ANY_BRACE_MACRO.exec(am[1])) !== null) {
        hits.add(bm[0]);
      }
    }
    const cdataRe = /<!\[CDATA\[([\s\S]*?)\]\]>/gi;
    let cm;
    while ((cm = cdataRe.exec(masked)) !== null) {
      if (/^https?:\/\//i.test(cm[1].trim())) {
        RE_URL_ANY_BRACE_MACRO.lastIndex = 0;
        let bm;
        while ((bm = RE_URL_ANY_BRACE_MACRO.exec(cm[1])) !== null) {
          hits.add(bm[0]);
        }
      }
    }
  }

  return Array.from(hits).map((token) => ({
    location: locationLabel,
    token,
    sample: s.slice(0, 180),
  }));
}

/**
 * Recursively scan response headers, JSON trees, HTML, or VAST XML for unexpanded macros.
 */
export function scanResponseForUnexpandedMacros({ pathname, status, headers, rawText, parsedJson }) {
  if (![200, 201, 202, 301, 302, 303, 307, 308].includes(status)) return [];
  // Skip scanning static JavaScript assets under /sdk/ (which legitimately contain template strings / regexes).
  if (pathname.startsWith('/sdk/') || pathname.endsWith('.js') || pathname.endsWith('.wasm') || pathname.endsWith('.png')) {
    return [];
  }

  const findings = [];
  const normHeaders = {};
  for (const [k, v] of Object.entries(headers || {})) {
    normHeaders[k.toLowerCase()] = Array.isArray(v) ? v.join(', ') : String(v || '');
  }

  for (const hdrName of ['location', 'x-adsos-fallback-url']) {
    if (normHeaders[hdrName]) {
      findings.push(
        ...scanStringForUnexpandedMacros(normHeaders[hdrName], `${pathname}:header:${hdrName}`, { isUrlLike: true }),
      );
    }
  }

  if (parsedJson !== null && parsedJson !== undefined) {
    const walkJson = (val, p) => {
      if (typeof val === 'string') {
        const urlLike = URL_LIKE_FIELD_RE.test(p);
        findings.push(
          ...scanStringForUnexpandedMacros(val, `${pathname}:json:${p}`, {
            isUrlLike: urlLike,
            allowOpenRtbExchangeWinMacros: isOpenRtbExchangeWinNoticePath(pathname, p),
          }),
        );
      } else if (Array.isArray(val)) {
        val.forEach((item, idx) => walkJson(item, `${p}[${idx}]`));
      } else if (isPlainObject(val)) {
        for (const [k, v] of Object.entries(val)) {
          walkJson(v, p ? `${p}.${k}` : k);
        }
      }
    };
    walkJson(parsedJson, '');
  } else if (rawText) {
    const ct = normHeaders['content-type'] || '';
    const isHtmlOrXml =
      ct.includes('text/html') ||
      ct.includes('application/xml') ||
      ct.includes('text/xml') ||
      rawText.includes('<VAST') ||
      rawText.includes('<VMAP') ||
      rawText.includes('<html');
    if (isHtmlOrXml || ct.includes('text/plain')) {
      findings.push(...scanStringForUnexpandedMacros(rawText, `${pathname}:body`, { isUrlLike: false }));
    }
  }

  return findings;
}

/**
 * Enforce LOG-01 external X-AdsOS-No-Fill-Reason allowlist on headers and public serving payloads.
 */
export function validateNoFillAllowlist({ pathname, status, headers, parsedJson }) {
  const violations = [];
  const normHeaders = {};
  for (const [k, v] of Object.entries(headers || {})) {
    normHeaders[k.toLowerCase()] = Array.isArray(v) ? v.join(', ') : String(v || '');
  }
  const hdrReason = (normHeaders['x-adsos-no-fill-reason'] || '').trim();
  if (hdrReason && !PUBLIC_NO_FILL_ALLOWLIST.has(hdrReason)) {
    violations.push({
      route: pathname,
      status,
      source: 'header:X-AdsOS-No-Fill-Reason',
      value: hdrReason,
      allowed: Array.from(PUBLIC_NO_FILL_ALLOWLIST),
    });
  }

  const publicServeRoutes = new Set(['/v1/ad/request', '/v1/bid', '/v1/ad/url', '/v1/ad/url/precheck', '/v1/spc']);
  if (publicServeRoutes.has(pathname) && isPlainObject(parsedJson)) {
    if ((parsedJson.fill === false || parsedJson.passback === true || parsedJson.servable === false) && typeof parsedJson.reason === 'string') {
      const r = parsedJson.reason.trim();
      if (r && !PUBLIC_NO_FILL_ALLOWLIST.has(r)) {
        violations.push({
          route: pathname,
          status,
          source: 'json:reason',
          value: r,
          allowed: Array.from(PUBLIC_NO_FILL_ALLOWLIST),
        });
      }
    }
    if (pathname === '/v1/spc') {
      const spcList = Array.isArray(parsedJson.slots)
        ? parsedJson.slots
        : Array.isArray(parsedJson.results)
          ? parsedJson.results
          : [];
      const listKey = Array.isArray(parsedJson.slots) ? 'slots' : 'results';
      spcList.forEach((slot, idx) => {
        if (isPlainObject(slot) && (slot.filled === false || slot.passback === true) && typeof slot.reason === 'string') {
          const r = slot.reason.trim();
          if (r && !PUBLIC_NO_FILL_ALLOWLIST.has(r)) {
            violations.push({
              route: pathname,
              status,
              source: `json:${listKey}[${idx}].reason`,
              value: r,
              allowed: Array.from(PUBLIC_NO_FILL_ALLOWLIST),
            });
          }
        }
      });
    }
  }

  return violations;
}

function normalizeOrigin(originStr) {
  const s = String(originStr || '').trim().replace(/\/+$/, '');
  if (!s) return '';
  try {
    const u = new URL(s);
    return `${u.protocol}//${u.host}`;
  } catch (_) {
    return s;
  }
}

const PLATFORM_ASSET_PATH_RE = /^(?:https?:\/\/[^/\s"'<>]+)?\/(?:media|bundle|hls)\//i;
const PLATFORM_CLICK_PATH_RE = /^(?:https?:\/\/[^/\s"'<>]+)?\/v1\/click(?:\?|$)/i;
const ASSET_URL_KEY_RE = /^(?:imageUrl|image_url|image2xUrl|image_2x_url|iconUrl|icon_url|videoUrl|video_url|audioUrl|audio_url|bundleUrl|bundle_url|videoPosterUrl|video_poster_url|posterUrl|poster_url)$/i;
const CLICK_URL_KEY_RE = /^(?:click|clickUrl|click_url|clickRedirectUrl|click_redirect_url)$/i;

/**
 * Enforce Wave 4A/4B Multi-Domain origin separation when `--expect-cdn-origin`
 * and/or `--expect-click-origin` are configured:
 *   - Every platform media asset URL (`/media/`, `/bundle/`, `/hls/` across imageUrl,
 *     image2xUrl, iconUrl, products[].imageUrl, videoUrl, bundleUrl, srcset, HTML src,
 *     and VAST MediaFile/StaticResource) MUST resolve to `expectCdnOrigin`.
 *   - Every platform click redirect/tracker URL (`/v1/click` across trackers.click,
 *     clickUrl, clickRedirectUrl, HTML href, and VAST ClickThrough/CompanionClickThrough)
 *     MUST resolve to `expectClickOrigin`.
 */
export function validateMultiDomainOrigins({
  pathname,
  status,
  parsedJson,
  rawText,
  expectCdnOrigin = '',
  expectClickOrigin = '',
}) {
  const cdnOrigin = normalizeOrigin(expectCdnOrigin);
  const clickOrigin = normalizeOrigin(expectClickOrigin);
  if (!cdnOrigin && !clickOrigin) return [];
  if (![200, 201, 202].includes(status)) return [];
  if (pathname.startsWith('/sdk/') || pathname.endsWith('.js') || pathname.endsWith('.wasm') || pathname.endsWith('.png')) {
    return [];
  }

  const violations = [];
  const checkAssetUrl = (urlVal, fieldPath) => {
    if (!cdnOrigin) return;
    const u = String(urlVal || '').trim();
    if (!u || !PLATFORM_ASSET_PATH_RE.test(u)) return;
    if (!u.startsWith(`${cdnOrigin}/`)) {
      violations.push({
        kind: 'cdn_origin',
        route: pathname,
        field: fieldPath,
        expected_origin: cdnOrigin,
        actual_url: u.slice(0, 200),
      });
    }
  };
  const checkClickUrl = (urlVal, fieldPath) => {
    if (!clickOrigin) return;
    const u = String(urlVal || '').trim();
    if (!u || !PLATFORM_CLICK_PATH_RE.test(u)) return;
    if (!u.startsWith(`${clickOrigin}/`)) {
      violations.push({
        kind: 'click_origin',
        route: pathname,
        field: fieldPath,
        expected_origin: clickOrigin,
        actual_url: u.slice(0, 200),
      });
    }
  };
  const inspectSrcset = (val, fieldPath) => {
    if (!cdnOrigin) return;
    for (const part of String(val || '').split(',')) {
      const urlTok = part.trim().split(/\s+/)[0];
      if (urlTok) checkAssetUrl(urlTok, fieldPath);
    }
  };
  const inspectMarkup = (markup, fieldPath) => {
    const s = String(markup || '');
    if (!s || !s.includes('<')) return;
    if (cdnOrigin) {
      const srcRe = /\bsrc\s*=\s*["']([^"']+)["']/gi;
      let m;
      while ((m = srcRe.exec(s)) !== null) checkAssetUrl(m[1], `${fieldPath}@src`);
      const srcsetRe = /\bsrcset\s*=\s*["']([^"']+)["']/gi;
      while ((m = srcsetRe.exec(s)) !== null) inspectSrcset(m[1], `${fieldPath}@srcset`);
    }
    if (clickOrigin) {
      const hrefRe = /\bhref\s*=\s*["']([^"']+)["']/gi;
      let m;
      while ((m = hrefRe.exec(s)) !== null) checkClickUrl(m[1], `${fieldPath}@href`);
    }
  };

  if (parsedJson !== null && parsedJson !== undefined) {
    const walk = (val, key, p) => {
      if (typeof val === 'string') {
        if (ASSET_URL_KEY_RE.test(key)) checkAssetUrl(val, p);
        else if (key === 'srcset') inspectSrcset(val, p);
        else if (CLICK_URL_KEY_RE.test(key)) checkClickUrl(val, p);
        else if (key === 'html' || key === 'markup' || key === 'adm') inspectMarkup(val, p);
      } else if (Array.isArray(val)) {
        val.forEach((item, idx) => walk(item, key, `${p}[${idx}]`));
      } else if (isPlainObject(val)) {
        for (const [k, v] of Object.entries(val)) {
          walk(v, k, p ? `${p}.${k}` : k);
        }
      }
    };
    walk(parsedJson, '', '');
  } else if (rawText && (rawText.includes('<VAST') || rawText.includes('<VMAP'))) {
    const tagExtract = (tagName, cb) => {
      const re = new RegExp(`<${tagName}\\b[^>]*>(?:\\s*<!\\[CDATA\\[)?([\\s\\S]*?)(?:\\]\\]>\\s*)?<\\/${tagName}>`, 'gi');
      let m;
      while ((m = re.exec(rawText)) !== null) cb(m[1].trim(), `vast:${tagName}`);
    };
    if (cdnOrigin) {
      for (const t of ['MediaFile', 'StaticResource', 'IFrameResource']) tagExtract(t, checkAssetUrl);
    }
    if (clickOrigin) {
      for (const t of ['ClickThrough', 'ClickTracking', 'CompanionClickThrough']) tagExtract(t, checkClickUrl);
    }
  }

  return violations;
}

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function rewriteOriginInBody(text, upstreamOrigin, proxyOrigin) {
  if (!text || !upstreamOrigin || !proxyOrigin || upstreamOrigin === proxyOrigin) return text;
  const re = new RegExp(escapeRegExp(upstreamOrigin), 'g');
  return text.replace(re, proxyOrigin);
}

/**
 * Start a transparent local HTTP/HTTPS wire-contract differential proxy.
 */
export async function startWireContractProxy(opts) {
  const upstreamUrl = new URL(opts.upstreamOrigin);
  const upstreamOrigin = `${upstreamUrl.protocol}//${upstreamUrl.host}`;
  const bindHost = opts.host || '127.0.0.1';
  const bindPort = typeof opts.port === 'number' ? opts.port : 0;
  const rewriteOrigin = opts.rewriteOrigin !== false;
  const extraCa = opts.upstreamCaFile ? fs.readFileSync(opts.upstreamCaFile) : undefined;
  const expectCdnOrigin = normalizeOrigin(opts.expectCdnOrigin || '');
  const expectClickOrigin = normalizeOrigin(opts.expectClickOrigin || '');

  const state = {
    startedAt: new Date().toISOString(),
    upstreamOrigin,
    proxyOrigin: '',
    expectCdnOrigin,
    expectClickOrigin,
    localPages: new Map(),
    transactions: [],
    unknownFields: [],
    unexpandedMacros: [],
    leakedInternalReasons: [],
    piplConsentViolations: [],
    domainOriginViolations: [],
    routesExercised: {},
    server5xxErrors: 0,
  };

  function buildReport() {
    const unknownCount = state.unknownFields.length;
    const macroCount = state.unexpandedMacros.length;
    const leakedCount = state.leakedInternalReasons.length;
    const piplCount = state.piplConsentViolations.length;
    const domainOriginCount = state.domainOriginViolations.length;
    return {
      schema_version: 'sdk-wire-contract-proxy/v1',
      ok:
        unknownCount === 0 &&
        macroCount === 0 &&
        leakedCount === 0 &&
        piplCount === 0 &&
        domainOriginCount === 0 &&
        state.server5xxErrors === 0,
      started_at: state.startedAt,
      generated_at: new Date().toISOString(),
      upstream_origin: state.upstreamOrigin,
      proxy_origin: state.proxyOrigin,
      expect_cdn_origin: state.expectCdnOrigin,
      expect_click_origin: state.expectClickOrigin,
      total_requests: state.transactions.length,
      unknown_client_fields: unknownCount,
      unexpanded_macros: macroCount,
      leaked_internal_reasons: leakedCount,
      pipl_consent_violations: piplCount,
      domain_origin_violations: domainOriginCount,
      server_5xx_errors: state.server5xxErrors,
      summary: {
        unknown_client_fields: unknownCount,
        unexpanded_macros: macroCount,
        leaked_internal_reasons: leakedCount,
        pipl_consent_violations: piplCount,
        domain_origin_violations: domainOriginCount,
        server_5xx_errors: state.server5xxErrors,
      },
      routes_exercised: state.routesExercised,
      violations: {
        unknown_fields: state.unknownFields,
        unexpanded_macros: state.unexpandedMacros,
        leaked_internal_reasons: state.leakedInternalReasons,
        pipl_consent: state.piplConsentViolations,
        domain_origins: state.domainOriginViolations,
      },
      transactions: state.transactions,
    };
  }

  function resetReport() {
    state.transactions = [];
    state.unknownFields = [];
    state.unexpandedMacros = [];
    state.leakedInternalReasons = [];
    state.piplConsentViolations = [];
    state.domainOriginViolations = [];
    state.routesExercised = {};
    state.server5xxErrors = 0;
  }

  const requestHandler = (req, res) => {
    const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
    const pathname = reqUrl.pathname;

    // Loopback-only control endpoints for multi-language CI jobs.
    if (pathname === '/__proxy/healthz') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, upstream_origin: upstreamOrigin, proxy_origin: state.proxyOrigin }));
      return;
    }
    if (pathname === '/__proxy/report') {
      const rep = buildReport();
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(rep, null, 2));
      return;
    }
    if (pathname === '/__proxy/reset' && req.method === 'POST') {
      resetReport();
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, reset: true }));
      return;
    }
    if (req.method === 'GET' && state.localPages.has(pathname)) {
      const pageEntry = state.localPages.get(pathname);
      res.writeHead(200, { 'Content-Type': pageEntry.contentType });
      res.end(pageEntry.body);
      return;
    }

    const reqChunks = [];
    req.on('data', (c) => reqChunks.push(c));
    req.on('end', () => {
      const reqBuf = Buffer.concat(reqChunks);
      const t0 = Date.now();
      let reqJson = null;
      const reqCt = String(req.headers['content-type'] || '').toLowerCase();
      if (reqBuf.length > 0 && (reqCt.includes('application/json') || reqBuf[0] === 0x7b || reqBuf[0] === 0x5b)) {
        try {
          reqJson = JSON.parse(reqBuf.toString('utf8'));
        } catch (_) {
          reqJson = null;
        }
      }

      const reqUnknown = reqJson ? validateRequestFields(pathname, reqJson) : [];
      const reqPipl = reqJson ? checkPiplConsentHonesty(pathname, reqJson) : [];
      state.unknownFields.push(...reqUnknown);
      state.piplConsentViolations.push(...reqPipl);

      // Forward request faithfully to upstream without injecting browser Sec-Fetch-* headers.
      // When client sends Origin == proxyOrigin, transparently map it to upstreamOrigin so
      // self-origin CORS checks behave identically through the proxy.
      const clientOrigin = typeof req.headers.origin === 'string' ? req.headers.origin : '';
      const mappedSelfOrigin = Boolean(clientOrigin && state.proxyOrigin && clientOrigin === state.proxyOrigin);
      const fwdHeaders = {};
      for (const [k, v] of Object.entries(req.headers)) {
        const low = k.toLowerCase();
        if (low === 'host' || low === 'connection' || low === 'accept-encoding' || low === 'content-length') continue;
        if (low === 'origin' && mappedSelfOrigin) {
          fwdHeaders[k] = upstreamOrigin;
          continue;
        }
        fwdHeaders[k] = v;
      }
      fwdHeaders['host'] = upstreamUrl.host;
      fwdHeaders['accept-encoding'] = 'identity';
      if (reqBuf.length > 0) {
        fwdHeaders['content-length'] = String(reqBuf.length);
      }

      const isHttps = upstreamUrl.protocol === 'https:';
      const transport = isHttps ? https : http;
      const upstreamReqOpts = {
        protocol: upstreamUrl.protocol,
        hostname: upstreamUrl.hostname,
        port: upstreamUrl.port || (isHttps ? 443 : 80),
        path: `${pathname}${reqUrl.search}`,
        method: req.method,
        headers: fwdHeaders,
        ...(isHttps ? { minVersion: 'TLSv1.3' } : {}),
        ...(isHttps && extraCa ? { ca: extraCa } : {}),
      };

      const upReq = transport.request(upstreamReqOpts, (upRes) => {
        const respChunks = [];
        upRes.on('data', (c) => respChunks.push(c));
        upRes.on('end', () => {
          const rawRespBuf = Buffer.concat(respChunks);
          const status = upRes.statusCode || 502;
          if (status >= 500) state.server5xxErrors++;

          const respCt = String(upRes.headers['content-type'] || '').toLowerCase();
          const isTextLike =
            respCt.includes('application/json') ||
            respCt.includes('text/') ||
            respCt.includes('application/xml') ||
            respCt.includes('application/javascript');
          const rawText = isTextLike ? rawRespBuf.toString('utf8') : '';
          let parsedJson = null;
          if (rawText && respCt.includes('application/json')) {
            try {
              parsedJson = JSON.parse(rawText);
            } catch (_) {
              parsedJson = null;
            }
          }

          // Inspect RAW upstream response BEFORE any optional proxy-origin URL rewriting!
          const respMacros = scanResponseForUnexpandedMacros({
            pathname,
            status,
            headers: upRes.headers,
            rawText,
            parsedJson,
          });
          const respNoFill = validateNoFillAllowlist({
            pathname,
            status,
            headers: upRes.headers,
            parsedJson,
          });
          const respDomainOrigins = validateMultiDomainOrigins({
            pathname,
            status,
            parsedJson,
            rawText,
            expectCdnOrigin: state.expectCdnOrigin,
            expectClickOrigin: state.expectClickOrigin,
          });
          const respPipl = checkPiplResponseCompliance({
            pathname,
            reqJson,
            status,
            parsedJson,
          });
          state.unexpandedMacros.push(...respMacros);
          state.leakedInternalReasons.push(...respNoFill);
          state.domainOriginViolations.push(...respDomainOrigins);
          state.piplConsentViolations.push(...respPipl);

          state.routesExercised[pathname] = (state.routesExercised[pathname] || 0) + 1;
          state.transactions.push({
            seq: state.transactions.length + 1,
            method: req.method,
            path: pathname,
            status,
            duration_ms: Date.now() - t0,
            no_fill_reason: upRes.headers['x-adsos-no-fill-reason'] || '',
            unknown_fields: reqUnknown.length,
            pipl_violations: reqPipl.length + respPipl.length,
            unexpanded_macros: respMacros.length,
            leaked_reasons: respNoFill.length,
            domain_origin_violations: respDomainOrigins.length,
          });

          // Prepare downstream response headers & optional proxy-origin rewriting for trackers/SDK scripts
          const outHeaders = {};
          for (const [k, v] of Object.entries(upRes.headers)) {
            const low = k.toLowerCase();
            if (low === 'transfer-encoding' || low === 'content-length' || low === 'connection') continue;
            if (low === 'access-control-allow-origin' && mappedSelfOrigin && String(v) === upstreamOrigin) {
              outHeaders[k] = clientOrigin;
              continue;
            }
            outHeaders[k] = v;
          }

          let outBuf = rawRespBuf;
          if (rewriteOrigin && isTextLike && !pathname.startsWith('/sdk/')) {
            const rewritten = rewriteOriginInBody(rawText, upstreamOrigin, state.proxyOrigin);
            outBuf = Buffer.from(rewritten, 'utf8');
          }
          outHeaders['content-length'] = String(outBuf.length);
          res.writeHead(status, outHeaders);
          res.end(outBuf);
        });
      });

      upReq.on('error', (err) => {
        state.server5xxErrors++;
        res.writeHead(502, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'proxy_upstream_error', detail: String(err.message || err) }));
      });
      if (reqBuf.length > 0) upReq.write(reqBuf);
      upReq.end();
    });
  };

  let server;
  let scheme = 'http';
  if (opts.tlsCert && opts.tlsKey) {
    scheme = 'https';
    server = https.createServer(
      {
        cert: fs.readFileSync(opts.tlsCert),
        key: fs.readFileSync(opts.tlsKey),
        minVersion: 'TLSv1.3',
      },
      requestHandler,
    );
  } else {
    server = http.createServer(requestHandler);
  }

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(bindPort, bindHost, () => resolve());
  });
  const addr = server.address();
  state.proxyOrigin = `${scheme}://${bindHost}:${addr.port}`;

  return {
    server,
    proxyOrigin: state.proxyOrigin,
    port: addr.port,
    registerLocalPage(routePath, html, contentType = 'text/html; charset=utf-8') {
      state.localPages.set(routePath, { body: html, contentType });
    },
    getReport: buildReport,
    resetReport,
    writeReport(outPath) {
      const rep = buildReport();
      fs.mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true });
      fs.writeFileSync(outPath, JSON.stringify(rep, null, 2) + '\n', 'utf8');
      return rep;
    },
    close() {
      return new Promise((resolve) => server.close(resolve));
    },
  };
}

/**
 * Built-in self-test verifying BOTH positive pass AND negative fault detection
 * (device.app_bundle, unexpanded macros in JSON/302/HTML/VAST, leaked LOG-01 reasons, IR-05 PIPL).
 */
export async function runSelfTest() {
  // 1. Unit contract checks (positive & negative)
  const goodReq = validateRequestFields('/v1/ad/request', {
    requestId: 'req_1',
    siteId: 's1',
    zoneId: 'z1',
    appId: 'com.example.app',
    containerWidth: 360,
    allowedSizes: [[320, 50], [320, 100], [300, 250]],
    device: { type: 'mobile', os: 'android', width: 320, height: 50 },
    geo: { country: 'US' },
    consent: { region: 'NONE', denied: false, withdrawn: false },
  });
  assert.equal(goodReq.length, 0, `valid /v1/ad/request must have 0 unknown fields, got ${JSON.stringify(goodReq)}`);

  const badAppBundle = validateRequestFields('/v1/ad/request', {
    requestId: 'req_bad',
    siteId: 's1',
    zoneId: 'z1',
    device: { type: 'mobile', os: 'android', app_bundle: 'com.blocked.app' },
  });
  assert.equal(badAppBundle.length, 1, 'must catch misplaced device.app_bundle');
  assert.equal(badAppBundle[0].field, 'device.app_bundle');
  assert.match(badAppBundle[0].hint, /top-level `appId`/);

  const badPipl = checkPiplConsentHonesty('/v1/ad/request', {
    consent: { region: 'PIPL', denied: true, piplConsent: true },
  });
  assert.equal(badPipl.length, 1, 'IR-05 must catch denied consent with piplConsent=true');

  const goodPipl = checkPiplConsentHonesty('/v1/ad/request', {
    consent: { region: 'PIPL', denied: true, piplConsent: false },
  });
  assert.equal(goodPipl.length, 0, 'denied consent with piplConsent=false must pass IR-05');

  const badPiplResp = checkPiplResponseCompliance({
    pathname: '/v1/ad/request',
    reqJson: { consent: { region: 'PIPL', denied: true, piplConsent: false } },
    status: 200,
    parsedJson: { decision: { requestId: 'r1', compliance: { privacy_mode: 'personalized' } } },
  });
  assert.equal(badPiplResp.length, 1, 'IR-05 response check must catch personalized fill on PIPL-denied request');

  const goodPiplResp = checkPiplResponseCompliance({
    pathname: '/v1/ad/request',
    reqJson: { consent: { region: 'PIPL', denied: true, piplConsent: false } },
    status: 200,
    parsedJson: { decision: { requestId: 'r1', compliance: { privacy_mode: 'contextual_only' } } },
  });
  assert.equal(goodPiplResp.length, 0, 'IR-05 response check must allow contextual_only fill on PIPL-denied request');

  const macroJson = scanResponseForUnexpandedMacros({
    pathname: '/v1/ad/request',
    status: 200,
    headers: { 'content-type': 'application/json' },
    rawText: '',
    parsedJson: {
      decision: {
        resolvedLandingUrl: 'https://adv.example/offer?req_id=%7BREQUEST_ID%7D&cid={click_id}',
        html: '<style>body{margin:0;padding:0}</style><a href="https://adv.example/?cb=%%CACHEBUSTER%%">Ad</a>',
      },
    },
  });
  assert.ok(macroJson.some((m) => m.token === '%7BREQUEST_ID%7D'), 'must catch %7BREQUEST_ID%7D');
  assert.ok(macroJson.some((m) => m.token === '{click_id}'), 'must catch {click_id}');
  assert.ok(macroJson.some((m) => m.token === '%%CACHEBUSTER%%'), 'must catch %%CACHEBUSTER%%');
  assert.ok(!macroJson.some((m) => m.token.includes('margin')), 'must not false-positive on CSS blocks');

  const macroLoc = scanResponseForUnexpandedMacros({
    pathname: '/v1/click',
    status: 302,
    headers: { location: 'https://adv.example/buy?req_id={REQUEST_ID}' },
    rawText: '',
    parsedJson: null,
  });
  assert.equal(macroLoc.length, 1, 'must catch unexpanded {REQUEST_ID} in 302 Location header');

  const leakedReason = validateNoFillAllowlist({
    pathname: '/v1/ad/request',
    status: 204,
    headers: { 'x-adsos-no-fill-reason': 'PUBLISHER_FROZEN_FRAUD' },
    parsedJson: null,
  });
  assert.equal(leakedReason.length, 1, 'LOG-01 must catch leaked internal reason PUBLISHER_FROZEN_FRAUD');

  const cleanReason = validateNoFillAllowlist({
    pathname: '/v1/ad/request',
    status: 204,
    headers: { 'x-adsos-no-fill-reason': 'NOT_ELIGIBLE' },
    parsedJson: null,
  });
  assert.equal(cleanReason.length, 0, 'LOG-01 allowlisted NOT_ELIGIBLE must pass');

  // Multi-domain CDN + Click origin enforcement self-checks (Wave 4A/4B)
  const goodMultiDomain = validateMultiDomainOrigins({
    pathname: '/v1/ad/request',
    status: 200,
    expectCdnOrigin: 'https://cdn-media.example.test',
    expectClickOrigin: 'https://clk.example.test',
    parsedJson: {
      decision: {
        imageUrl: 'https://cdn-media.example.test/media/b1.png',
        image2xUrl: 'https://cdn-media.example.test/media/b1_2x.png',
        iconUrl: 'https://cdn-media.example.test/media/icon.png',
        bundleUrl: 'https://cdn-media.example.test/bundle/h5/index.html',
        products: [{ skuId: 'S1', imageUrl: 'https://cdn-media.example.test/media/sku1.png' }],
        clickRedirectUrl: 'https://clk.example.test/v1/click?rid=r1&redirect=1',
        trackers: { click: 'https://clk.example.test/v1/click?rid=r1' },
        html: '<a href="https://clk.example.test/v1/click?rid=r1"><img src="https://cdn-media.example.test/media/b1.png" srcset="https://cdn-media.example.test/media/b1_2x.png 2x"/></a>',
      },
    },
    rawText: '',
  });
  assert.equal(goodMultiDomain.length, 0, `valid multi-domain CDN+Click payload must pass: ${JSON.stringify(goodMultiDomain)}`);

  const badMultiDomain = validateMultiDomainOrigins({
    pathname: '/v1/ad/request',
    status: 200,
    expectCdnOrigin: 'https://cdn-media.example.test',
    expectClickOrigin: 'https://clk.example.test',
    parsedJson: {
      decision: {
        imageUrl: 'https://cdn-media.example.test/media/b1.png',
        image2xUrl: 'https://display.example.test/media/b1_2x.png',
        iconUrl: '/media/icon.png',
        products: [{ skuId: 'S1', imageUrl: 'https://display.example.test/media/sku1.png' }],
        clickRedirectUrl: 'https://display.example.test/v1/click?rid=r1&redirect=1',
      },
    },
    rawText: '',
  });
  assert.equal(badMultiDomain.length, 4, `must catch 3 CDN origin leaks + 1 click origin leak, got ${JSON.stringify(badMultiDomain)}`);
  assert.equal(badMultiDomain.filter((v) => v.kind === 'cdn_origin').length, 3);
  assert.equal(badMultiDomain.filter((v) => v.kind === 'click_origin').length, 1);

  const badVastDomain = validateMultiDomainOrigins({
    pathname: '/v1/vast',
    status: 200,
    expectCdnOrigin: 'https://cdn-media.example.test',
    expectClickOrigin: 'https://clk.example.test',
    parsedJson: null,
    rawText: '<VAST version="4.2"><Ad><InLine><Creatives><Creative><Linear><VideoClicks><ClickThrough><![CDATA[https://display.example.test/v1/click?rid=v1]]></ClickThrough></VideoClicks><MediaFiles><MediaFile><![CDATA[https://display.example.test/media/spot.mp4]]></MediaFile></MediaFiles></Linear></Creative></Creatives></InLine></Ad></VAST>',
  });
  assert.equal(badVastDomain.length, 2, `must catch VAST MediaFile CDN leak + ClickThrough click leak, got ${JSON.stringify(badVastDomain)}`);

  // 2. End-to-end live proxy round-trip (clean + fault-injected upstream)
  const upstream = http.createServer((req, res) => {
    const u = new URL(req.url || '/', 'http://127.0.0.1');
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      if (u.pathname === '/v1/ad/request') {
        const b = raw ? JSON.parse(raw) : {};
        if (b.zoneId === 'z_leak') {
          res.writeHead(204, { 'X-AdsOS-No-Fill-Reason': 'MISSING_SEALED_EVIDENCE' });
          res.end();
          return;
        }
        if (b.zoneId === 'z_clean_nofill') {
          res.writeHead(204, { 'X-AdsOS-No-Fill-Reason': 'NO_AD' });
          res.end();
          return;
        }
        if (b.zoneId === 'z_500') {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          res.end('{"ok":false,"error":"simulated_500"}');
          return;
        }
        const piplContextual = Boolean(
          b.consent && String(b.consent.region || '').toUpperCase() === 'PIPL' && (b.consent.denied || b.consent.piplConsent === false),
        );
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            ok: true,
            requestId: b.requestId || 'req_ok',
            decision: {
              requestId: b.requestId || 'req_ok',
              iconUrl: 'https://cdn.example/icon.png',
              image2xUrl: 'https://cdn.example/banner@2x.png',
              sponsor: 'Aurora Audio',
              adomain: ['aurora.example'],
              durationSec: 15,
              skipOffsetSec: 5,
              promoCode: 'SAVE20',
              hideAfterClickSec: 300,
              compliance: {
                privacy_mode:
                  b.zoneId === 'z_pipl_bad_resp'
                    ? 'personalized'
                    : piplContextual
                      ? 'contextual_only'
                      : 'personalized',
              },
              rewardPolicy: { rewardItem: 'Gems', rewardAmount: 500, verifyMode: 'client_timer' },
              zoneControls: {
                themeMode: 'auto_host',
                borderRadiusPx: 12,
                maxAdsPerPage: 3,
                closeDelaySec: 2,
                videoStartMuted: true,
                responsiveScale: true,
              },
              products: [
                {
                  skuId: 'SKU-1',
                  title: 'Aurora ANC Pro',
                  imageUrl: 'https://cdn.example/sku1.png',
                  landingUrl:
                    b.zoneId === 'z_macro'
                      ? 'https://adv.example/p/1?cid={CLICK_ID}'
                      : 'https://adv.example/p/1?cid=clk_1',
                },
              ],
              resolvedLandingUrl:
                b.zoneId === 'z_macro'
                  ? 'https://adv.example/?req_id=%7BREQUEST_ID%7D'
                  : 'https://adv.example/?req_id=req_ok',
              html: '<div style="margin:0"><a href="https://adv.example/?cid=clk_1">Buy</a></div>',
            },
          }),
        );
        return;
      }
      if (u.pathname === '/v1/spc') {
        const spcBody = raw ? JSON.parse(raw) : {};
        const slots = Array.isArray(spcBody.slots) ? spcBody.slots : [];
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            ok: true,
            results: slots.map((s) => ({
              slotId: s.slotId || 's1',
              decision: {
                requestId: `req_spc_${s.zoneId || 'z1'}`,
                resolvedLandingUrl: 'https://adv.example/?req_id=req_spc_1',
                iconUrl: 'https://cdn.example/icon.png',
                image2xUrl: 'https://cdn.example/banner@2x.png',
              },
            })),
          }),
        );
        return;
      }
      if (u.pathname === '/v1/prebid/bid') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            bids: [
              {
                requestId: 'pb_1',
                cpm: 2.5,
                currency: 'USD',
                nurl: 'https://disp.example/v1/openrtb/win?rid=r1&price=${AUCTION_PRICE}',
              },
            ],
          }),
        );
        return;
      }
      if (u.pathname === '/v1/vast') {
        res.writeHead(200, { 'Content-Type': 'application/xml' });
        res.end(
          u.searchParams.get('zone') === 'z_vast_bad'
            ? '<VAST version="4.2"><Ad><InLine><Impression><![CDATA[https://trk.example/?cb={CACHEBUSTER}]]></Impression></InLine></Ad></VAST>'
            : '<VAST version="4.2"><Ad><InLine><Impression><![CDATA[https://trk.example/?cb=12345]]></Impression></InLine></Ad></VAST>',
        );
        return;
      }
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end('{"ok":false}');
    });
  });

  await new Promise((resolve) => upstream.listen(0, '127.0.0.1', resolve));
  const upOrigin = `http://127.0.0.1:${upstream.address().port}`;
  const proxy = await startWireContractProxy({ upstreamOrigin: upOrigin });

  try {
    // Clean phase -> must be 100% ok
    const rOk = await fetch(`${proxy.proxyOrigin}/v1/ad/request`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        requestId: 'req_clean_1',
        siteId: 's1',
        zoneId: 'z_ok',
        appId: 'com.clean.app',
        device: { type: 'mobile', os: 'android' },
        consent: { region: 'PIPL', denied: true, piplConsent: false },
      }),
    });
    assert.equal(rOk.status, 200);
    const rCleanNoFill = await fetch(`${proxy.proxyOrigin}/v1/ad/request`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ requestId: 'req_nf', siteId: 's1', zoneId: 'z_clean_nofill' }),
    });
    assert.equal(rCleanNoFill.status, 204);
    const rVastOk = await fetch(`${proxy.proxyOrigin}/v1/vast?site=s1&zone=z_ok`);
    assert.equal(rVastOk.status, 200);
    const rPrebidOk = await fetch(`${proxy.proxyOrigin}/v1/prebid/bid`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ siteId: 's1', bids: [{ bidId: 'pb_1', zoneId: 'z_ok', sizes: [[300, 250]] }] }),
    });
    assert.equal(rPrebidOk.status, 200);
    const rSpcOk = await fetch(`${proxy.proxyOrigin}/v1/spc`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ siteId: 's1', slots: [{ slotId: 'slot_1', zoneId: 'z_ok' }, { slotId: 'slot_2', zoneId: 'z_ok' }] }),
    });
    assert.equal(rSpcOk.status, 200);

    const cleanRep = proxy.getReport();
    assert.equal(cleanRep.ok, true, `clean phase must pass: ${JSON.stringify(cleanRep.violations)}`);
    assert.equal(cleanRep.unknown_client_fields, 0);
    assert.equal(cleanRep.unexpanded_macros, 0);
    assert.equal(cleanRep.leaked_internal_reasons, 0);
    assert.equal(cleanRep.pipl_consent_violations, 0);

    // Fault-injection phase -> must detect all 4 violation classes
    await fetch(`${proxy.proxyOrigin}/v1/ad/request`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        requestId: 'req_fault_1',
        siteId: 's1',
        zoneId: 'z_macro',
        device: { type: 'mobile', app_bundle: 'com.misplaced.app' },
        consent: { region: 'PIPL', denied: true, piplConsent: true },
      }),
    });
    await fetch(`${proxy.proxyOrigin}/v1/ad/request`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ requestId: 'req_fault_2', siteId: 's1', zoneId: 'z_leak' }),
    });
    await fetch(`${proxy.proxyOrigin}/v1/ad/request`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        requestId: 'req_fault_pipl_resp',
        siteId: 's1',
        zoneId: 'z_pipl_bad_resp',
        consent: { region: 'PIPL', denied: true, piplConsent: false },
      }),
    });
    await fetch(`${proxy.proxyOrigin}/v1/ad/request`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ requestId: 'req_fault_500', siteId: 's1', zoneId: 'z_500' }),
    });
    await fetch(`${proxy.proxyOrigin}/v1/vast?site=s1&zone=z_vast_bad`);

    const faultRep = proxy.getReport();
    assert.equal(faultRep.ok, false, 'fault phase must fail proxy report');
    assert.equal(faultRep.unknown_client_fields, 1, 'must catch 1 misplaced device.app_bundle');
    assert.equal(faultRep.unexpanded_macros, 3, 'must catch JSON %7BREQUEST_ID%7D + products {CLICK_ID} + VAST {CACHEBUSTER}');
    assert.equal(faultRep.leaked_internal_reasons, 1, 'must catch leaked MISSING_SEALED_EVIDENCE');
    assert.equal(faultRep.pipl_consent_violations, 2, 'must catch denied+piplConsent=true AND PIPL-denied personalized 200 response');
    assert.equal(faultRep.server_5xx_errors, 1, 'must count 5xx error and fail ok');
    console.log(
      JSON.stringify({
        self_test: 'PASS',
        clean_phase: { ok: cleanRep.ok, requests: cleanRep.total_requests },
        fault_detection: faultRep.summary,
      }),
    );
  } finally {
    await proxy.close();
    await new Promise((resolve) => upstream.close(resolve));
  }
}

function parseArgs(argv) {
  const out = {
    upstream: '',
    host: '127.0.0.1',
    port: 0,
    upstreamCa: '',
    tlsCert: '',
    tlsKey: '',
    expectCdnOrigin: '',
    expectClickOrigin: '',
    reportOut: '',
    rewriteOrigin: true,
    selfTest: false,
  };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--upstream' && argv[i + 1]) out.upstream = argv[++i].replace(/\/+$/, '');
    else if (a === '--host' && argv[i + 1]) out.host = argv[++i];
    else if (a === '--port' && argv[i + 1]) out.port = Number(argv[++i]);
    else if (a === '--upstream-ca' && argv[i + 1]) out.upstreamCa = argv[++i];
    else if (a === '--tls-cert' && argv[i + 1]) out.tlsCert = argv[++i];
    else if (a === '--tls-key' && argv[i + 1]) out.tlsKey = argv[++i];
    else if (a === '--expect-cdn-origin' && argv[i + 1]) out.expectCdnOrigin = argv[++i].replace(/\/+$/, '');
    else if (a === '--expect-click-origin' && argv[i + 1]) out.expectClickOrigin = argv[++i].replace(/\/+$/, '');
    else if (a === '--report-out' && argv[i + 1]) out.reportOut = argv[++i];
    else if (a === '--no-rewrite-origin') out.rewriteOrigin = false;
    else if (a === '--self-test') out.selfTest = true;
  }
  return out;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const args = parseArgs(process.argv);
  if (args.selfTest) {
    runSelfTest().catch((err) => {
      console.error('SELF-TEST FAIL:', err);
      process.exit(1);
    });
  } else {
    if (!args.upstream) {
      console.error('Usage: node tools/sdk_wire_contract_proxy.mjs --upstream <origin> [--port 18787] [--report-out report.json] | --self-test');
      process.exit(2);
    }
    const proxy = await startWireContractProxy({
      upstreamOrigin: args.upstream,
      host: args.host,
      port: args.port,
      upstreamCaFile: args.upstreamCa || undefined,
      tlsCert: args.tlsCert || undefined,
      tlsKey: args.tlsKey || undefined,
      expectCdnOrigin: args.expectCdnOrigin || undefined,
      expectClickOrigin: args.expectClickOrigin || undefined,
      rewriteOrigin: args.rewriteOrigin,
    });
    console.log(JSON.stringify({ listening: proxy.proxyOrigin, upstream: args.upstream }));

    const shutdown = async () => {
      let ok = true;
      if (args.reportOut) {
        const rep = proxy.writeReport(args.reportOut);
        ok = rep.ok;
      }
      await proxy.close();
      process.exit(ok ? 0 : 1);
    };
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
  }
}
