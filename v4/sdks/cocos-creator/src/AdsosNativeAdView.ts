// AdsOS 4.1 Cocos Creator Commercial Native & DPA Editorial Card — MIT License
import type { AdsosClient, AdRequestInput, Decision, ProductItem } from './AdsosClient.ts';
import {
  COMPLIANCE_I18N_LABELS,
  computeRectVisibilityBps,
  escapeHtml,
  isCreativeHidden,
  recordCreativeClickHide,
  resolveDualTrackClick,
  resolveSafeLanding,
  resolveStyleTokens,
  resolveZoneControls,
} from './AdsosClient.ts';

export interface CocosNativeCallbacks {
  parentNode?: any;
  domContainer?: any;
  locale?: string;
  requireViewportPixelForImpression?: boolean;
  onRendered?: (decision: Decision) => void;
  onClick?: (decision: Decision, landingUrl: string | null) => void;
  onReportFeedback?: (decision: Decision, reasonCode: string, action: string) => void;
  onClose?: () => void;
}

function activeProducts(items?: ProductItem[]): ProductItem[] {
  if (!Array.isArray(items)) return [];
  return items.filter((p) => String((p as any)?.availability || '').toLowerCase() !== 'out_of_stock');
}

export function renderCocosNativeHtml(
  decision: Decision,
  opts?: { locale?: string; showFeedback?: boolean },
): string {
  const loc = opts?.locale || 'en';
  const base = COMPLIANCE_I18N_LABELS[loc] || COMPLIANCE_I18N_LABELS.en;
  const zc = resolveZoneControls(decision);
  const explicitTheme = decision.style?.tokens?.theme === 'dark' || decision.style?.tokens?.dark_mode === 'true'
    ? 'dark'
    : 'light';
  const tokens = resolveStyleTokens(decision.style, {
    theme: explicitTheme,
    zoneControls: zc,
  });
  const dir = String(decision.style?.layout?.direction || 'column').toLowerCase() === 'row' ? 'row' : 'column';
  const adLabel = escapeHtml(decision.compliance?.ad_label_text || base.adLabel);
  const sponsorRaw = decision.sponsor || decision.sponsorName || decision.brandName || base.adLabel;
  const sponsor = escapeHtml(sponsorRaw);
  const title = escapeHtml(decision.title || sponsorRaw);
  const body = escapeHtml(decision.body || '');
  const cta = escapeHtml(decision.cta || (loc.startsWith('zh') ? '立即了解' : 'Learn more'));
  const promoCode = String(decision.promoCode || decision.promo_code || '').trim().slice(0, 40);
  const promoHtml = promoCode
    ? `<span data-adsos-promo-code="${escapeHtml(promoCode)}" style="display:inline-flex;align-self:flex-start;padding:3px 10px;border-radius:999px;background:#fef3c7;color:#0f172a;border:1px dashed #d97706;font-size:11px;font-weight:800">Code: ${escapeHtml(promoCode)}</span>`
    : '';
  const mediaBg = tokens.theme === 'dark' ? '#1e293b' : '#f1f5f9';
  const mediaHtml = decision.imageUrl
    ? `<div style="flex:0 0 auto;${dir === 'row' ? 'width:124px;height:112px;' : 'width:100%;height:156px;'}border-radius:10px;overflow:hidden;background:${mediaBg}">` +
        `<img src="${escapeHtml(decision.imageUrl)}" alt="${title}" style="display:block;width:100%;height:100%;object-fit:contain;border:0" />` +
      '</div>'
    : '';
  const priceCol = tokens.theme === 'dark' ? '#93c5fd' : '#1d4ed8';
  const discCol = tokens.theme === 'dark' ? '#6ee7b7' : '#047857';
  const prods = activeProducts(decision.products);
  const dpaHtml = prods.length > 0
    ? '<div data-adsos-products="1" style="display:flex;gap:8px;overflow-x:auto;padding-bottom:2px">' +
        prods.slice(0, 6).map((p) => {
          const pTitle = escapeHtml(p.title || p.skuId || p.sku_id || 'Item');
          const pImg = p.imageUrl || p.image_url;
          const pPrice = p.price !== undefined && p.price !== null ? escapeHtml(String(p.price)) : '';
          const pOrig = p.originalPrice ?? p.original_price;
          const pDisc = escapeHtml(p.discountText || p.discount_text || '');
          const rawPUrl = String(p.landingUrl || p.landing_url || '').trim();
          const safePUrl = /^https?:\/\//i.test(rawPUrl) ? escapeHtml(rawPUrl) : '';
          const inner =
            (pImg ? `<img src="${escapeHtml(pImg)}" alt="${pTitle}" style="width:100%;height:68px;object-fit:contain;border-radius:6px;background:${mediaBg};display:block" />` : '') +
            `<div style="font-size:11.5px;font-weight:700;color:${escapeHtml(tokens.textColor)};line-height:1.25">${pTitle}</div>` +
            `<div style="display:flex;align-items:center;gap:5px;flex-wrap:wrap">${pPrice ? `<span data-adsos-dpa-price="1" style="font-size:12px;font-weight:800;color:${priceCol}">${pPrice}</span>` : ''}${pOrig ? `<span style="font-size:10px;color:${escapeHtml(tokens.mutedColor)};text-decoration:line-through">${escapeHtml(String(pOrig))}</span>` : ''}${pDisc ? `<span data-adsos-dpa-discount="1" style="font-size:10px;font-weight:700;color:${discCol}">${pDisc}</span>` : ''}</div>`;
          const cardStyle = `flex:0 0 124px;padding:7px;border-radius:10px;border:1px solid ${escapeHtml(tokens.borderColor)};background:${escapeHtml(tokens.surfaceColor)};display:flex;flex-direction:column;gap:4px;box-sizing:border-box;text-decoration:none;color:inherit`;
          return safePUrl
            ? `<a data-sku="${escapeHtml(p.skuId || p.sku_id || '')}" href="${safePUrl}" target="_blank" rel="noopener noreferrer" style="${cardStyle}">${inner}</a>`
            : `<div data-sku="${escapeHtml(p.skuId || p.sku_id || '')}" style="${cardStyle}">${inner}</div>`;
        }).join('') +
      '</div>'
    : '';
  const feedbackHtml = opts?.showFeedback
    ? '<div data-adsos-native-feedback="1" style="position:absolute;inset:0;z-index:20;background:rgba(15,23,42,0.94);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;padding:16px;box-sizing:border-box">' +
        `<button type="button" data-adsos-fb-mute="1" style="border:0;border-radius:999px;padding:7px 14px;background:rgba(255,255,255,0.14);color:#ffffff;font-size:12px;font-weight:700;cursor:pointer">${escapeHtml(base.closeAd)}</button>` +
        `<button type="button" data-adsos-fb-report="1" style="border:0;border-radius:999px;padding:7px 14px;background:rgba(255,255,255,0.14);color:#ffffff;font-size:12px;font-weight:700;cursor:pointer">${escapeHtml(base.reportOrMute)}</button>` +
        '<button type="button" data-adsos-fb-cancel="1" style="border:0;background:transparent;color:#cbd5e1;font-size:11px;font-weight:600;cursor:pointer">Cancel</button>' +
      '</div>'
    : '';

  return (
    `<article data-adsos-cocos-native="1" data-dir="${dir}" style="position:relative;display:flex;flex-direction:${dir};gap:10px;width:100%;max-width:420px;padding:12px;box-sizing:border-box;border-radius:${escapeHtml(tokens.borderRadius)};background:${escapeHtml(tokens.surfaceColor)};color:${escapeHtml(tokens.textColor)};border:1px solid ${escapeHtml(tokens.borderColor)};overflow:hidden;font-family:${escapeHtml(tokens.fontFamily)}">` +
      `<button type="button" data-adsos-native-adchoices="1" style="position:absolute;top:8px;right:8px;z-index:10;border:0;border-radius:999px;padding:2px 8px;background:${escapeHtml(tokens.badgeBg)};color:${escapeHtml(tokens.badgeText)};font-size:10px;font-weight:600;cursor:pointer">${adLabel} · ⓘ</button>` +
      mediaHtml +
      '<div style="display:flex;flex-direction:column;gap:6px;min-width:0;flex:1">' +
        `<div style="font-size:11px;font-weight:600;color:${escapeHtml(tokens.mutedColor)};padding-right:64px">${adLabel} · ${sponsor}</div>` +
        `<h3 style="margin:0;font-size:15px;font-weight:800;line-height:1.3;color:${escapeHtml(tokens.textColor)}">${title}</h3>` +
        (body ? `<p style="margin:0;font-size:13px;line-height:1.4;color:${escapeHtml(tokens.mutedColor)}">${body}</p>` : '') +
        promoHtml +
        dpaHtml +
        `<button type="button" data-adsos-native-cta="1" style="align-self:flex-start;border:0;border-radius:999px;padding:8px 16px;background:${escapeHtml(tokens.ctaBg)};color:${escapeHtml(tokens.ctaText)};font-size:13px;font-weight:700;cursor:pointer;margin-top:2px">${cta}</button>` +
      '</div>' +
      feedbackHtml +
    '</article>'
  );
}

