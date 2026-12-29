// AdsOS 4.1 Cocos Creator Commercial Interstitial Ad — MIT License
import type { AdsosClient, AdRequestInput, Decision } from './AdsosClient.ts';
import {
  buildCircularProgressRingSvg,
  COMPLIANCE_I18N_LABELS,
  escapeHtml,
  isCreativeHidden,
  recordCreativeClickHide,
  resolveDualTrackClick,
  resolveSafeLanding,
  resolveStyleTokens,
  resolveZoneControls,
} from './AdsosClient.ts';

export interface InterstitialAdCallbacks {
  parentNode?: any;
  domContainer?: any;
  locale?: string;
  countdownSec?: number;
  onShown?: (decision: Decision) => void;
  onClick?: (decision: Decision, landingUrl: string | null) => void;
  onClosed?: () => void;
  onReportFeedback?: (decision: Decision, reasonCode: string, action: string) => void;
}

export class AdsosInterstitialAd {
  private readonly client: AdsosClient;
  private readonly callbacks: InterstitialAdCallbacks;
  private decision: Decision | null = null;
  private shown = false;
  private closed = false;
  private showFeedback = false;
  private elapsedMs = 0;
  private countdownMs = 5000;
  private overlayNode: any = null;
  private domOverlay: any = null;
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(client: AdsosClient, callbacks: InterstitialAdCallbacks = {}) {
    this.client = client;
    this.callbacks = callbacks;
  }

  async load(inputOrSiteId: AdRequestInput | string, zoneId?: string, country = 'US'): Promise<Decision | null> {
    this.shown = false;
    this.closed = false;
    this.elapsedMs = 0;
    this.stopTimer();
    this.teardownOverlay();

    const input: AdRequestInput = typeof inputOrSiteId === 'string'
      ? {
          siteId: inputOrSiteId,
          zoneId: zoneId || '',
          presentation: 'interstitial',
          geo: { country },
          consent: { region: 'NONE' },
        }
      : { ...inputOrSiteId, presentation: inputOrSiteId.presentation || 'interstitial' };

    const res = await this.client.requestAd(input);
    if (res.passback || !res.filled || !res.decision || isCreativeHidden(res.decision)) {
      this.decision = null;
      return null;
    }
    this.decision = res.decision;
    const zc = resolveZoneControls(res.decision);
    const hasExplicitDelay = zc.closeDelaySec !== null || typeof res.decision.countdownSec === 'number' || typeof this.callbacks.countdownSec === 'number';
    const sec = hasExplicitDelay
      ? (zc.closeDelaySec ?? res.decision.countdownSec ?? this.callbacks.countdownSec ?? 5)
      : (res.decision.compliance?.one_click_close_required ? 0 : 5);
    this.countdownMs = Math.max(0, sec * 1000);
    return this.decision;
  }

  isShown(): boolean {
    return this.shown;
  }

  isClosed(): boolean {
    return this.closed;
  }

  getRemainingSec(): number {
    return Math.max(0, Math.ceil((this.countdownMs - this.elapsedMs) / 1000));
  }

  isCloseEnabled(): boolean {
    return this.elapsedMs >= this.countdownMs;
  }

  async show(): Promise<boolean> {
    if (!this.decision || this.closed) return false;
    this.shown = true;
    await this.client.trackImpression(this.decision, true);
    this.mountInterstitialOverlay(this.decision);
    this.callbacks.onShown?.(this.decision);
    return true;
  }

  tickCountdown(deltaMs: number): boolean {
    if (!this.decision || !this.shown || this.closed) return this.isCloseEnabled();
    this.elapsedMs = Math.min(this.countdownMs, this.elapsedMs + Math.max(0, deltaMs));
    if (this.elapsedMs >= this.countdownMs) {
      this.stopTimer();
    }
    this.refreshDomOverlay();
    return this.isCloseEnabled();
  }

