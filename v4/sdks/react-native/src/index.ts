// AdsOS 4.0 React Native host SDK client.
// Targets 4.0 endpoints: /v1/ad/request, /v1/events/batch, /v1/vast, /v1/vast/event,
// /v1/reservations/release, /v1/public/ad-feedback, /v1/public/cmp/receipt with
// signed tracker proofs (rid, exp, sig), consent, passback rendering, lifecycle.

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
  siteId: string;
  zoneId: string;
  publisherId?: string;
  userKey?: string;
  sessionId?: string;
  device: { type: 'mobile' | 'tablet'; os?: string; language?: string; width?: number; height?: number; attestation?: DeviceAttestation };
  geo?: { country?: string };
  consent: ConsentSignal;
  keywords?: string[];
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
  title?: string;
  passback?: boolean;
  passbackHtml?: string;
  passback_html?: string;
  reason?: string;
  trackers: { impression: string; viewability: string; click: string };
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
  [key: string]: unknown;
}

export interface AdsosRnConfig {
  endpoint: string;
  eventsOrigin?: string;
  events_origin?: string;
  eventsBatchUrl?: string;
  sdkConfig?: SdkConfigResponse | null;
  brandId?: string;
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

export async function fetchSdkConfig(cfg: AdsosRnConfig): Promise<{ status: number; body: SdkConfigResponse | null }> {
  const base = cfg.endpoint.replace(/\/+$/, '');
  const brand = resolveBrandId(cfg);
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (brand) headers['X-AdsOS-Brand-ID'] = brand;
  const resp = await cfg.fetchImpl(`${base}/v1/sdk/config`, { method: 'GET', headers });
  const body = (await resp.json().catch(() => null)) as SdkConfigResponse | null;
  if (resp.status >= 200 && resp.status < 300 && body && typeof body === 'object') {
    cfg.sdkConfig = body;
  }
  return { status: resp.status, body };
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
  const requestId = `${cfg.requestIdPrefix ?? 'rn'}_${now.toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'Cache-Control': 'no-store',
  };
  if (brand) headers['X-AdsOS-Brand-ID'] = brand;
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
  const resp = await cfg.fetchImpl(`${base}/v1/ad/request`, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  if (resp.status === 204) return { filled: false };
  if (resp.status !== 200) throw new Error(`ad request failed: HTTP ${resp.status}`);
  const body = (await resp.json()) as {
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
  const brand = resolveBrandId(cfg);
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (brand) headers['X-AdsOS-Brand-ID'] = brand;
  const resp = await cfg.fetchImpl(resolveEventsBatchUrl(cfg), {
    method: 'POST',
    headers,
    body: JSON.stringify({ events }),
  });
  const body = (await resp.json().catch(() => null)) as Record<string, unknown> | null;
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
  const brand = resolveBrandId(cfg);
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (brand) headers['X-AdsOS-Brand-ID'] = brand;
  const resp = await cfg.fetchImpl(`${base}/v1/reservations/release`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ request_id: proof.rid, exp: proof.exp, sig: proof.sig, reason }),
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

export async function requestAttestationChallenge(
  cfg: AdsosRnConfig,
  input: { platform: string; publisherId: string; appId: string; keyId?: string },
): Promise<{ status: number; nonceId: string; body: Record<string, unknown> | null }> {
  const base = cfg.endpoint.replace(/\/$/, '');
  const brand = resolveBrandId(cfg);
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (brand) headers['X-AdsOS-Brand-ID'] = brand;
  const resp = await cfg.fetchImpl(`${base}/v1/attestation/challenge`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      platform: input.platform,
      publisher_id: input.publisherId,
      app_id: input.appId,
      ...(input.keyId ? { key_id: input.keyId } : {}),
    }),
  });
  const body = (await resp.json().catch(() => null)) as Record<string, unknown> | null;
  return { status: resp.status, nonceId: String(body?.nonce_id || ''), body };
}

export async function verifyAttestation(
  cfg: AdsosRnConfig,
  input: { platform: string; publisherId: string; appId: string; nonceId: string; token: string; counter?: number; keyId?: string },
): Promise<{ status: number; body: Record<string, unknown> | null; attestation: DeviceAttestation }> {
  const base = cfg.endpoint.replace(/\/$/, '');
  const brand = resolveBrandId(cfg);
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (brand) headers['X-AdsOS-Brand-ID'] = brand;
  const resp = await cfg.fetchImpl(`${base}/v1/attestation/verify`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      platform: input.platform,
      publisher_id: input.publisherId,
      app_id: input.appId,
      nonce_id: input.nonceId,
      token: input.token,
      ...(typeof input.counter === 'number' ? { counter: input.counter } : {}),
      ...(input.keyId ? { key_id: input.keyId } : {}),
    }),
  });
  const body = (await resp.json().catch(() => null)) as Record<string, unknown> | null;
  const kind: DeviceAttestation['kind'] = input.platform === 'ios' || input.platform === 'apple_app_attest' ? 'app_attest' : 'play_integrity';
  return {
    status: resp.status,
    body,
    attestation: { kind, token: input.token, timestamp: Math.floor((cfg.now ?? Date.now)() / 1000), app_id: input.appId },
  };
}