export class AdsosNativeAdView {
  private readonly client: AdsosClient;
  private readonly callbacks: CocosNativeCallbacks;
  private decision: Decision | null = null;
  private rendered = false;
  private closed = false;
  private showFeedback = false;
  private renderedAtMs = 0;
  private domRoot: any = null;
  private rootNode: any = null;

  constructor(client: AdsosClient, callbacks: CocosNativeCallbacks = {}) {
    this.client = client;
    this.callbacks = callbacks;
  }

  async load(input: AdRequestInput): Promise<Decision | null> {
    this.rendered = false;
    this.closed = false;
    this.showFeedback = false;
    this.teardown();
    const res = await this.client.requestAd({ ...input, presentation: input.presentation || 'native_feed' });
    if (res.passback || !res.filled || !res.decision || isCreativeHidden(res.decision)) {
      this.decision = null;
      return null;
    }
    this.decision = res.decision;
    this.mount(res.decision);
    return this.decision;
  }

  renderHtml(): string {
    if (!this.decision) return '';
    return renderCocosNativeHtml(this.decision, {
      locale: this.callbacks.locale || 'en',
      showFeedback: this.showFeedback,
    });
  }

  async confirmRendered(visibleRatioBps = 10000): Promise<number> {
    if (!this.decision || this.rendered || this.closed) return 0;
    const need1px = this.callbacks.requireViewportPixelForImpression !== false ||
      Boolean(resolveZoneControls(this.decision).appNativeRequireViewport1px);
    if (need1px && visibleRatioBps <= 0) return 0;
    this.rendered = true;
    this.renderedAtMs = Date.now();
    const status = await this.client.trackImpression(this.decision, true);
    this.callbacks.onRendered?.(this.decision);
    return status;
  }