  async handleClick(): Promise<string | null> {
    if (!this.decision || this.closed) return null;
    const clickPlan = resolveDualTrackClick(this.decision);
    if (!clickPlan || clickPlan.shouldPostAsyncClick) {
      await this.client.trackClick(this.decision, {
        timeToClickMs: this.elapsedMs,
        visibleRatioBps: 10000,
        pageVisible: true,
      });
    }
    const safeUrl = clickPlan ? clickPlan.url : resolveSafeLanding(this.decision);
    if (recordCreativeClickHide(this.decision)) {
      this.elapsedMs = this.countdownMs;
      await this.close();
    }
    if (safeUrl) {
      const ccObj = (globalThis as any).cc;
      if (ccObj?.sys?.openURL) ccObj.sys.openURL(safeUrl);
    }
    this.callbacks.onClick?.(this.decision, safeUrl);
    return safeUrl;
  }

  async reportAd(
    reasonCode: 'offensive' | 'misleading' | 'irrelevant' | 'repetitive' | 'malware' | 'illegal' | 'other' = 'misleading',
    action: 'report' | 'mute' = 'report',
  ): Promise<number> {
    if (!this.decision) return 0;
    const target = this.decision;
    this.elapsedMs = this.countdownMs;
    await this.close();
    const res = await this.client.reportAd(target, { reasonCode, action });
    this.callbacks.onReportFeedback?.(target, reasonCode, action);
    return res.status;
  }

  async close(): Promise<boolean> {
    if (this.closed) return true;
    if (this.shown && !this.isCloseEnabled()) {
      return false;
    }
    this.closed = true;
    this.stopTimer();
    this.teardownOverlay();
    if (this.decision && !this.shown) {
      await this.client.releaseOnNoRender(this.decision, 'user_closed');
    }
    this.callbacks.onClosed?.();
    return true;
  }

