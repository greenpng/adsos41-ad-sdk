// AdsOS 4.0 Cocos Creator 3.x Host SDK — MIT License

export type PublicNoFillReason =
  | 'NO_AD'
  | 'NOT_ELIGIBLE'
  | 'SLOT_CONFIG'
  | 'CONSENT_REQUIRED'
  | 'SERVICE_BUSY';

export const PUBLIC_NO_FILL_REASONS: ReadonlySet<PublicNoFillReason> = new Set([
  'NO_AD',
  'NOT_ELIGIBLE',
  'SLOT_CONFIG',
  'CONSENT_REQUIRED',
  'SERVICE_BUSY',
]);

export function coarsenNoFillReason(raw?: string | null): PublicNoFillReason {
  const s = String(raw || '').trim();
  if (!s) return 'NO_AD';
  const upper = s.toUpperCase();
  if (PUBLIC_NO_FILL_REASONS.has(upper as PublicNoFillReason)) return upper as PublicNoFillReason;
  const low = s.toLowerCase();
  if (low.includes('consent')) return 'CONSENT_REQUIRED';
  if (
    upper === 'ZONE_NOT_FOUND' ||
    upper === 'ZONE_NOT_ACTIVE' ||
    upper === 'SITE_NOT_APPROVED' ||
    upper === 'SITE_MISMATCH' ||
    upper === 'PUBLISHER_MISMATCH'
  ) {
    return 'SLOT_CONFIG';
  }
  if (low.includes('circuit_open') || low.includes('unavailable') || low.includes('rate_limit') || low.includes('timeout')) {
    return 'SERVICE_BUSY';
  }
  if (
    low.startsWith('compliance_blocked_') ||
    low.startsWith('rule_hook_') ||
    low.includes('antifraud') ||
    low.includes('fraud') ||
    low.includes('blacklist') ||
    low.includes('blocked') ||
    low.includes('quarantine') ||
    low.includes('headless') ||
    low.includes('integrity') ||
    low.includes('sealed_evidence') ||
    low.includes('sanction') ||
    low.includes('coppa') ||
    low.includes('underage') ||
    low.includes('forbidden')
  ) {
    return 'NOT_ELIGIBLE';
  }
  return 'NO_AD';
}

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

export interface MobileSignals {
  is_emulator?: boolean;
  is_rooted?: boolean;
  hook_detected?: boolean;
  sensor_count?: number;
  missing_sensors?: boolean;
  is_simulator?: boolean;
  is_virtualized?: boolean;
  emulator_score_bps?: number;
  emulator_signals?: string[];
  gl_renderer_suspicious?: boolean;
  abi_mismatch?: boolean;
  sensor_static_noise?: boolean;
  thermal_battery_static?: boolean;
  app_crypto_verified?: boolean;
  app_crypto_mode?: string;
  app_crypto_key_id?: string;
  attestation_tier?: string;
  app_bundle_id?: string;
  platform?: string;
}

export interface AppCryptoKey {
  kid: string;
  alg: string;
  pub: string;
  expires_at?: string;
}

export interface AppCryptoConfig {
  version: number;
  active_kid: string;
  keys: AppCryptoKey[];
  manifest_sig_alg?: string;
  manifest_sig_kid?: string;
  manifest_sig?: string;
  spki_pins_sha256?: string[];
  mode: 'off' | 'optional' | 'strict' | string;
}

export type NativeIntegrityProvider = () => MobileSignals | null | Promise<MobileSignals | null>;

export interface AppCryptoEnvelopeHook {
  verifyManifest?: (config: AppCryptoConfig) => boolean | Promise<boolean>;
  sealRequest?: (args: {
    plaintext: string;
    config: AppCryptoConfig;
    brandId: string;
    appId: string;
    zoneId: string;
    sdkVer: string;
    httpMethod: string;
    httpPath: string;
    tsMs: number;
  }) => Promise<{ envelopeJson: string; session?: unknown } | null>;
  openResponse?: (args: {
    envelopeJson: string;
    session?: unknown;
    httpStatus: number;
  }) => Promise<string | null>;
}

export interface AdRequestInput {
  brandId?: string;
  appId?: string;
  siteId: string;
  zoneId: string;
  publisherId?: string;
  userKey?: string;
  sessionId?: string;
  device?: { type?: string; os?: string; language?: string; width?: number; height?: number; attestation?: DeviceAttestation };
  mobileSignals?: MobileSignals;
  geo?: { country?: string };
  consent: ConsentSignal;
  keywords?: string[];
  presentation?: string;
}

export interface AdStyleLayout {
  direction?: 'column' | 'row' | string;
  gap?: string;
  align?: string;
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
  discountText?: string;
  discount_text?: string;
  landingUrl?: string;
  landing_url?: string;
}