  async onTickVisibility(x: number, y: number, w: number, h: number, winW: number, winH: number): Promise<boolean> {
    if (!this.decision || this.closed) return false;
    const bps = computeRectVisibilityBps(x, y, w, h, winW, winH);
    if (!this.rendered && bps > 0) {
      await this.confirmRendered(bps);
      return true;
    }
    return this.rendered;
  }

  async handleClick(): Promise<string | null> {
    if (!this.decision || this.closed) return null;
    const elapsed = this.renderedAtMs > 0 ? Math.max(0, Date.now() - this.renderedAtMs) : 0;
    const clickPlan = resolveDualTrackClick(this.decision);
    if (!clickPlan || clickPlan.shouldPostAsyncClick) {
      await this.client.trackClick(this.decision, { timeToClickMs: elapsed, visibleRatioBps: 10000, pageVisible: true });
    }
    const safeUrl = clickPlan ? clickPlan.url : resolveSafeLanding(this.decision);
    if (recordCreativeClickHide(this.decision)) {
      this.closed = true;
      this.teardown();
    }
    this.callbacks.onClick?.(this.decision, safeUrl);
    return safeUrl;
  }

  async reportAd(reasonCode: 'misleading' | 'repetitive' = 'misleading', action: 'report' | 'mute' = 'report'): Promise<number> {
    if (!this.decision) return 0;
    const target = this.decision;
    this.closed = true;
    this.teardown();
    const res = await this.client.reportAd(target, { reasonCode, action });
    this.callbacks.onReportFeedback?.(target, reasonCode, action);
    this.callbacks.onClose?.();
    return res.status;
  }

  private mount(decision: Decision): void {
    const ccObj = (globalThis as any).cc;
    if (ccObj && typeof ccObj.Node === 'function') {
      const node = new ccObj.Node('AdsosNativeCard');
      if (ccObj.Label) {
        const lbl = node.addComponent(ccObj.Label);
        if (lbl) lbl.string = decision.title || decision.sponsor || 'Sponsored';
      }
      this.callbacks.parentNode?.addChild?.(node);
      this.rootNode = node;
      return;
    }
    const doc = (globalThis as any).document;
    const container = this.callbacks.domContainer;
    if (doc && container && typeof doc.createElement === 'function') {
      const wrap = doc.createElement('div');
      wrap.innerHTML = this.renderHtml();
      wrap.addEventListener?.('click', (ev?: any) => {
        const tgt = ev?.target?.closest?.('[data-adsos-native-cta],[data-adsos-native-adchoices],[data-adsos-fb-mute],[data-adsos-fb-report],[data-adsos-fb-cancel]');
        if (!tgt) return;
        if (tgt.hasAttribute?.('data-adsos-native-cta')) {
          void this.handleClick();
        } else if (tgt.hasAttribute?.('data-adsos-native-adchoices')) {
          this.showFeedback = !this.showFeedback;
          wrap.innerHTML = this.renderHtml();
        } else if (tgt.hasAttribute?.('data-adsos-fb-mute')) {
          void this.reportAd('repetitive', 'mute');
        } else if (tgt.hasAttribute?.('data-adsos-fb-report')) {
          void this.reportAd('misleading', 'report');
        } else if (tgt.hasAttribute?.('data-adsos-fb-cancel')) {
          this.showFeedback = false;
          wrap.innerHTML = this.renderHtml();
        }
      });
      container.appendChild?.(wrap);
      this.domRoot = wrap;
    }
  }

  private teardown(): void {
    if (this.rootNode) {
      this.rootNode.active = false;
      this.rootNode.destroy?.();
      this.rootNode = null;
    }
    if (this.domRoot) {
      this.domRoot.remove?.();
      this.domRoot = null;
    }
  }
}
