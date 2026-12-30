// AdsOS 4.0 React Native host SDK client.
// Targets 4.0 endpoints: /v1/ad/request, /v1/events/batch, /v1/vast, /v1/vast/event,
// /v1/reservations/release, /v1/public/ad-feedback, /v1/public/cmp/receipt with
// signed tracker proofs (rid, exp, sig), consent, passback rendering, lifecycle.

import {
  ADSOS_ENC_MEDIA_TYPE,
  ADSOS_SERVER_TIME_HEADER,
  AdsosSecurityBridge,
  selectActiveAppCryptoKey,
  type AppCryptoConfig,
  type MobileSignals,
  type ResponseWireEnvelope,
  type SealedRequestEnvelope,
} from './security-bridge.ts';

export * from './security-bridge.ts';

export interface ConsentSignal {
  region: 'GDPR' | 'GPP' | 'CCPA' | 'PIPL' | 'NONE';
  tcf?: string;
  gpp?: string;
  gppSid?: string | number[];
  ccpa?: string;
  gpc?: boolean;
  consentModeV2?: {
    ad_storage?: string;
    ad_user_data?: string;
    ad_personalization?: string;
    analytics_storage?: string;
  };
  piplConsent?: boolean;
  piplCrossBorderConsent?: boolean;
  coppaChildDirected?: boolean;
  visitorAge?: number;
  purposeConsents?: string[];
  withdrawn?: boolean;
  denied?: boolean;
}

export interface DeviceAttestation {
  kind: 'play_integrity' | 'app_attest' | 'wechat_session' | 'alipay_auth' | 'douyin_session';
  token: string;
  timestamp?: number;
  app_id?: string;
}

export interface ComplianceDecision {
  matched_packs: string[];
  matched_pack_versions: string[];
  party_countries: string[];
  privacy_mode: string;
  ad_label_required: boolean;
  ad_label_text?: string;
  one_click_close_required: boolean;
  why_this_ad_required: boolean;
  why_this_ad_url?: string;
  ai_generated: boolean;
  ai_disclosure_text?: string;
  algorithm_filing_id?: string;
  do_not_sell_link: boolean;
  data_residency_region?: string;
  cross_border_consent_required: boolean;
}

export const COMPLIANCE_I18N_LABELS: Record<string, {
  adLabel: string;
  whyThisAd: string;
  doNotSell: string;
  aiLabel: string;
  reportOrMute: string;
  feedbackSubmitted: string;
  closeAd: string;
}> = {
  'zh-CN': { adLabel: '广告', whyThisAd: '为什么看到此广告', doNotSell: '请勿出售个人信息', aiLabel: '由AI生成', reportOrMute: '举报 / 屏蔽', feedbackSubmitted: '已提交反馈', closeAd: '关闭' },
  'zh-TW': { adLabel: '廣告', whyThisAd: '為什麼看到此廣告', doNotSell: '請勿出售個人資訊', aiLabel: '由AI生成', reportOrMute: '檢舉 / 屏蔽', feedbackSubmitted: '已提交回饋', closeAd: '關閉' },
  'en': { adLabel: 'Sponsored', whyThisAd: 'Why this ad', doNotSell: 'Do Not Sell My Info', aiLabel: 'AI-generated', reportOrMute: 'Report / Mute', feedbackSubmitted: 'Feedback submitted', closeAd: 'Close' },
  'ja': { adLabel: '広告', whyThisAd: 'この広告について', doNotSell: '個人情報の販売を拒否', aiLabel: 'AI生成', reportOrMute: '報告 / 非表示', feedbackSubmitted: '送信しました', closeAd: '閉じる' },
  'ko': { adLabel: '광고', whyThisAd: '이 광고 정보', doNotSell: '개인정보 판매 거부', aiLabel: 'AI 생성', reportOrMute: '신고 / 숨기기', feedbackSubmitted: '제출됨', closeAd: '닫기' },
  'es': { adLabel: 'Publicidad', whyThisAd: 'Por qué este anuncio', doNotSell: 'No vender mi información', aiLabel: 'Generado por IA', reportOrMute: 'Reportar / Silenciar', feedbackSubmitted: 'Enviado', closeAd: 'Cerrar' },
  'pt': { adLabel: 'Publicidade', whyThisAd: 'Por que este anúncio', doNotSell: 'Não vender minhas informações', aiLabel: 'Gerado por IA', reportOrMute: 'Denunciar / Silenciar', feedbackSubmitted: 'Enviado', closeAd: 'Fechar' },
  'ru': { adLabel: 'Реклама', whyThisAd: 'Почему эта реклама', doNotSell: 'Не продавать данные', aiLabel: 'Создано ИИ', reportOrMute: 'Пожаловаться / Скрыть', feedbackSubmitted: 'Отправлено', closeAd: 'Закрыть' },
  'de': { adLabel: 'Anzeige', whyThisAd: 'Warum diese Anzeige', doNotSell: 'Daten nicht verkaufen', aiLabel: 'KI-generiert', reportOrMute: 'Melden / Stummschalten', feedbackSubmitted: 'Gesendet', closeAd: 'Schließen' },
  'fr': { adLabel: 'Publicité', whyThisAd: 'Pourquoi cette publicité', doNotSell: 'Ne pas vendre mes infos', aiLabel: 'Généré par IA', reportOrMute: 'Signaler / Masquer', feedbackSubmitted: 'Envoyé', closeAd: 'Fermer' },
};

export interface AdRequestInput {
  brandId?: string;
  appId?: string;
  siteId: string;
  zoneId: string;
  publisherId?: string;
  userKey?: string;
  sessionId?: string;
  device: { type: 'mobile' | 'tablet'; os?: string; language?: string; width?: number; height?: number; attestation?: DeviceAttestation };
  mobileSignals?: MobileSignals;
  geo?: { country?: string };
  consent: ConsentSignal;
  keywords?: string[];
}

export interface AdStyleLayout {
  direction?: 'column' | 'row' | string;
  gap?: string;
  align?: 'stretch' | 'center' | 'start' | 'end' | 'flex-start' | 'flex-end' | string;
  blocks?: string[];
  required_blocks?: string[];
}

export interface AdStyleDescriptor {
  style_id?: string;
  styleId?: string;
  version?: string;
  hash?: string;
  schema_version?: string;
  level?: 'L1' | 'L2' | 'L3' | string;
  manifest_url?: string;
  tokens?: Record<string, string>;
  layout?: AdStyleLayout;
  l3_url?: string;
}