  renderHtml(): string {
    if (!this.decision) return '';
    const d = this.decision;
    const loc = this.callbacks.locale || 'en';
    const labels = COMPLIANCE_I18N_LABELS[loc] || COMPLIANCE_I18N_LABELS.en;
    const zc = resolveZoneControls(d);
    const tokens = resolveStyleTokens(d.style, {
      theme: d.style?.tokens?.theme === 'light' ? 'light' : 'dark',
      zoneControls: zc,
    });
    const adLabel = escapeHtml(d.compliance?.ad_label_text || labels.adLabel);
    const sponsorRaw = d.sponsor || d.sponsorName || d.brandName || labels.adLabel;
    const sponsor = escapeHtml(sponsorRaw);
    const initials = escapeHtml(sponsorRaw.replace(/[^A-Za-z0-9\u4e00-\u9fff]/g, '').slice(0, 2).toUpperCase() || 'AD');
    const title = escapeHtml(d.title || sponsor);
    const body = escapeHtml(d.body || '');
    const cta = escapeHtml(d.cta || (loc.startsWith('zh') ? '立即体验' : 'Play Now'));
    const promoCode = String(d.promoCode || d.promo_code || '').trim().slice(0, 40);
    const promoHtml = promoCode
      ? `<div data-adsos-promo-code="${escapeHtml(promoCode)}" style="display:inline-flex;align-self:flex-start;padding:4px 10px;border-radius:999px;background:#fef3c7;color:#0f172a;border:1px dashed #d97706;font-size:11px;font-weight:800">Code: ${escapeHtml(promoCode)}</div>`
      : '';
    const remSec = this.getRemainingSec();
    const totalSec = Math.max(1, Math.round(this.countdownMs / 1000));
    const canClose = this.isCloseEnabled();
    const ringSvg = buildCircularProgressRingSvg(remSec, totalSec, { ringColor: '#f8fafc', size: 44 });

    const heroHtml = d.imageUrl
      ? `<img src="${escapeHtml(d.imageUrl)}" alt="${title}" style="display:block;width:100%;height:240px;object-fit:contain;background:#0f172a;border:0" />`
      : `<div style="width:100%;height:240px;background:linear-gradient(135deg,#0f172a 0%,#1e3a8a 100%);display:flex;align-items:center;justify-content:center;padding:24px;box-sizing:border-box;color:#f8fafc;font-size:20px;font-weight:800;text-align:center">${title}</div>`;
    const iconHtml = d.iconUrl
      ? `<img src="${escapeHtml(d.iconUrl)}" alt="${sponsor}" style="width:44px;height:44px;border-radius:12px;object-fit:cover;flex-shrink:0" />`
      : `<div style="width:44px;height:44px;border-radius:12px;background:${escapeHtml(tokens.ctaBg)};color:${escapeHtml(tokens.ctaText)};display:flex;align-items:center;justify-content:center;font-weight:800;font-size:15px;flex-shrink:0">${initials}</div>`;
    const feedbackSheetHtml = this.showFeedback
      ? '<div data-adsos-interstitial-feedback="1" style="position:absolute;inset:0;z-index:30;background:rgba(15,23,42,0.94);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;padding:20px;box-sizing:border-box">' +
          `<div style="color:#f8fafc;font-size:14px;font-weight:800">${adLabel} · AdChoices</div>` +
          `<button type="button" data-adsos-fb-mute="1" style="width:100%;max-width:220px;border:0;border-radius:999px;padding:10px 16px;background:rgba(255,255,255,0.14);color:#f8fafc;font-size:13px;font-weight:700;cursor:pointer">${escapeHtml(labels.closeAd)}</button>` +
          `<button type="button" data-adsos-fb-report="1" style="width:100%;max-width:220px;border:0;border-radius:999px;padding:10px 16px;background:rgba(255,255,255,0.14);color:#f8fafc;font-size:13px;font-weight:700;cursor:pointer">${escapeHtml(labels.reportOrMute)}</button>` +
          (d.compliance?.why_this_ad_url ? `<button type="button" data-adsos-fb-why="1" style="width:100%;max-width:220px;border:0;border-radius:999px;padding:10px 16px;background:rgba(56,189,248,0.2);color:#38bdf8;font-size:13px;font-weight:700;cursor:pointer">${escapeHtml(labels.whyThisAd)}</button>` : '') +
          '<button type="button" data-adsos-fb-cancel="1" style="border:0;background:transparent;color:#cbd5e1;font-size:12px;font-weight:600;padding:6px 12px;cursor:pointer">Cancel</button>' +
        '</div>'
      : '';

    return (
      `<div data-adsos-cocos-interstitial="1" style="position:fixed;inset:0;z-index:9999;background:rgba(2,6,23,0.86);backdrop-filter:blur(10px);display:flex;align-items:center;justify-content:center;padding:max(16px,env(safe-area-inset-top)) 16px max(16px,env(safe-area-inset-bottom));box-sizing:border-box;font-family:${escapeHtml(tokens.fontFamily)}">` +
        `<div data-adsos-interstitial-card="1" style="position:relative;width:100%;max-width:420px;max-height:92vh;overflow-y:auto;border-radius:${escapeHtml(tokens.borderRadius)};background:${escapeHtml(tokens.surfaceColor)};color:${escapeHtml(tokens.textColor)};border:1px solid ${escapeHtml(tokens.borderColor)};box-shadow:0 24px 56px rgba(2,6,23,0.55)">` +
          '<div style="position:relative;width:100%;background:#0f172a">' +
            heroHtml +
            `<button type="button" data-adsos-interstitial-adchoices="1" style="position:absolute;top:12px;left:12px;border:0;border-radius:999px;padding:4px 10px;background:${escapeHtml(tokens.badgeBg)};color:${escapeHtml(tokens.badgeText)};font-size:11px;font-weight:600;cursor:pointer">${adLabel} · ⓘ</button>` +
            `<button type="button" data-adsos-interstitial-close="1" ${canClose ? '' : 'disabled '}aria-label="${canClose ? 'Close ad' : `${remSec}s remaining`}" style="position:absolute;top:12px;right:12px;width:44px;height:44px;min-width:44px;min-height:44px;padding:0;border:0;border-radius:999px;background:transparent;cursor:${canClose ? 'pointer' : 'default'};display:flex;align-items:center;justify-content:center">${ringSvg}</button>` +
          '</div>' +
          '<div style="padding:18px;display:flex;flex-direction:column;gap:10px">' +
            '<div style="display:flex;align-items:center;gap:12px">' +
              iconHtml +
              `<div style="min-width:0;flex:1"><div style="font-size:17px;font-weight:800;line-height:1.3;color:${escapeHtml(tokens.textColor)}">${title}</div><div style="font-size:12px;color:${escapeHtml(tokens.mutedColor)};margin-top:2px">${sponsor}</div></div>` +
            '</div>' +
            (body ? `<p style="margin:0;font-size:13px;line-height:1.45;color:${escapeHtml(tokens.mutedColor)}">${body}</p>` : '') +
            promoHtml +
            `<button type="button" data-adsos-interstitial-cta="1" style="width:100%;border:0;border-radius:999px;padding:12px 18px;background:${escapeHtml(tokens.ctaBg)};color:${escapeHtml(tokens.ctaText)};font-size:14px;font-weight:800;cursor:pointer;margin-top:4px">${cta}</button>` +
          '</div>' +
          feedbackSheetHtml +
        '</div>' +
      '</div>'
    );
  }