export interface ResolvedStyleTokens {
  theme: 'light' | 'dark';
  bgColor: string;
  surfaceColor: string;
  textColor: string;
  mutedColor: string;
  borderColor: string;
  borderRadius: string;
  ctaBg: string;
  ctaText: string;
  badgeBg: string;
  badgeText: string;
  rewardBg: string;
  rewardText: string;
  fontFamily: string;
}

export interface Decision {
  requestId: string;
  auctionId?: string;
  campaignId?: string;
  creativeId?: string;
  format?: string;
  width?: number;
  height?: number;
  durationSec?: number;
  skipOffsetSec?: number;
  countdownSec?: number;
  kind?: string;
  html?: string;
  imageUrl?: string;
  image2xUrl?: string;
  iconUrl?: string;
  videoUrl?: string;
  title?: string;
  body?: string;
  cta?: string;
  sponsor?: string;
  sponsorName?: string;
  brandName?: string;
  adomain?: string;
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
  landingUrl?: string;
  deepLinkUrl?: string;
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
  passback?: boolean;
  passbackHtml?: string;
  passback_html?: string;
  reason?: string;
  compliance?: ComplianceDecision;
  trackers: { impression: string; viewability: string; click: string; progress?: string; complete?: string };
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

export interface CocosClientConfig {
  endpoint: string;
  eventsOrigin?: string;
  events_origin?: string;
  eventsBatchUrl?: string;
  sdkConfig?: SdkConfigResponse | null;
  brandId?: string;
  appId?: string;
  sdkVer?: string;
  integrityProvider?: NativeIntegrityProvider;
  cryptoEnvelopeHook?: AppCryptoEnvelopeHook;
  fetchImpl?: typeof fetch;
  requestIdPrefix?: string;
  now?: () => number;
}

export function buildCanonicalAppCryptoManifest(config: AppCryptoConfig): string {
  const sorted = [...(config.keys || [])].sort((a, b) => (a.kid < b.kid ? -1 : a.kid > b.kid ? 1 : 0));
  return [
    'adsos-enc-manifest-v1',
    String(config.version ?? 1),
    String(config.active_kid || ''),
    String(config.mode || ''),
    ...sorted.map((k) => `${k.kid}|${k.alg}|${k.pub}|${k.expires_at || ''}`),
  ].join('\n');
}

export async function collectPlatformIntegrity(opts?: {
  integrityProvider?: NativeIntegrityProvider;
  appId?: string;
  platform?: string;
}): Promise<MobileSignals | null> {
  if (opts?.integrityProvider) {
    try {
      const provided = await opts.integrityProvider();
      if (provided && typeof provided === 'object') return provided;
    } catch {
      return null;
    }
  }
  try {
    const g = globalThis as Record<string, unknown>;
    const jsb = g.jsb as { reflection?: { callStaticMethod?: (...args: unknown[]) => unknown } } | undefined;
    const sys = (g.cc as { sys?: { os?: string } } | undefined)?.sys;
    if (jsb?.reflection?.callStaticMethod) {
      const osName = String(sys?.os || '').toLowerCase();
      if (osName.includes('android')) {
        const raw = jsb.reflection.callStaticMethod(
          'io/adsos/sdk/AdsosDeviceIntegrity',
          'collectJsonForNativeBridge',
          '()Ljava/lang/String;',
        );
        if (typeof raw === 'string' && raw.trim()) {
          return JSON.parse(raw) as MobileSignals;
        }
      } else if (osName.includes('ios')) {
        const raw = jsb.reflection.callStaticMethod('AdsosDeviceIntegrityBridge', 'collectMobileSignalsJson');
        if (typeof raw === 'string' && raw.trim()) {
          return JSON.parse(raw) as MobileSignals;
        }
      }
    }
  } catch {
    // Graceful degradation on Web/H5 or when native plugin is not bundled.
  }
  return null;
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

export function resolveEventsBatchUrl(
  endpoint: string,
  eventsOrigin?: string,
  sdkConfig?: SdkConfigResponse | null,
): string {
  const base = String(endpoint || '').replace(/\/+$/, '');
  if (eventsOrigin) {
    const normExplicit = normalizeEventsBatchTarget(eventsOrigin, base);
    if (normExplicit) return normExplicit;
  }
  if (sdkConfig && typeof sdkConfig === 'object') {
    const epMap = sdkConfig.endpoints && typeof sdkConfig.endpoints === 'object' ? sdkConfig.endpoints : null;
    const fromCfg = (epMap && (epMap.events_batch || epMap.eventsBatch)) || sdkConfig.events_origin || sdkConfig.eventsOrigin || '';
    if (fromCfg) {
      const normCfg = normalizeEventsBatchTarget(fromCfg, base);
      if (normCfg) return normCfg;
    }
  }
  return `${base}/v1/events/batch`;
}

const SAFE_STYLE_TOKEN_RE = /^[A-Za-z0-9#(),.% _:/'"-]{1,128}$/;

export function escapeHtml(raw: unknown): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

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

const cocosHiddenCreativeExpiry = new Map<string, number>();

function cocosCreativeHideKey(decision?: Decision | null): string {
  if (!decision) return '';
  return String(decision.campaignId || decision.creativeId || decision.requestId || '').trim();
}

export function recordCreativeClickHide(decision?: Decision | null, nowMs?: number): boolean {
  if (!decision) return false;
  const sec = Number(decision.hideAfterClickSec ?? decision.hide_after_click_sec ?? 0);
  const key = cocosCreativeHideKey(decision);
  if (!key || !Number.isFinite(sec) || sec <= 0) return false;
  cocosHiddenCreativeExpiry.set(key, (typeof nowMs === 'number' ? nowMs : Date.now()) + Math.floor(sec) * 1000);
  return true;
}

export function isCreativeHidden(decision?: Decision | null, nowMs?: number): boolean {
  const key = cocosCreativeHideKey(decision);
  if (!key) return false;
  const now = typeof nowMs === 'number' ? nowMs : Date.now();
  const until = cocosHiddenCreativeExpiry.get(key) || 0;
  if (until > now) return true;
  if (until > 0) cocosHiddenCreativeExpiry.delete(key);
  return false;
}

export function clearHiddenCreatives(): void {
  cocosHiddenCreativeExpiry.clear();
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
  const zc = resolveZoneControls(opts?.zoneControls as ZoneControls | null | undefined);
  const rawDark = String(clean.dark_mode || clean.color_scheme || '').toLowerCase();
  const customBgHint = zc.bgColor || clean.bg_color || clean.background_color || clean.surface_color || clean.card_bg || '';
  const customBgLum = customBgHint ? parseLum(customBgHint) : null;
  const inferredTheme = (rawDark === 'true' || rawDark === '1' || rawDark === 'dark')
    ? 'dark'
    : ((rawDark === 'false' || rawDark === '0' || rawDark === 'light')
      ? 'light'
      : (customBgLum !== null ? (customBgLum < 0.22 ? 'dark' : 'light') : ''));
  const themeHint = (zc.themeMode === 'dark' || zc.themeMode === 'light')
    ? zc.themeMode
    : (inferredTheme || clean.theme || clean.mode || opts?.theme || 'dark');
  const theme: 'light' | 'dark' = String(themeHint).toLowerCase() === 'light' ? 'light' : 'dark';
  const isDark = theme === 'dark';
  const ctaBg = zc.accentColor || clean.cta_bg || clean.cta_bg_color || clean.ctabg || clean.accent_color || clean.accent || (isDark ? '#2563eb' : '#1d4ed8');
  const rewardBg = clean.reward_bg || '#047857';
  return {
    theme,
    bgColor: zc.bgColor || clean.bg_color || clean.background_color || clean.bg || clean.background || clean.card_bg || (isDark ? '#0b1120' : '#ffffff'),
    surfaceColor: zc.bgColor || clean.surface_color || clean.card_bg || clean.bg_color || (isDark ? '#1e293b' : '#ffffff'),
    textColor: zc.textColor || clean.text_color || clean.foreground_color || clean.text || clean.color || (isDark ? '#f8fafc' : '#0f172a'),
    mutedColor: clean.muted_text_color || clean.muted_color || clean.secondary_text_color || clean.muted || (isDark ? '#cbd5e1' : '#475569'),
    borderColor: clean.border_color || clean.border || (isDark ? '#334155' : '#e2e8f0'),
    borderRadius: (zc.borderRadiusPx !== null ? `${zc.borderRadiusPx}px` : '') || clean.border_radius || clean.corner_radius || clean.radius || '16px',
    ctaBg,
    ctaText: clean.cta_text || clean.cta_text_color || clean.cta_color || clean.ctatext || contrastFor(ctaBg, '#ffffff'),
    badgeBg: clean.badge_bg || clean.badge_bg_color || 'rgba(15, 23, 42, 0.84)',
    badgeText: clean.badge_text || clean.badge_text_color || clean.badge_color || '#f8fafc',
    rewardBg,
    rewardText: clean.reward_text || contrastFor(rewardBg, '#ffffff'),
    fontFamily: zc.fontFamily || clean.font_family || clean.font || "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif",
  };
}

export function buildCircularProgressRingSvg(
  remainingSec: number,
  totalSec: number,
  opts?: { ringColor?: string; size?: number },
): string {
  const size = Math.max(44, Math.floor(opts?.size || 44));
  const rem = Math.max(0, Math.ceil(remainingSec));
  const tot = Math.max(1, totalSec);
  const ratio = Math.max(0, Math.min(1, (tot - rem) / tot));
  const r = 18;
  const c = 2 * Math.PI * r;
  const offset = Number((c * (1 - ratio)).toFixed(2));
  const ringColor = sanitizeStyleTokenValue(opts?.ringColor) || '#fbbf24';
  const centerGlyph = rem <= 0
    ? '<text x="22" y="28" text-anchor="middle" fill="#ffffff" font-size="22" font-weight="700" font-family="sans-serif">×</text>'
    : `<text x="22" y="26" text-anchor="middle" fill="#f8fafc" font-size="13" font-weight="800" font-family="sans-serif">${rem}s</text>`;
  return (
    `<svg width="${size}" height="${size}" viewBox="0 0 44 44" role="img" aria-label="${rem <= 0 ? 'Close' : `${rem} seconds remaining`}" xmlns="http://www.w3.org/2000/svg">` +
      '<circle cx="22" cy="22" r="21" fill="rgba(15,23,42,0.88)" />' +
      '<circle cx="22" cy="22" r="18" fill="none" stroke="rgba(255,255,255,0.22)" stroke-width="3" />' +
      `<circle cx="22" cy="22" r="18" fill="none" stroke="${escapeHtml(ringColor)}" stroke-width="3" stroke-linecap="round" ` +
        `stroke-dasharray="${c.toFixed(2)}" stroke-dashoffset="${offset}" transform="rotate(-90 22 22)" />` +
      centerGlyph +
    '</svg>'
  );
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

export function parseTrackerProof(trackerUrl: string): { rid: string; exp: string; sig: string } {
  const u = new URL(trackerUrl, 'https://adsos.invalid');
  return {
    rid: u.searchParams.get('rid') ?? '',
    exp: u.searchParams.get('exp') ?? '',
    sig: u.searchParams.get('sig') ?? '',
  };
}

export function computeRectVisibilityBps(
  x: number, y: number, w: number, h: number, winW: number, winH: number,
): number {
  if (w <= 0 || h <= 0 || winW <= 0 || winH <= 0) return 0;
  const ix0 = Math.max(0, x);
  const iy0 = Math.max(0, y);
  const ix1 = Math.min(winW, x + w);
  const iy1 = Math.min(winH, y + h);
  if (ix1 <= ix0 || iy1 <= iy0) return 0;
  return Math.max(0, Math.min(10000, Math.round((((ix1 - ix0) * (iy1 - iy0)) / (w * h)) * 10000)));
}

export function injectClickIdQuery(rawUrl: string, clickId?: string): string {
  const cid = String(clickId || '').trim();
  if (!rawUrl || !cid) return rawUrl;
  if (/[?&]cid=/.test(rawUrl)) return rawUrl;
  const sep = rawUrl.includes('?') ? '&' : '?';
  return `${rawUrl}${sep}cid=${encodeURIComponent(cid)}`;
}

export function resolveSafeLanding(decision: Decision): string | null {
  const cand = (
    decision.resolvedDeepLinkUrl ||
    decision.resolved_deep_link_url ||
    decision.deepLinkUrl ||
    decision.resolvedLandingUrl ||
    decision.resolved_landing_url ||
    decision.landingUrl ||
    ''
  ).trim();
  const low = cand.toLowerCase();
  if (low.startsWith('javascript:') || low.startsWith('data:') || low.startsWith('vbscript:') || low.startsWith('//')) {
    const fb = (decision.resolvedLandingUrl || decision.resolved_landing_url || decision.landingUrl || '').trim();
    return fb.startsWith('https://') || fb.startsWith('http://') ? fb : null;
  }
  return cand || null;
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

export class AdsosClient {
  readonly endpoint: string;
  readonly eventsOrigin: string;
  readonly brandId: string;
  readonly appId: string;
  readonly sdkVer: string;
  readonly integrityProvider?: NativeIntegrityProvider;
  readonly cryptoEnvelopeHook?: AppCryptoEnvelopeHook;
  readonly fetchImpl: typeof fetch;
  readonly requestIdPrefix: string;
  readonly now: () => number;
  private sdkConfig: SdkConfigResponse | null;
  private appCryptoConfig: AppCryptoConfig | null = null;
  private readonly claimedRewardRequests = new Set<string>();
  private readonly rewardClaimInFlight = new Map<string, Promise<{
    status: number;
    ok: boolean;
    rewardClaimed: boolean;
    rewardStatus: string;
    rewardId: string;
    body: Record<string, unknown> | null;
  }>>();

  constructor(cfg: CocosClientConfig) {
    this.endpoint = cfg.endpoint.replace(/\/$/, '');
    this.eventsOrigin = String(cfg.eventsBatchUrl || cfg.eventsOrigin || cfg.events_origin || '').trim();
    this.sdkConfig = cfg.sdkConfig && typeof cfg.sdkConfig === 'object' ? cfg.sdkConfig : null;
    this.appCryptoConfig = this.sdkConfig?.app_crypto ?? null;
    this.brandId = String(cfg.brandId || '').trim();
    this.appId = String(cfg.appId || '').trim();
    this.sdkVer = String(cfg.sdkVer || 'cocos-creator/4.2.0').trim();
    this.integrityProvider = cfg.integrityProvider;
    this.cryptoEnvelopeHook = cfg.cryptoEnvelopeHook;
    this.fetchImpl = cfg.fetchImpl || globalThis.fetch;
    this.requestIdPrefix = cfg.requestIdPrefix || 'cc';
    this.now = cfg.now || Date.now;
  }

  getAppCryptoConfig(): AppCryptoConfig | null {
    return this.appCryptoConfig;
  }

  setAppCryptoConfig(config: AppCryptoConfig | null): void {
    this.appCryptoConfig = config;
  }

  getEventsBatchUrl(): string {
    return resolveEventsBatchUrl(this.endpoint, this.eventsOrigin, this.sdkConfig);
  }

  async fetchConfig(): Promise<{ status: number; body: SdkConfigResponse | null }> {
    const resp = await this.fetchImpl(`${this.endpoint}/v1/sdk/config`, {
      method: 'GET',
      headers: this.buildHeaders(),
    });
    const body = (await resp.json().catch(() => null)) as SdkConfigResponse | null;
    if (resp.status >= 200 && resp.status < 300 && body && typeof body === 'object') {
      this.sdkConfig = body;
      if (body.app_crypto && typeof body.app_crypto === 'object') {
        if (this.cryptoEnvelopeHook?.verifyManifest) {
          const valid = await this.cryptoEnvelopeHook.verifyManifest(body.app_crypto);
          this.appCryptoConfig = valid ? body.app_crypto : null;
        } else {
          this.appCryptoConfig = body.app_crypto;
        }
      } else {
        this.appCryptoConfig = null;
      }
    }
    return { status: resp.status, body };
  }

  private resolveBrand(override?: string): string {
    return String(override ?? this.brandId ?? '').trim();
  }

  private buildHeaders(overrideBrand?: string): Record<string, string> {
    const hdr: Record<string, string> = { 'Content-Type': 'application/json' };
    const brand = this.resolveBrand(overrideBrand);
    if (brand) hdr['X-AdsOS-Brand-ID'] = brand;
    return hdr;
  }

  async requestAd(input: AdRequestInput): Promise<{
    filled: boolean;
    passback?: boolean;
    passbackHtml?: string;
    decision?: Decision;
    noFillReason?: PublicNoFillReason;
  }> {
    const nowMs = this.now();
    const requestId = `${this.requestIdPrefix}_${nowMs.toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
    const brand = this.resolveBrand(input.brandId);
    const effectiveAppId = String(input.appId || input.device?.attestation?.app_id || this.appId || '').trim();
    const mobileSignals = input.mobileSignals ?? await collectPlatformIntegrity({
      integrityProvider: this.integrityProvider,
      appId: effectiveAppId,
    });
    const gppSid = Array.isArray(input.consent.gppSid) ? input.consent.gppSid.join(',') : input.consent.gppSid;
    const headers = this.buildHeaders(brand);
    headers['Cache-Control'] = 'no-store';
    const payload: Record<string, unknown> = {
      requestId,
      siteId: input.siteId,
      zoneId: input.zoneId,
      publisherId: input.publisherId,
      userKey: input.userKey,
      sessionId: input.sessionId,
      presentation: input.presentation,
      device: { type: 'mobile', os: 'cocos-creator', ...(input.device || {}) },
      geo: { country: input.geo?.country },
      consent: { ...input.consent, gppSid },
      keywords: input.keywords,
    };
    if (brand) payload.brand_id = brand;
    if (effectiveAppId) payload.app_id = effectiveAppId;
    if (mobileSignals) payload.mobile_signals = mobileSignals;

    let wireBody = JSON.stringify(payload);
    let cryptoSession: unknown = undefined;
    const encActive = this.appCryptoConfig && String(this.appCryptoConfig.mode || 'off').toLowerCase() !== 'off';
    if (encActive && this.cryptoEnvelopeHook?.sealRequest) {
      const sealed = await this.cryptoEnvelopeHook.sealRequest({
        plaintext: wireBody,
        config: this.appCryptoConfig!,
        brandId: brand,
        appId: effectiveAppId,
        zoneId: input.zoneId,
        sdkVer: this.sdkVer,
        httpMethod: 'POST',
        httpPath: '/v1/ad/request',
        tsMs: nowMs,
      });
      if (sealed?.envelopeJson) {
        wireBody = sealed.envelopeJson;
        cryptoSession = sealed.session;
        headers['Content-Type'] = 'application/vnd.adsos.enc.v1+json';
        headers['Accept'] = 'application/vnd.adsos.enc.v1+json';
      }
    }
    const resp = await this.fetchImpl(`${this.endpoint}/v1/ad/request`, {
      method: 'POST',
      headers,
      body: wireBody,
    });
    if (resp.status === 204) {
      return { filled: false, noFillReason: coarsenNoFillReason(resp.headers.get('X-AdsOS-No-Fill-Reason')) };
    }
    if (resp.status !== 200) throw new Error(`ad request failed: HTTP ${resp.status}`);
    const respCt = (resp.headers?.get?.('content-type') || '').toLowerCase();
    let parsed: {
      fill?: boolean;
      passback?: boolean;
      passback_html?: string;
      reason?: string;
      decision?: Decision;
    };
    if (cryptoSession !== undefined && respCt.includes('application/vnd.adsos.enc.v1+json') && this.cryptoEnvelopeHook?.openResponse) {
      const rawText = await resp.text();
      const opened = await this.cryptoEnvelopeHook.openResponse({
        envelopeJson: rawText,
        session: cryptoSession,
        httpStatus: resp.status,
      });
      parsed = JSON.parse(opened || '{}');
    } else {
      parsed = (await resp.json()) as {
        fill?: boolean;
        passback?: boolean;
        passback_html?: string;
        reason?: string;
        decision?: Decision;
      };
    }
    const rawPb = parsed.passback_html || parsed.decision?.passbackHtml || parsed.decision?.passback_html || '';
    const isPassback = Boolean(parsed.passback || parsed.decision?.passback || (parsed.fill === false && rawPb));
    if (isPassback) {
      return {
        filled: false,
        passback: true,
        passbackHtml: sanitizePassbackHtml(rawPb),
        noFillReason: coarsenNoFillReason(parsed.reason || parsed.decision?.reason),
        decision: parsed.decision,
      };
    }
    if (!parsed.decision || !parsed.decision.trackers?.click) throw new Error('malformed decision');
    return { filled: true, decision: parsed.decision };
  }

  private anchorByRequest = new Map<string, ViewAnchorState>();

  getViewAnchor(requestId: string): ViewAnchorState | undefined {
    return this.anchorByRequest.get(requestId);
  }

  private captureAnchorFromBatch(requestId: string, body: Record<string, unknown> | null): void {
    if (!body || !requestId) return;
    const results = Array.isArray(body.results) ? body.results : [];
    const first = (results[0] && typeof results[0] === 'object' ? results[0] : body) as Record<string, unknown>;
    const sig = String(first.view_anchor_sig || '');
    const firstAt = String(first.first_viewable_at || '');
    if (sig) {
      this.anchorByRequest.set(requestId, { viewAnchorSig: sig, firstViewableAt: firstAt });
    }
  }

  async trackImpression(decision: Decision, rendered = true): Promise<number> {
    if (decision.passback) return 204;
    const proof = parseTrackerProof(decision.trackers.impression);
    const seedToken = String(decision.viewAnchorToken || decision.view_anchor_token || '');
    if (seedToken && !this.anchorByRequest.has(decision.requestId)) {
      this.anchorByRequest.set(decision.requestId, { viewAnchorSig: seedToken, firstViewableAt: '' });
    }
    const resp = await this.fetchImpl(this.getEventsBatchUrl(), {
      method: 'POST',
      headers: this.buildHeaders(),
      body: JSON.stringify({
        events: [{ request_id: proof.rid, event_type: 'impression', exp: proof.exp, sig: proof.sig, rendered }],
      }),
    });
    const body = (await resp.json().catch(() => null)) as Record<string, unknown> | null;
    this.captureAnchorFromBatch(decision.requestId, body);
    return resp.status;
  }

  async trackViewability(
    decision: Decision,
    visibleRatioBps: number,
    continuousVisibleMs: number,
    pageVisible = true,
    anchor?: Partial<ViewAnchorState>,
  ): Promise<number> {
    if (decision.passback) return 204;
    const proof = parseTrackerProof(decision.trackers.viewability);
    const saved = this.anchorByRequest.get(decision.requestId);
    const viewAnchorSig = String(
      anchor?.viewAnchorSig || saved?.viewAnchorSig || decision.viewAnchorToken || decision.view_anchor_token || '',
    );
    const firstViewableAt = String(anchor?.firstViewableAt || saved?.firstViewableAt || '');
    const ev: Record<string, unknown> = {
      request_id: proof.rid,
      event_type: 'viewability',
      exp: proof.exp,
      sig: proof.sig,
      publisher_type: 'in_game',
      visible_ratio_bps: visibleRatioBps,
      continuous_visible_ms: continuousVisibleMs,
      page_visible: pageVisible,
      occluded: false,
    };
    if (viewAnchorSig) ev.view_anchor_sig = viewAnchorSig;
    if (firstViewableAt) ev.first_viewable_at = firstViewableAt;
    const resp = await this.fetchImpl(this.getEventsBatchUrl(), {
      method: 'POST',
      headers: this.buildHeaders(),
      body: JSON.stringify({ events: [ev] }),
    });
    const body = (await resp.json().catch(() => null)) as Record<string, unknown> | null;
    this.captureAnchorFromBatch(decision.requestId, body);
    return resp.status;
  }

  async trackVastCompleteWithResult(
    decision: Decision,
    completionPctBps = 10000,
    eventType: 'vast_complete' | 'reward_complete' = 'vast_complete',
  ): Promise<{
    status: number;
    ok: boolean;
    rewardClaimed: boolean;
    rewardStatus: string;
    rewardId: string;
    body: Record<string, unknown> | null;
  }> {
    if (decision.passback) {
      return { status: 204, ok: false, rewardClaimed: false, rewardStatus: 'passback', rewardId: '', body: null };
    }
    const proof = parseTrackerProof(
      decision.trackers.progress || decision.trackers.complete || decision.trackers.viewability || decision.trackers.impression,
    );
    const reqKey = String(decision.requestId || proof.rid || '').trim();
    if (reqKey && this.claimedRewardRequests.has(reqKey)) {
      return { status: 200, ok: true, rewardClaimed: false, rewardStatus: 'replay', rewardId: '', body: null };
    }
    if (reqKey && this.rewardClaimInFlight.has(reqKey)) {
      const shared = await this.rewardClaimInFlight.get(reqKey)!;
      return {
        ...shared,
        rewardClaimed: false,
        rewardStatus: shared.rewardClaimed ? 'replay' : shared.rewardStatus,
      };
    }

    const runClaim = (async () => {
      const resp = await this.fetchImpl(this.getEventsBatchUrl(), {
        method: 'POST',
        headers: this.buildHeaders(),
        body: JSON.stringify({
          events: [{
            request_id: proof.rid,
            event_type: eventType,
            exp: proof.exp,
            sig: proof.sig,
            publisher_type: 'in_game',
            completion_pct_bps: completionPctBps,
            visible_ratio_bps: 10000,
            page_visible: true,
          }],
        }),
      });
      const body = (await resp.json().catch(() => null)) as Record<string, unknown> | null;
      const results = body && Array.isArray(body.results) ? body.results : [];
      const first = (results[0] && typeof results[0] === 'object' ? results[0] : body) as Record<string, unknown> | null;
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
      // Distinguish billing-event replay (e.g., retry-after-503 returning replay:true + reward_status:"claimed")
      // from reward-claim replay (reward_status:"replay" or billing replay with no fresh reward_claimed).
      const freshRewardClaim = explicitClaim === true || rewardStatus === 'claimed';
      const rewardClaimed = !rejected && !isRewardReplay && (
        freshRewardClaim ||
        (!isBillingReplay && !strictVerify && explicitClaim === undefined && httpOk)
      );
      if (reqKey && rewardClaimed) {
        this.claimedRewardRequests.add(reqKey);
      }
      const effectiveRewardStatus = rewardStatus || (isRewardReplay || (isBillingReplay && !freshRewardClaim) ? 'replay' : '');
      return { status: resp.status, ok: httpOk && !rejected, rewardClaimed, rewardStatus: effectiveRewardStatus, rewardId, body };
    })();

    if (reqKey) {
      this.rewardClaimInFlight.set(reqKey, runClaim);
    }
    try {
      return await runClaim;
    } finally {
      if (reqKey && this.rewardClaimInFlight.get(reqKey) === runClaim) {
        this.rewardClaimInFlight.delete(reqKey);
      }
    }
  }

  async trackVastComplete(decision: Decision, completionPctBps = 10000): Promise<number> {
    const res = await this.trackVastCompleteWithResult(decision, completionPctBps);
    return res.status;
  }

  async trackClick(
    decision: Decision,
    opts?: { timeToClickMs?: number; visibleRatioBps?: number; pageVisible?: boolean },
  ): Promise<number> {
    if (decision.passback) return 204;
    const proof = parseTrackerProof(decision.trackers.click);
    const clickId = String(decision.clickId || decision.click_id || '').trim();
    const ev: Record<string, unknown> = {
      request_id: proof.rid,
      event_type: 'click',
      exp: proof.exp,
      sig: proof.sig,
      time_to_click_ms: opts?.timeToClickMs,
      visible_ratio_bps: opts?.visibleRatioBps,
      page_visible: opts?.pageVisible ?? true,
    };
    if (clickId) ev.event_id = clickId;
    const resp = await this.fetchImpl(this.getEventsBatchUrl(), {
      method: 'POST',
      headers: this.buildHeaders(),
      body: JSON.stringify({ events: [ev] }),
    });
    return resp.status;
  }

  async requestAttestationChallenge(input: {
    platform?: string;
    publisherId: string;
    appId: string;
    keyId?: string;
  }): Promise<{ status: number; nonceId: string; body: Record<string, unknown> | null }> {
    const resp = await this.fetchImpl(`${this.endpoint}/v1/attestation/challenge`, {
      method: 'POST',
      headers: this.buildHeaders(),
      body: JSON.stringify({
        platform: input.platform || 'in_game',
        publisher_id: input.publisherId,
        app_id: input.appId,
        ...(input.keyId ? { key_id: input.keyId } : {}),
      }),
    });
    const body = (await resp.json().catch(() => null)) as Record<string, unknown> | null;
    return { status: resp.status, nonceId: String(body?.nonce_id || ''), body };
  }

  async verifyAttestation(input: {
    platform?: string;
    publisherId: string;
    appId: string;
    nonceId: string;
    token: string;
    counter?: number;
    keyId?: string;
  }): Promise<{ status: number; body: Record<string, unknown> | null; attestation: DeviceAttestation }> {
    const plat = input.platform || 'in_game';
    const resp = await this.fetchImpl(`${this.endpoint}/v1/attestation/verify`, {
      method: 'POST',
      headers: this.buildHeaders(),
      body: JSON.stringify({
        platform: plat,
        publisher_id: input.publisherId,
        app_id: input.appId,
        nonce_id: input.nonceId,
        token: input.token,
        ...(typeof input.counter === 'number' ? { counter: input.counter } : {}),
        ...(input.keyId ? { key_id: input.keyId } : {}),
      }),
    });
    const body = (await resp.json().catch(() => null)) as Record<string, unknown> | null;
    const kind: DeviceAttestation['kind'] = plat === 'ios' || plat === 'apple_app_attest' ? 'app_attest' : 'play_integrity';
    return {
      status: resp.status,
      body,
      attestation: { kind, token: input.token, timestamp: Math.floor(this.now() / 1000), app_id: input.appId },
    };
  }

  async reportAd(
    decision: Decision | null,
    opts?: {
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
    const brand = this.resolveBrand(opts?.brandId);
    const payload: Record<string, unknown> = {
      request_id: decision?.requestId || '',
      campaign_id: decision?.campaignId || '',
      creative_id: decision?.creativeId || '',
      site_id: opts?.siteId || '',
      zone_id: opts?.zoneId || '',
      publisher_id: opts?.publisherId || '',
      reason_code: opts?.reasonCode || 'misleading',
      action: opts?.action || 'report',
      comment: opts?.comment || '',
      page_url: opts?.pageUrl || '',
      user_key: opts?.userKey || '',
    };
    if (brand) payload.brand_id = brand;
    const resp = await this.fetchImpl(`${this.endpoint}/v1/public/ad-feedback`, {
      method: 'POST',
      headers: this.buildHeaders(brand),
      body: JSON.stringify(payload),
    });
    const body = (await resp.json().catch(() => null)) as Record<string, unknown> | null;
    return { status: resp.status, body };
  }

  async reportAdFeedback(
    decision: Decision | null,
    opts?: Parameters<AdsosClient['reportAd']>[1],
  ): Promise<{ status: number; body: Record<string, unknown> | null }> {
    return this.reportAd(decision, opts);
  }

  async submitCmpReceipt(input: {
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
  }): Promise<{ status: number; body: Record<string, unknown> | null }> {
    const brand = this.resolveBrand(input.brandId);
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
    const resp = await this.fetchImpl(`${this.endpoint}/v1/public/cmp/receipt`, {
      method: 'POST',
      headers: this.buildHeaders(brand),
      body: JSON.stringify(payload),
    });
    const body = (await resp.json().catch(() => null)) as Record<string, unknown> | null;
    return { status: resp.status, body };
  }

  async releaseOnNoRender(decision: Decision, reason = 'no_render'): Promise<number> {
    if (decision.passback) return 204;
    const proof = parseTrackerProof(decision.trackers.impression);
    const resp = await this.fetchImpl(`${this.endpoint}/v1/reservations/release`, {
      method: 'POST',
      headers: this.buildHeaders(),
      body: JSON.stringify({ request_id: proof.rid, exp: proof.exp, sig: proof.sig, reason }),
    });
    return resp.status;
  }

  buildVastUrl(siteId: string, zoneId: string, placement = 'rewarded', extra?: Record<string, string>): string {
    const u = new URL(`${this.endpoint}/v1/vast`);
    u.searchParams.set('site', siteId);
    u.searchParams.set('zone', zoneId);
    u.searchParams.set('placement', placement);
    if (this.brandId) u.searchParams.set('brand_id', this.brandId);
    if (extra) {
      for (const [k, v] of Object.entries(extra)) u.searchParams.set(k, v);
    }
    return u.toString();
  }
}