export interface ZoneControls {
  themeMode?: 'auto_host' | 'light' | 'dark' | 'custom' | string;
  theme_mode?: string;
  bgColor?: string;
  bg_color?: string;
  textColor?: string;
  text_color?: string;
  accentColor?: string;
  accent_color?: string;
  borderRadiusPx?: number;
  border_radius_px?: number;
  fontFamily?: string;
  font_family?: string;
  autoRefreshSec?: number;
  lazyLoadMarginPx?: number;
  maxAdsPerPage?: number;
  closeable?: boolean;
  closeDelaySec?: number;
  close_delay_sec?: number;
  videoStartMuted?: boolean;
  video_start_muted?: boolean;
  responsiveScale?: boolean;
  appNativeRequireViewport1px?: boolean;
  app_native_require_viewport_1px?: boolean;
  vastExternalCpmTrigger?: string;
  gamAdUnit?: string;
}

export interface ResolvedZoneControls {
  themeMode: '' | 'auto_host' | 'light' | 'dark' | 'custom';
  bgColor: string;
  textColor: string;
  accentColor: string;
  borderRadiusPx: number | null;
  fontFamily: string;
  closeable: boolean | null;
  closeDelaySec: number | null;
  videoStartMuted: boolean | null;
  appNativeRequireViewport1px: boolean | null;
}

export interface RewardPolicy {
  rewardItem?: string;
  reward_item?: string;
  rewardAmount?: number;
  reward_amount?: number;
  verifyMode?: string;
  verify_mode?: string;
}

export interface ResolvedRewardDisplay {
  hasPolicy: boolean;
  rewardAmount: number;
  rewardItem: string;
  rewardLabel: string;
  formatWatching: (remainingSec: number) => string;
  formatUnlocked: () => string;
}

export interface ProductItem {
  skuId?: string;
  sku_id?: string;
  sku?: string;
  id?: string;
  title?: string;
  imageUrl?: string;
  image_url?: string;
  price?: number | string;
  originalPrice?: number | string;
  original_price?: number | string;
  msrp?: number | string;
  discountText?: string;
  discount_text?: string;
  landingUrl?: string;
  landing_url?: string;
  deepLinkUrl?: string;
  deep_link_url?: string;
}

export interface ResolvedStyleTokens {
  theme: 'light' | 'dark';
  bgColor: string;
  surfaceColor: string;
  textColor: string;
  mutedColor: string;
  borderColor: string;
  borderRadius: string;
  borderRadiusNum: number;
  ctaBg: string;
  ctaText: string;
  badgeBg: string;
  badgeText: string;
  rewardBg: string;
  rewardText: string;
  paddingNum: number;
  fontFamily: string;
}

export interface ResolvedStyleLayout {
  direction: 'column' | 'row';
  gapNum: number;
  align: 'stretch' | 'center' | 'flex-start' | 'flex-end';
  blocks: string[];
}

export interface Decision {
  requestId: string;
  auctionId: string;
  campaignId: string;
  creativeId: string;
  billingModel: string;
  format: string;
  width: number;
  height: number;
  kind: string;
  html?: string;
  imageUrl?: string;
  image2xUrl?: string;
  iconUrl?: string;
  title?: string;
  body?: string;
  cta?: string;
  sponsor?: string;
  sponsorName?: string;
  brandName?: string;
  adomain?: string;
  durationSec?: number;
  skipOffsetSec?: number;
  countdownSec?: number;
  rewardLabel?: string;
  rewardAmount?: number;
  rewardPolicy?: RewardPolicy;
  reward_policy?: RewardPolicy;
  promoCode?: string;
  promo_code?: string;
  products?: ProductItem[];
  hideAfterClickSec?: number;
  hide_after_click_sec?: number;
  zoneControls?: ZoneControls;
  zone_controls?: ZoneControls;
  style?: AdStyleDescriptor;
  passback?: boolean;
  passbackHtml?: string;
  passback_html?: string;
  reason?: string;
  trackers: { impression: string; viewability: string; click: string; progress?: string; complete?: string };
  landingUrl?: string;
  deepLinkUrl?: string;
  videoUrl?: string;
  clickId?: string;
  click_id?: string;
  resolvedLandingUrl?: string;
  resolved_landing_url?: string;
  resolvedDeepLinkUrl?: string;
  resolved_deep_link_url?: string;
  clickRedirectUrl?: string;
  click_redirect_url?: string;
  clickNavigationMode?: 'redirect' | 'direct_async' | string;
  click_navigation_mode?: 'redirect' | 'direct_async' | string;
  viewAnchorToken?: string;
  view_anchor_token?: string;
  compliance?: ComplianceDecision;
}

export interface DualTrackClickResolution {
  mode: 'redirect' | 'direct_async';
  url: string;
  shouldPostAsyncClick: boolean;
  clickId: string;
}

export interface ViewAnchorState {
  viewAnchorSig: string;
  firstViewableAt: string;
}

const rnAnchorCache = new Map<string, ViewAnchorState>();

export function getViewAnchor(requestId: string): ViewAnchorState | undefined {
  return rnAnchorCache.get(requestId);
}