  private mountInterstitialOverlay(decision: Decision): void {
    const loc = this.callbacks.locale || 'en';
    const labels = COMPLIANCE_I18N_LABELS[loc] || COMPLIANCE_I18N_LABELS.en;
    const ccObj = (globalThis as any).cc;
    if (ccObj && typeof ccObj.Node === 'function') {
      const node = new ccObj.Node('AdsosInterstitialOverlay');
      if (ccObj.Label) {
        const badge = new ccObj.Node('AdBadge');
        const lbl = badge.addComponent(ccObj.Label);
        if (lbl) lbl.string = `${decision.compliance?.ad_label_text || labels.adLabel} · ⓘ`;
        node.addChild?.(badge);
      }
      this.callbacks.parentNode?.addChild?.(node);
      this.overlayNode = node;
      if (this.countdownMs > 0) {
        this.timer = setInterval(() => { this.tickCountdown(1000); }, 1000);
      }
      return;
    }

    const doc = (globalThis as any).document;
    const container = this.callbacks.domContainer;
    if (doc && container && typeof doc.createElement === 'function') {
      const wrap = doc.createElement('div');
      wrap.innerHTML = this.renderHtml();
      wrap.addEventListener?.('click', (ev?: any) => {
        const tgt = ev?.target?.closest?.('[data-adsos-interstitial-close],[data-adsos-interstitial-cta],[data-adsos-interstitial-adchoices],[data-adsos-fb-mute],[data-adsos-fb-report],[data-adsos-fb-why],[data-adsos-fb-cancel]');
        if (!tgt) return;
        if (tgt.hasAttribute?.('data-adsos-interstitial-close')) {
          void this.close();
        } else if (tgt.hasAttribute?.('data-adsos-interstitial-cta')) {
          void this.handleClick();
        } else if (tgt.hasAttribute?.('data-adsos-interstitial-adchoices')) {
          this.showFeedback = !this.showFeedback;
          this.refreshDomOverlay();
        } else if (tgt.hasAttribute?.('data-adsos-fb-mute')) {
          void this.reportAd('repetitive', 'mute');
        } else if (tgt.hasAttribute?.('data-adsos-fb-report')) {
          void this.reportAd('misleading', 'report');
        } else if (tgt.hasAttribute?.('data-adsos-fb-why')) {
          const u = (this.decision?.compliance?.why_this_ad_url || '').trim();
          if (u.startsWith('https://') || u.startsWith('http://')) {
            (globalThis as any).open?.(u, '_blank', 'noopener,noreferrer');
          }
          this.showFeedback = false;
          this.refreshDomOverlay();
        } else if (tgt.hasAttribute?.('data-adsos-fb-cancel')) {
          this.showFeedback = false;
          this.refreshDomOverlay();
        }
      });
      container.appendChild?.(wrap);
      this.domOverlay = wrap;
      if (this.countdownMs > 0) {
        this.timer = setInterval(() => { this.tickCountdown(1000); }, 1000);
      }
    }
  }

  private refreshDomOverlay(): void {
    if (this.domOverlay && 'innerHTML' in this.domOverlay) {
      this.domOverlay.innerHTML = this.renderHtml();
    }
  }

  private stopTimer(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private teardownOverlay(): void {
    if (this.overlayNode) {
      this.overlayNode.active = false;
      this.overlayNode.destroy?.();
      this.overlayNode = null;
    }
    if (this.domOverlay) {
      this.domOverlay.remove?.();
      this.domOverlay = null;
    }
  }
}