export function sanitizePassbackHtml(html: string): string {
  let out = String(html || '');
  for (let i = 0; i < 8; i++) {
    const next = out
      .replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, '')
      .replace(/<\/?script\b[^>]*>/gi, '')
      .replace(/(?:[\s/]+)on[a-z0-9_-]*\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
      .replace(/(["'])on[a-z0-9_-]*\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '$1')
      .replace(/(?:javascript|vbscript|data)\s*:/gi, 'about:blank#');
    if (next === out) break;
    out = next;
  }
  return out;
}

export function computeRectVisibilityBps(
  x: number,
  y: number,
  w: number,
  h: number,
  winW: number,
  winH: number,
): number {
  if (w <= 0 || h <= 0 || winW <= 0 || winH <= 0) return 0;
  const ix0 = Math.max(0, x);
  const iy0 = Math.max(0, y);
  const ix1 = Math.min(winW, x + w);
  const iy1 = Math.min(winH, y + h);
  if (ix1 <= ix0 || iy1 <= iy0) return 0;
  const vis = (ix1 - ix0) * (iy1 - iy0);
  return Math.max(0, Math.min(10000, Math.round((vis / (w * h)) * 10000)));
}

export interface SdkConfigResponse {
  events_origin?: string;
  eventsOrigin?: string;
  endpoints?: {
    events_batch?: string;
    eventsBatch?: string;
    [key: string]: string | undefined;
  };
  app_crypto?: AppCryptoConfig;
  [key: string]: unknown;
}

export interface AdsosRnConfig {
  endpoint: string;
  eventsOrigin?: string;
  events_origin?: string;
  eventsBatchUrl?: string;
  sdkConfig?: SdkConfigResponse | null;
  brandId?: string;
  appId?: string;
  sdkVer?: string;
  pinnedManifestRootPubB64u?: string;
  securityBridge?: AdsosSecurityBridge;
  appCryptoConfig?: AppCryptoConfig | null;
  clockOffsetMs?: number;
  fetchImpl: typeof fetch;
  requestIdPrefix?: string;
  now?: () => number;
}

function normalizeEventsBatchTarget(raw: string | undefined, fallbackEndpoint: string): string {
  const val = String(raw || '').trim();
  if (!val || /[\u0000-\u001F\u007F]/.test(val)) return '';
  const base = String(fallbackEndpoint || '').replace(/\/+$/, '');
  if (val.startsWith('/')) {
    if (val.startsWith('//') || val.startsWith('/\\')) return '';
    if (/\/v1\/events\/batch(?:[/?#]|$)/i.test(val)) return `${base}${val}`;
    return `${base}${val.replace(/\/+$/, '')}/v1/events/batch`;
  }
  if (!/^https?:\/\//i.test(val)) return '';
  const noHash = val.split('#')[0];
  const pathPart = noHash.split('?')[0].replace(/\/+$/, '');
  if (/\/v1\/events\/batch$/i.test(pathPart)) return noHash;
  return `${pathPart}/v1/events/batch`;
}

export function resolveEventsBatchUrl(cfg: AdsosRnConfig, sdkConfig?: SdkConfigResponse | null): string {
  const base = cfg.endpoint.replace(/\/+$/, '');
  const explicit = cfg.eventsBatchUrl || cfg.eventsOrigin || cfg.events_origin || '';
  if (explicit) {
    const normExplicit = normalizeEventsBatchTarget(explicit, base);
    if (normExplicit) return normExplicit;
  }
  const sc = sdkConfig || cfg.sdkConfig || null;
  if (sc && typeof sc === 'object') {
    const epMap = sc.endpoints && typeof sc.endpoints === 'object' ? sc.endpoints : null;
    const fromCfg = (epMap && (epMap.events_batch || epMap.eventsBatch)) || sc.events_origin || sc.eventsOrigin || '';
    if (fromCfg) {
      const normCfg = normalizeEventsBatchTarget(fromCfg, base);
      if (normCfg) return normCfg;
    }
  }
  return `${base}/v1/events/batch`;
}

function getBridge(cfg: AdsosRnConfig): AdsosSecurityBridge {
  if (!cfg.securityBridge) {
    cfg.securityBridge = new AdsosSecurityBridge(null);
  }
  return cfg.securityBridge;
}

export async function fetchSdkConfig(cfg: AdsosRnConfig): Promise<{ status: number; body: SdkConfigResponse | null }> {
  const base = cfg.endpoint.replace(/\/+$/, '');
  const brand = resolveBrandId(cfg);
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (brand) headers['X-AdsOS-Brand-ID'] = brand;
  const resp = await cfg.fetchImpl(`${base}/v1/sdk/config`, { method: 'GET', headers });
  const body = (await resp.json().catch(() => null)) as SdkConfigResponse | null;
  if (resp.status >= 200 && resp.status < 300 && body && typeof body === 'object') {
    cfg.sdkConfig = body;
    if (body.app_crypto && typeof body.app_crypto === 'object') {
      const pinned = String(cfg.pinnedManifestRootPubB64u || '').trim();
      if (pinned) {
        const ok = await getBridge(cfg).verifyKeyManifest(body.app_crypto, pinned);
        cfg.appCryptoConfig = ok ? body.app_crypto : null;
      } else {
        cfg.appCryptoConfig = body.app_crypto;
      }
    } else {
      cfg.appCryptoConfig = null;
    }
  }
  return { status: resp.status, body };
}

async function postProtectedJson(
  cfg: AdsosRnConfig,
  url: string,
  httpPath: string,
  payload: Record<string, unknown>,
  opts?: { brandId?: string; appId?: string; zoneId?: string; extraHeaders?: Record<string, string>; allowRetry?: boolean },
): Promise<{ status: number; body: unknown; rawText: string }> {
  const brand = resolveBrandId(cfg, opts?.brandId);
  const appId = String(opts?.appId || cfg.appId || '').trim();
  const zoneId = String(opts?.zoneId || '').trim();
  const allowRetry = opts?.allowRetry !== false;
  const activeKey = selectActiveAppCryptoKey(cfg.appCryptoConfig ?? cfg.sdkConfig?.app_crypto ?? null);
  const headers: Record<string, string> = Object.assign({ 'Content-Type': 'application/json' }, opts?.extraHeaders || {});
  if (brand) headers['X-AdsOS-Brand-ID'] = brand;

  let sealed: SealedRequestEnvelope | null = null;
  let wireBody = JSON.stringify(payload);

  if (activeKey) {
    const nowFn = cfg.now ?? Date.now;
    const tsMs = nowFn() + (cfg.clockOffsetMs || 0);
    sealed = await getBridge(cfg).sealRequest({
      plaintextUtf8: wireBody,
      serverPubB64u: activeKey.pub,
      kid: activeKey.kid,
      alg: activeKey.alg,
      brandId: brand,
      appId,
      zoneId,
      sdkVer: cfg.sdkVer || 'react-native/4.2.0',
      httpMethod: 'POST',
      httpPath,
      tsMs,
    });
    wireBody = JSON.stringify(sealed.envelope);
    headers['Content-Type'] = ADSOS_ENC_MEDIA_TYPE;
    headers['Accept'] = ADSOS_ENC_MEDIA_TYPE;
  }

  try {
    const resp = await cfg.fetchImpl(url, {
      method: 'POST',
      headers,
      body: wireBody,
    });
    const status = resp.status;
    if (status === 204) {
      return { status, body: null, rawText: '' };
    }
    const respCt = (resp.headers?.get?.('content-type') || '').toLowerCase();
    const serverTimeHdr = resp.headers?.get?.(ADSOS_SERVER_TIME_HEADER) || '';
    const rawText = await resp.text();
    let parsed: unknown = null;
    try {
      parsed = rawText ? JSON.parse(rawText) : null;
    } catch {
      parsed = null;
    }

    if (sealed && allowRetry && status === 401 && serverTimeHdr) {
      const errCode = parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>).error : '';
      const srvMs = Number(serverTimeHdr.trim());
      if (errCode === 'app_crypto_clock_skew' && Number.isFinite(srvMs)) {
        cfg.clockOffsetMs = srvMs - (cfg.now ?? Date.now)();
        sealed.session.zeroize();
        return postProtectedJson(cfg, url, httpPath, payload, { ...opts, allowRetry: false });
      }
    }
    if (sealed && allowRetry && status === 409) {
      const errCode = parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>).error : '';
      if (errCode === 'app_crypto_key_expired') {
        sealed.session.zeroize();
        await fetchSdkConfig(cfg).catch(() => null);
        return postProtectedJson(cfg, url, httpPath, payload, { ...opts, allowRetry: false });
      }
    }

    if (sealed && respCt.includes(ADSOS_ENC_MEDIA_TYPE) && parsed && typeof parsed === 'object') {
      const decryptedText = await getBridge(cfg).openResponse(parsed as ResponseWireEnvelope, sealed.session, status);
      return { status, body: decryptedText ? JSON.parse(decryptedText) : null, rawText: decryptedText };
    }
    return { status, body: parsed, rawText };
  } finally {
    sealed?.session.zeroize();
  }
}

function resolveBrandId(cfg: AdsosRnConfig, override?: string): string {
  return String(override ?? cfg.brandId ?? '').trim();
}

export function parseTrackerProof(trackerUrl: string): { rid: string; exp: string; sig: string } {
  const u = new URL(trackerUrl, 'https://adsos.invalid');
  return {
    rid: u.searchParams.get('rid') ?? '',
    exp: u.searchParams.get('exp') ?? '',
    sig: u.searchParams.get('sig') ?? '',
  };
}

export async function requestAd(
  cfg: AdsosRnConfig,
  input: AdRequestInput,
): Promise<{ filled: boolean; passback?: boolean; passbackHtml?: string; reason?: string; decision?: Decision }> {
  const now = (cfg.now ?? Date.now)();
  const base = cfg.endpoint.replace(/\/$/, '');
  const brand = resolveBrandId(cfg, input.brandId);
  const appId = String(input.appId || input.device?.attestation?.app_id || cfg.appId || '').trim();
  const requestId = `${cfg.requestIdPrefix ?? 'rn'}_${now.toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  const mobileSignals = input.mobileSignals ?? (cfg.securityBridge ? await cfg.securityBridge.collectMobileSignals() : null);
  const payload: Record<string, unknown> = {
    requestId,
    siteId: input.siteId,
    zoneId: input.zoneId,
    publisherId: input.publisherId,
    userKey: input.userKey,
    sessionId: input.sessionId,
    device: { os: 'react-native', ...input.device },
    geo: input.geo ?? {},
    consent: {
      ...input.consent,
      gppSid: Array.isArray(input.consent.gppSid) ? input.consent.gppSid.join(',') : input.consent.gppSid,
    },
    keywords: input.keywords,
  };
  if (brand) payload.brand_id = brand;
  if (appId) payload.app_id = appId;
  if (mobileSignals) payload.mobile_signals = mobileSignals;
  const resp = await postProtectedJson(cfg, `${base}/v1/ad/request`, '/v1/ad/request', payload, {
    brandId: brand,
    appId,
    zoneId: input.zoneId,
    extraHeaders: { 'Cache-Control': 'no-store' },
  });
  if (resp.status === 204) return { filled: false };
  if (resp.status !== 200) throw new Error(`ad request failed: HTTP ${resp.status}`);
  const body = (resp.body || {}) as {
    fill?: boolean;
    passback?: boolean;
    passback_html?: string;
    reason?: string;
    decision?: Decision;
  };
  const rawPb = body.passback_html || body.decision?.passbackHtml || body.decision?.passback_html || '';
  const isPassback = Boolean(body.passback || body.decision?.passback || (body.fill === false && rawPb));
  if (isPassback) {
    return {
      filled: false,
      passback: true,
      passbackHtml: sanitizePassbackHtml(rawPb),
      reason: body.reason || body.decision?.reason || 'no_fill',
      decision: body.decision,
    };
  }
  if (!body.decision || !body.decision.trackers?.click) {
    throw new Error('malformed decision');
  }
  return { filled: true, decision: body.decision };
}

export async function postEventsBatchWithResult(
  cfg: AdsosRnConfig,
  events: Array<Record<string, unknown>>,
): Promise<{ status: number; viewAnchorSig: string; firstViewableAt: string }> {
  const resp = await postProtectedJson(cfg, resolveEventsBatchUrl(cfg), '/v1/events/batch', { events });
  const body = (resp.body && typeof resp.body === 'object' ? resp.body : null) as Record<string, unknown> | null;
  let viewAnchorSig = '';
  let firstViewableAt = '';
  if (body) {
    const first = Array.isArray(body.results) && body.results[0] && typeof body.results[0] === 'object'
      ? (body.results[0] as Record<string, unknown>)
      : body;
    viewAnchorSig = String(first.view_anchor_sig || '');
    firstViewableAt = String(first.first_viewable_at || '');
  }
  return { status: resp.status, viewAnchorSig, firstViewableAt };
}

export async function postEventsBatch(cfg: AdsosRnConfig, events: Array<Record<string, unknown>>): Promise<number> {
  const res = await postEventsBatchWithResult(cfg, events);
  return res.status;
}

export function buildVastUrl(cfg: AdsosRnConfig, siteId: string, zoneId: string, placement = 'in_stream'): string {
  const base = cfg.endpoint.replace(/\/$/, '');
  const q = new URLSearchParams({ site: siteId, zone: zoneId, placement });
  const brand = resolveBrandId(cfg);
  if (brand) q.set('brand_id', brand);
  return `${base}/v1/vast?${q.toString()}`;
}

export async function releaseOnNoRender(cfg: AdsosRnConfig, decision: Decision, reason = 'no_render'): Promise<number> {
  if (decision.passback) return 204;
  const base = cfg.endpoint.replace(/\/$/, '');
  const proof = parseTrackerProof(decision.trackers.impression);
  const resp = await postProtectedJson(cfg, `${base}/v1/reservations/release`, '/v1/reservations/release', {
    request_id: proof.rid,
    exp: proof.exp,
    sig: proof.sig,
    reason,
  });
  return resp.status;
}

export async function trackImpression(cfg: AdsosRnConfig, decision: Decision, rendered = true): Promise<number> {
  if (decision.passback) return 204;
  const proof = parseTrackerProof(decision.trackers.impression);
  const seed = String(decision.viewAnchorToken || decision.view_anchor_token || '');
  if (seed && !rnAnchorCache.has(decision.requestId)) {
    rnAnchorCache.set(decision.requestId, { viewAnchorSig: seed, firstViewableAt: '' });
  }
  const res = await postEventsBatchWithResult(cfg, [
    {
      request_id: proof.rid,
      event_type: 'impression',
      exp: proof.exp,
      sig: proof.sig,
      rendered,
    },
  ]);
  if (res.viewAnchorSig) {
    rnAnchorCache.set(decision.requestId, { viewAnchorSig: res.viewAnchorSig, firstViewableAt: res.firstViewableAt });
  }
  return res.status;
}

export async function trackViewability(
  cfg: AdsosRnConfig,
  decision: Decision,
  visibleRatioBps: number,
  continuousVisibleMs: number,
  pageVisible = true,
  anchor?: Partial<ViewAnchorState>,
): Promise<number> {
  if (decision.passback) return 204;
  const proof = parseTrackerProof(decision.trackers.viewability);
  const saved = rnAnchorCache.get(decision.requestId);
  const viewAnchorSig = String(
    anchor?.viewAnchorSig || saved?.viewAnchorSig || decision.viewAnchorToken || decision.view_anchor_token || '',
  );
  const firstViewableAt = String(anchor?.firstViewableAt || saved?.firstViewableAt || '');
  const ev: Record<string, unknown> = {
    request_id: proof.rid,
    event_type: 'viewability',
    exp: proof.exp,
    sig: proof.sig,
    visible_ratio_bps: visibleRatioBps,
    continuous_visible_ms: continuousVisibleMs,
    page_visible: pageVisible,
    occluded: false,
  };
  if (viewAnchorSig) ev.view_anchor_sig = viewAnchorSig;
  if (firstViewableAt) ev.first_viewable_at = firstViewableAt;
  const res = await postEventsBatchWithResult(cfg, [ev]);
  if (res.viewAnchorSig) {
    rnAnchorCache.set(decision.requestId, { viewAnchorSig: res.viewAnchorSig, firstViewableAt: res.firstViewableAt });
  }
  return res.status;
}

export async function trackClick(
  cfg: AdsosRnConfig,
  decision: Decision,
  opts?: { visibleRatioBps?: number; timeToClickMs?: number; pageVisible?: boolean },
): Promise<number> {
  if (decision.passback) return 204;
  const proof = parseTrackerProof(decision.trackers.click);
  const clickId = String(decision.clickId || decision.click_id || '').trim();
  const ev: Record<string, unknown> = {
    request_id: proof.rid,
    event_type: 'click',
    exp: proof.exp,
    sig: proof.sig,
    visible_ratio_bps: opts?.visibleRatioBps,
    time_to_click_ms: opts?.timeToClickMs,
    page_visible: opts?.pageVisible ?? true,
  };
  if (clickId) ev.event_id = clickId;
  return postEventsBatch(cfg, [ev]);
}

export async function reportAdFeedback(
  cfg: AdsosRnConfig,
  input: {
    decision?: Decision | null;
    brandId?: string;
    reasonCode?: 'offensive' | 'misleading' | 'irrelevant' | 'repetitive' | 'malware' | 'illegal' | 'other';
    action?: 'report' | 'mute';
    comment?: string;
    pageUrl?: string;
    userKey?: string;
    siteId?: string;
    zoneId?: string;
    publisherId?: string;
  },
): Promise<{ status: number; body: Record<string, unknown> | null }> {
  const base = cfg.endpoint.replace(/\/$/, '');
  const brand = resolveBrandId(cfg, input.brandId);
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (brand) headers['X-AdsOS-Brand-ID'] = brand;
  const payload: Record<string, unknown> = {
    request_id: input.decision?.requestId || '',
    campaign_id: input.decision?.campaignId || '',
    creative_id: input.decision?.creativeId || '',
    site_id: input.siteId || '',
    zone_id: input.zoneId || '',
    publisher_id: input.publisherId || '',
    reason_code: input.reasonCode || 'misleading',
    action: input.action || 'report',
    comment: input.comment || '',
    page_url: input.pageUrl || '',
    user_key: input.userKey || '',
  };
  if (brand) payload.brand_id = brand;
  const resp = await cfg.fetchImpl(`${base}/v1/public/ad-feedback`, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  const body = (await resp.json().catch(() => null)) as Record<string, unknown> | null;
  return { status: resp.status, body };
}

export async function submitCmpReceipt(
  cfg: AdsosRnConfig,
  input: {
    brandId?: string;
    receiptId?: string;
    siteId: string;
    zoneId?: string;
    userKey?: string;
    cmpVendor?: string;
    consentMode: string;
    region?: string;
    gdprApplies?: boolean;
    tcfString?: string;
    usPrivacy?: string;
    gppString?: string;
    purposes?: Record<string, unknown>;
  },
): Promise<{ status: number; body: Record<string, unknown> | null }> {
  const base = cfg.endpoint.replace(/\/$/, '');
  const brand = resolveBrandId(cfg, input.brandId);
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (brand) headers['X-AdsOS-Brand-ID'] = brand;
  const payload: Record<string, unknown> = {
    receipt_id: input.receiptId || '',
    site_id: input.siteId,
    zone_id: input.zoneId || '',
    user_key: input.userKey || '',
    cmp_vendor: input.cmpVendor || '',
    consent_mode: input.consentMode,
    region: input.region || 'NONE',
    gdpr_applies: Boolean(input.gdprApplies),
    tcf_string: input.tcfString || '',
    us_privacy: input.usPrivacy || '',
    gpp_string: input.gppString || '',
    purposes: input.purposes || {},
  };
  if (brand) payload.brand_id = brand;
  const resp = await cfg.fetchImpl(`${base}/v1/public/cmp/receipt`, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  const body = (await resp.json().catch(() => null)) as Record<string, unknown> | null;
  return { status: resp.status, body };
}

export function injectClickIdQuery(rawUrl: string, clickId?: string): string {
  const cid = String(clickId || '').trim();
  if (!rawUrl || !cid) return rawUrl;
  if (/[?&]cid=/.test(rawUrl)) return rawUrl;
  const sep = rawUrl.includes('?') ? '&' : '?';
  return `${rawUrl}${sep}cid=${encodeURIComponent(cid)}`;
}

export function resolveSafeLanding(decision: Decision): string | null {
  const target = (
    decision.resolvedDeepLinkUrl ||
    decision.resolved_deep_link_url ||
    decision.deepLinkUrl ||
    decision.resolvedLandingUrl ||
    decision.resolved_landing_url ||
    decision.landingUrl ||
    ''
  ).trim();
  const low = target.toLowerCase();
  if (low.startsWith('javascript:') || low.startsWith('data:') || low.startsWith('vbscript:') || low.startsWith('//')) {
    const fb = (decision.resolvedLandingUrl || decision.resolved_landing_url || decision.landingUrl || '').trim();
    if (fb && (fb.startsWith('https://') || fb.startsWith('http://'))) {
      return fb;
    }
    return null;
  }
  return target || null;
}

export function resolveDualTrackClick(decision: Decision): DualTrackClickResolution | null {
  const mode = String(decision.clickNavigationMode || decision.click_navigation_mode || '').trim().toLowerCase();
  const clickId = String(decision.clickId || decision.click_id || '').trim();
  const deepLink = String(decision.resolvedDeepLinkUrl || decision.resolved_deep_link_url || decision.deepLinkUrl || '').trim();
  const landing = String(decision.resolvedLandingUrl || decision.resolved_landing_url || decision.landingUrl || '').trim();
  const redirectUrl = String(decision.clickRedirectUrl || decision.click_redirect_url || '').trim();
  const isHttpLanding = landing.startsWith('https://') || landing.startsWith('http://');
  if (mode === 'redirect' || (!mode && !deepLink && redirectUrl && isHttpLanding)) {
    if (redirectUrl.startsWith('https://') || redirectUrl.startsWith('http://')) {
      return { mode: 'redirect', url: redirectUrl, shouldPostAsyncClick: false, clickId };
    }
  }
  const safeTarget = resolveSafeLanding(decision);
  if (!safeTarget) return null;
  return {
    mode: 'direct_async',
    url: injectClickIdQuery(safeTarget, clickId),
    shouldPostAsyncClick: true,
    clickId,
  };
}

const SAFE_STYLE_TOKEN_RE = /^[A-Za-z0-9#(),.% _:/'"-]{1,128}$/;
const SUPPORTED_L2_BLOCKS = new Set(['media', 'image', 'video', 'title', 'body', 'text', 'sponsor', 'badge', 'cta']);

export function sanitizeStyleTokenValue(raw: unknown): string {
  const val = String(raw ?? '').trim();
  if (!val || val.length > 128) return '';
  const low = val.toLowerCase();
  if (
    low.includes('url(') ||
    low.includes('javascript:') ||
    low.includes('vbscript:') ||
    low.includes('expression(') ||
    /[;{}<>\\]/.test(val) ||
    !SAFE_STYLE_TOKEN_RE.test(val)
  ) {
    return '';
  }
  return val;
}

function parseCssPx(val: string | undefined, fallback: number): number {
  const m = String(val || '').trim().match(/^(\d+(?:\.\d+)?)(?:px)?$/i);
  if (!m) return fallback;
  const n = Number(m[1]);
  return Number.isFinite(n) ? Math.max(0, Math.min(64, n)) : fallback;
}

export function resolveZoneControls(
  source?: Decision | ZoneControls | null,
): ResolvedZoneControls {
  const rawObj = source && typeof source === 'object'
    ? (('zoneControls' in source && source.zoneControls) || ('zone_controls' in source && source.zone_controls) || source)
    : null;
  const raw = rawObj && typeof rawObj === 'object' ? (rawObj as ZoneControls) : null;
  if (!raw) {
    return {
      themeMode: '',
      bgColor: '',
      textColor: '',
      accentColor: '',
      borderRadiusPx: null,
      fontFamily: '',
      closeable: null,
      closeDelaySec: null,
      videoStartMuted: null,
      appNativeRequireViewport1px: null,
    };
  }
  const tRaw = String(raw.themeMode || raw.theme_mode || '').toLowerCase().trim();
  const themeMode: ResolvedZoneControls['themeMode'] =
    tRaw === 'light' || tRaw === 'dark' || tRaw === 'custom' || tRaw === 'auto_host' ? tRaw : '';
  const radiusVal = raw.borderRadiusPx ?? raw.border_radius_px;
  const closeDelayVal = raw.closeDelaySec ?? raw.close_delay_sec;
  const vMutedVal = raw.videoStartMuted ?? raw.video_start_muted;
  const req1pxVal = raw.appNativeRequireViewport1px ?? raw.app_native_require_viewport_1px;
  return {
    themeMode,
    bgColor: sanitizeStyleTokenValue(raw.bgColor || raw.bg_color),
    textColor: sanitizeStyleTokenValue(raw.textColor || raw.text_color),
    accentColor: sanitizeStyleTokenValue(raw.accentColor || raw.accent_color),
    borderRadiusPx: typeof radiusVal === 'number' && Number.isFinite(radiusVal) && radiusVal >= 0 ? Math.min(64, Math.floor(radiusVal)) : null,
    fontFamily: sanitizeStyleTokenValue(raw.fontFamily || raw.font_family),
    closeable: typeof raw.closeable === 'boolean' ? raw.closeable : null,
    closeDelaySec: typeof closeDelayVal === 'number' && Number.isFinite(closeDelayVal) && closeDelayVal >= 0 ? Math.min(5, Math.floor(closeDelayVal)) : null,
    videoStartMuted: typeof vMutedVal === 'boolean' ? vMutedVal : null,
    appNativeRequireViewport1px: typeof req1pxVal === 'boolean' ? req1pxVal : null,
  };
}

export function resolveRewardDisplay(decision?: Decision | null, locale = 'en'): ResolvedRewardDisplay {
  const isZh = String(locale || 'en').startsWith('zh');
  const rp = decision?.rewardPolicy || decision?.reward_policy || null;
  const rawAmount = rp ? Number(rp.rewardAmount ?? rp.reward_amount ?? 0) : 0;
  const item = rp ? String(rp.rewardItem || rp.reward_item || '').trim() : '';
  const hasPolicy = Boolean(rp && ((Number.isFinite(rawAmount) && rawAmount > 0) || item));
  const amount = Number.isFinite(rawAmount) && rawAmount > 0 ? Math.round(rawAmount) : 0;
  const rewardLabel = hasPolicy
    ? `+${amount > 0 ? amount : ''}${item ? `${amount > 0 ? ' ' : ''}${item}` : ''}`.trim()
    : '';
  return {
    hasPolicy,
    rewardAmount: amount,
    rewardItem: item,
    rewardLabel,
    formatWatching(rem: number) {
      if (hasPolicy && rewardLabel) {
        return isZh ? `观看 ${rem}s 领 ${rewardLabel}` : `Watch ${rem}s for ${rewardLabel}`;
      }
      return isZh ? `观看 ${rem}s 解锁奖励` : `Reward in ${rem}s`;
    },
    formatUnlocked() {
      if (hasPolicy && rewardLabel) {
        return isZh ? `${rewardLabel} 已解锁 ✓` : `${rewardLabel} Unlocked ✓`;
      }
      return isZh ? '已解锁奖励 ✓' : 'Reward Unlocked ✓';
    },
  };
}

const rnHiddenCreativeExpiry = new Map<string, number>();

function rnCreativeHideKey(decision?: Decision | null): string {
  if (!decision) return '';
  return String(decision.campaignId || decision.creativeId || decision.requestId || '').trim();
}

export function recordCreativeClickHide(decision?: Decision | null, nowMs?: number): boolean {
  if (!decision) return false;
  const sec = Number(decision.hideAfterClickSec ?? decision.hide_after_click_sec ?? 0);
  const key = rnCreativeHideKey(decision);
  if (!key || !Number.isFinite(sec) || sec <= 0) return false;
  const until = (typeof nowMs === 'number' ? nowMs : Date.now()) + Math.floor(sec) * 1000;
  rnHiddenCreativeExpiry.set(key, until);
  return true;
}

export function isCreativeHidden(decision?: Decision | null, nowMs?: number): boolean {
  const key = rnCreativeHideKey(decision);
  if (!key) return false;
  const now = typeof nowMs === 'number' ? nowMs : Date.now();
  const until = rnHiddenCreativeExpiry.get(key) || 0;
  if (until > now) return true;
  if (until > 0) rnHiddenCreativeExpiry.delete(key);
  return false;
}

export function clearHiddenCreatives(): void {
  rnHiddenCreativeExpiry.clear();
}

export function resolveStyleTokens(
  style?: AdStyleDescriptor | Record<string, string> | null,
  opts?: { theme?: 'light' | 'dark'; zoneControls?: ZoneControls | ResolvedZoneControls | null },
): ResolvedStyleTokens {
  const rawObj = style && typeof style === 'object'
    ? ('tokens' in style && style.tokens && typeof style.tokens === 'object'
      ? (style.tokens as Record<string, unknown>)
      : (style as Record<string, unknown>))
    : {};
  const clean: Record<string, string> = {};
  for (const [k, v] of Object.entries(rawObj)) {
    const nk = String(k || '').toLowerCase().trim();
    if (!nk || nk === 'layout' || nk === 'tokens') continue;
    const nv = sanitizeStyleTokenValue(v);
    if (nv) clean[nk] = nv;
  }
  const zc = resolveZoneControls(opts?.zoneControls as ZoneControls | null | undefined);
  const parseLum = (rawColor: string): number | null => {
    const s = String(rawColor || '').trim().toLowerCase();
    let r = 0, g = 0, b = 0;
    const hx = s.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/);
    const rg = s.match(/^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/);
    if (hx) {
      const h = hx[1];
      if (h.length === 3) {
        r = parseInt(h[0] + h[0], 16); g = parseInt(h[1] + h[1], 16); b = parseInt(h[2] + h[2], 16);
      } else {
        r = parseInt(h.slice(0, 2), 16); g = parseInt(h.slice(2, 4), 16); b = parseInt(h.slice(4, 6), 16);
      }
    } else if (rg) {
      r = Number(rg[1]); g = Number(rg[2]); b = Number(rg[3]);
    } else {
      return null;
    }
    const lin = (v: number) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
    return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
  };
  const contrastFor = (bg: string, fb: string): string => {
    const lum = parseLum(bg);
    if (lum === null) return fb;
    return (lum + 0.05) / (0.00881 + 0.05) >= 1.05 / (lum + 0.05) ? '#0f172a' : '#ffffff';
  };
  const rawDarkMode = String(clean.dark_mode || '').toLowerCase();
  const customBgHint = zc.bgColor || clean.bg_color || clean.background_color || clean.surface_color || '';
  const customBgLum = customBgHint ? parseLum(customBgHint) : null;
  const tokenThemeHint =
    rawDarkMode === 'true' || rawDarkMode === '1'
      ? 'dark'
      : (rawDarkMode === 'false' || rawDarkMode === '0'
        ? 'light'
        : (clean.theme || clean.mode || clean.color_scheme || (customBgLum !== null && customBgLum < 0.22 ? 'dark' : '')));
  const themeHint = (zc.themeMode === 'dark' || zc.themeMode === 'light') ? zc.themeMode : (tokenThemeHint || opts?.theme || 'light');
  const theme: 'light' | 'dark' = String(themeHint).toLowerCase() === 'dark' ? 'dark' : 'light';
  const isDark = theme === 'dark';
  const borderRadius = (zc.borderRadiusPx !== null ? `${zc.borderRadiusPx}px` : '') || clean.border_radius || clean.corner_radius || clean.radius || '12px';
  const padding = clean.padding || clean.card_padding || '12px';
  const ctaBg = zc.accentColor || clean.cta_bg || clean.cta_bg_color || clean.ctabg || clean.accent_color || clean.accent || (isDark ? '#2563eb' : '#1d4ed8');
  const rewardBg = clean.reward_bg || '#fbbf24';
  return {
    theme,
    bgColor: zc.bgColor || clean.bg_color || clean.background_color || clean.bg || clean.background || (isDark ? '#0f172a' : '#ffffff'),
    surfaceColor: zc.bgColor || clean.surface_color || clean.card_bg || clean.bg_color || (isDark ? '#1e293b' : '#ffffff'),
    textColor: zc.textColor || clean.text_color || clean.foreground_color || clean.text || clean.color || (isDark ? '#f8fafc' : '#0f172a'),
    mutedColor: clean.muted_color || clean.muted_text_color || clean.secondary_text_color || clean.muted || (isDark ? '#cbd5e1' : '#475569'),
    borderColor: clean.border_color || clean.border || (isDark ? '#334155' : '#e2e8f0'),
    borderRadius,
    borderRadiusNum: zc.borderRadiusPx !== null ? zc.borderRadiusPx : parseCssPx(borderRadius, 12),
    ctaBg,
    ctaText: clean.cta_text || clean.cta_text_color || clean.cta_color || clean.ctatext || contrastFor(ctaBg, '#ffffff'),
    badgeBg: clean.badge_bg || clean.badge_bg_color || 'rgba(15, 23, 42, 0.82)',
    badgeText: clean.badge_text || clean.badge_text_color || clean.badge_color || '#f8fafc',
    rewardBg,
    rewardText: clean.reward_text || contrastFor(rewardBg, '#0f172a'),
    paddingNum: parseCssPx(padding, 12),
    fontFamily: zc.fontFamily || clean.font_family || '',
  };
}

export function resolveStyleLayout(style?: AdStyleDescriptor | null): ResolvedStyleLayout {
  const layout = style && typeof style === 'object' && style.layout && typeof style.layout === 'object' ? style.layout : null;
  const defaultBlocks = ['media', 'sponsor', 'title', 'body', 'cta'];
  if (!layout) {
    return { direction: 'column', gapNum: 8, align: 'stretch', blocks: defaultBlocks };
  }
  const direction: 'column' | 'row' = String(layout.direction || 'column').toLowerCase() === 'row' ? 'row' : 'column';
  const gapNum = parseCssPx(sanitizeStyleTokenValue(layout.gap), 8);
  const aRaw = String(layout.align || 'stretch').toLowerCase();
  const align: ResolvedStyleLayout['align'] =
    aRaw === 'center' ? 'center'
      : (aRaw === 'start' || aRaw === 'flex-start' ? 'flex-start'
        : (aRaw === 'end' || aRaw === 'flex-end' ? 'flex-end' : 'stretch'));
  const blocks: string[] = [];
  if (Array.isArray(layout.blocks)) {
    for (const rawBlk of layout.blocks) {
      const b = String(rawBlk || '').toLowerCase().trim();
      if (SUPPORTED_L2_BLOCKS.has(b) && !blocks.includes(b)) blocks.push(b);
    }
  }
  return { direction, gapNum, align, blocks: blocks.length ? blocks : defaultBlocks };
}

const claimedRewardRequests = new Set<string>();
const rewardClaimInFlight = new Map<string, Promise<{ status: number; rewardClaimed: boolean; rewardStatus: string; rewardId: string }>>();

export async function trackVastCompleteWithResult(
  cfg: AdsosRnConfig,
  decision: Decision,
  completionPctBps = 10000,
  eventType: 'vast_complete' | 'reward_complete' = 'vast_complete',
): Promise<{ status: number; rewardClaimed: boolean; rewardStatus: string; rewardId: string }> {
  if (decision.passback) {
    return { status: 204, rewardClaimed: false, rewardStatus: 'passback', rewardId: '' };
  }
  const trackerUrl =
    decision.trackers.complete ||
    decision.trackers.progress ||
    decision.trackers.viewability ||
    decision.trackers.impression;
  const proof = parseTrackerProof(trackerUrl);
  const reqId = String(decision.requestId || proof.rid || '').trim();
  const reqKey = reqId ? `${cfg.endpoint.replace(/\/$/, '')}|${reqId}` : '';
  if (reqKey && claimedRewardRequests.has(reqKey)) {
    return { status: 200, rewardClaimed: false, rewardStatus: 'replay', rewardId: '' };
  }
  if (reqKey && rewardClaimInFlight.has(reqKey)) {
    const shared = await rewardClaimInFlight.get(reqKey)!;
    return {
      ...shared,
      rewardClaimed: false,
      rewardStatus: shared.rewardClaimed ? 'replay' : shared.rewardStatus,
    };
  }
  const brand = resolveBrandId(cfg);
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (brand) headers['X-AdsOS-Brand-ID'] = brand;
  const runClaim = (async () => {
    const resp = await cfg.fetchImpl(resolveEventsBatchUrl(cfg), {
      method: 'POST',
      headers,
      body: JSON.stringify({
        events: [
          {
            request_id: proof.rid,
            event_type: eventType,
            exp: proof.exp,
            sig: proof.sig,
            completion_pct_bps: completionPctBps,
            visible_ratio_bps: 10000,
            page_visible: true,
          },
        ],
      }),
    });
    const body = (await resp.json().catch(() => null)) as Record<string, unknown> | null;
    const first = body && Array.isArray(body.results) && body.results[0] && typeof body.results[0] === 'object'
      ? (body.results[0] as Record<string, unknown>)
      : body;
    const rewardStatus = String(first?.reward_status || body?.reward_status || '').trim().toLowerCase();
    const rewardId = String(first?.reward_id || body?.reward_id || '').trim();
    const explicitClaim = first && typeof first.reward_claimed === 'boolean'
      ? first.reward_claimed
      : (body && typeof body.reward_claimed === 'boolean' ? body.reward_claimed : undefined);
    const reasons = Array.isArray(first?.reasons) ? first.reasons.map((r) => String(r).toLowerCase()) : [];
    const isRewardReplay = rewardStatus === 'replay';
    const isBillingReplay = first?.replay === true || reasons.includes('duplicate_completion');
    const httpOk = resp.status >= 200 && resp.status < 300;
    const rejected = !httpOk || explicitClaim === false || rewardStatus === 'rejected' || rewardStatus === 'denied' || rewardStatus === 'invalid' || rewardStatus === 'failed' || (first && first.ok === false) || (body && body.ok === false);
    const strictVerify = String(decision.rewardPolicy?.verifyMode || decision.reward_policy?.verify_mode || '').toLowerCase() === 'server_strict';
    const freshRewardClaim = explicitClaim === true || rewardStatus === 'claimed';
    const rewardClaimed = !rejected && !isRewardReplay && (
      freshRewardClaim ||
      (!isBillingReplay && !strictVerify && explicitClaim === undefined && httpOk)
    );
    if (reqKey && rewardClaimed) {
      claimedRewardRequests.add(reqKey);
    }
    const effectiveRewardStatus = rewardStatus || (isRewardReplay || (isBillingReplay && !freshRewardClaim) ? 'replay' : '');
    return { status: resp.status, rewardClaimed, rewardStatus: effectiveRewardStatus, rewardId };
  })();

  if (reqKey) {
    rewardClaimInFlight.set(reqKey, runClaim);
  }
  try {
    return await runClaim;
  } finally {
    if (reqKey && rewardClaimInFlight.get(reqKey) === runClaim) {
      rewardClaimInFlight.delete(reqKey);
    }
  }
}

export async function trackVastComplete(
  cfg: AdsosRnConfig,
  decision: Decision,
  completionPctBps = 10000,
): Promise<number> {
  const res = await trackVastCompleteWithResult(cfg, decision, completionPctBps);
  return res.status;
}

export async function requestAttestationChallenge(
  cfg: AdsosRnConfig,
  input: { platform: string; publisherId: string; appId: string; keyId?: string },
): Promise<{ status: number; nonceId: string; body: Record<string, unknown> | null }> {
  const base = cfg.endpoint.replace(/\/$/, '');
  const resp = await postProtectedJson(
    cfg,
    `${base}/v1/attestation/challenge`,
    '/v1/attestation/challenge',
    {
      platform: input.platform,
      publisher_id: input.publisherId,
      app_id: input.appId,
      ...(input.keyId ? { key_id: input.keyId } : {}),
    },
    { appId: input.appId },
  );
  const body = (resp.body && typeof resp.body === 'object' ? resp.body : null) as Record<string, unknown> | null;
  return { status: resp.status, nonceId: String(body?.nonce_id || ''), body };
}

export async function verifyAttestation(
  cfg: AdsosRnConfig,
  input: { platform: string; publisherId: string; appId: string; nonceId: string; token: string; counter?: number; keyId?: string },
): Promise<{ status: number; body: Record<string, unknown> | null; attestation: DeviceAttestation }> {
  const base = cfg.endpoint.replace(/\/$/, '');
  const resp = await postProtectedJson(
    cfg,
    `${base}/v1/attestation/verify`,
    '/v1/attestation/verify',
    {
      platform: input.platform,
      publisher_id: input.publisherId,
      app_id: input.appId,
      nonce_id: input.nonceId,
      token: input.token,
      ...(typeof input.counter === 'number' ? { counter: input.counter } : {}),
      ...(input.keyId ? { key_id: input.keyId } : {}),
    },
    { appId: input.appId },
  );
  const body = (resp.body && typeof resp.body === 'object' ? resp.body : null) as Record<string, unknown> | null;
  const kind: DeviceAttestation['kind'] = input.platform === 'ios' || input.platform === 'apple_app_attest' ? 'app_attest' : 'play_integrity';
  return {
    status: resp.status,
    body,
    attestation: { kind, token: input.token, timestamp: Math.floor((cfg.now ?? Date.now)() / 1000), app_id: input.appId },
  };
}
