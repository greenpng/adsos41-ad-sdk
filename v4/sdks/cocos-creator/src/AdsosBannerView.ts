// AdsOS 4.1 Cocos Creator Banner View — MIT License
import type { AdsosClient, AdRequestInput, Decision } from './AdsosClient.ts';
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
  sanitizePassbackHtml,
} from './AdsosClient.ts';

export interface CocosBannerCallbacks {
  parentNode?: any;
  domContainer?: any;
  locale?: string;
  width?: number;
  height?: number;
  requireViewportPixelForImpression?: boolean;
  onRendered?: (decision: Decision) => void;
  onPassback?: (passbackHtml: string) => void;
  onClick?: (decision: Decision, landingUrl: string | null) => void;
  onWhyThisAd?: (url: string) => void;
  onDoNotSell?: (decision: Decision) => void;
  onReportFeedback?: (decision: Decision, reasonCode: string, action: string) => void;
  onClose?: () => void;
}

export function renderCocosBannerHtml(
  decision: Decision,
  opts?: { width?: number; height?: number; locale?: string; showFeedback?: boolean },
): string {
  const loc = opts?.locale || 'en';
  const base = COMPLIANCE_I18N_LABELS[loc] || COMPLIANCE_I18N_LABELS.en;
  const zc = resolveZoneControls(decision);
  const tokens = resolveStyleTokens(decision.style, {
    theme: decision.style?.tokens?.theme === 'light' ? 'light' : 'dark',
    zoneControls: zc,
  });
  const width = Math.max(120, Math.floor(opts?.width || decision.width || 320));
  const height = Math.max(40, Math.floor(opts?.height || decision.height || 50));
  const isCompactBanner = height <= 90;
  const adLabel = escapeHtml(decision.compliance?.ad_label_text || base.adLabel);
  const title = escapeHtml(decision.title || decision.sponsor || decision.sponsorName || base.adLabel);
  const promoCode = String(decision.promoCode || decision.promo_code || '').trim().slice(0, 40);
  const promoHtml = promoCode && !isCompactBanner
    ? `<span data-adsos-promo-code="${escapeHtml(promoCode)}" style="position:absolute;bottom:4px;left:4px;z-index:10;padding:2px 7px;border-radius:999px;background:#fef3c7;color:#0f172a;border:1px dashed #d97706;font-size:10px;font-weight:800">Code: ${escapeHtml(promoCode)}</span>`
    : '';
  const closeBtn = (decision.compliance?.one_click_close_required || zc.closeable === true)
    ? '<button type="button" data-adsos-banner-close="1" aria-label="Close ad" style="border:0;background:transparent;color:#ffffff;font-size:13px;font-weight:700;cursor:pointer;padding:0 2px;line-height:1">×</button>'
    : '';
  const mediaHtml = decision.imageUrl
    ? `<img data-adsos-banner-img="1" src="${escapeHtml(decision.imageUrl)}" alt="${title}" style="display:block;width:${width}px;height:${height}px;max-width:100%;object-fit:contain;background:${escapeHtml(tokens.bgColor)};border:0" />`
    : `<div style="width:${width}px;height:${height}px;max-width:100%;display:flex;align-items:center;justify-content:center;padding:0 12px;box-sizing:border-box;background:${escapeHtml(tokens.surfaceColor)};color:${escapeHtml(tokens.textColor)};font-size:13px;font-weight:700">${title}</div>`;
  const feedbackHtml = opts?.showFeedback
    ? `<div data-adsos-banner-feedback="1" style="position:absolute;inset:0;z-index:20;background:rgba(15,23,42,0.92);display:flex;align-items:center;justify-content:center;gap:6px;padding:4px 8px;box-sizing:border-box;overflow-x:auto;white-space:nowrap">` +
        `<button type="button" data-adsos-fb-action="mute" style="border:0;border-radius:6px;background:#f1f5f9;color:#0f172a;font-size:10px;font-weight:700;padding:4px 8px;cursor:pointer;flex:0 0 auto">${escapeHtml(base.closeAd)}</button>` +
        `<button type="button" data-adsos-fb-action="report" style="border:0;border-radius:6px;background:#ffffff;color:#0f172a;font-size:10px;font-weight:700;padding:4px 8px;cursor:pointer;flex:0 0 auto">${escapeHtml(base.reportOrMute)}</button>` +
        `<button type="button" data-adsos-fb-action="close-menu" style="border:0;border-radius:6px;background:${escapeHtml(tokens.ctaBg)};color:${escapeHtml(tokens.ctaText)};font-size:10px;font-weight:700;padding:4px 8px;cursor:pointer;flex:0 0 auto">✕</button>` +
      '</div>'
    : '';

  const cornerPillHtml = isCompactBanner
    ? `<div data-adsos-corner-pill="1" data-adsos-compact="1" style="position:absolute;top:4px;right:4px;z-index:10;display:inline-flex;align-items:center;justify-content:center;gap:2px;min-width:20px;height:20px;padding:${closeBtn ? '0 4px' : '0'};border-radius:999px;background:${escapeHtml(tokens.badgeBg)};color:${escapeHtml(tokens.badgeText)};font-size:11px;font-weight:700;line-height:1">` +
        `<button type="button" data-adsos-adchoices="1" aria-label="${adLabel}" title="${adLabel} · AdChoices" style="border:0;background:transparent;color:${escapeHtml(tokens.badgeText)};font-size:11px;font-weight:700;width:20px;height:20px;display:inline-flex;align-items:center;justify-content:center;padding:0;cursor:pointer;line-height:1">ⓘ</button>` +
        closeBtn +
      '</div>'
    : `<div data-adsos-corner-pill="1" style="position:absolute;top:4px;right:4px;z-index:10;display:inline-flex;align-items:center;gap:4px;padding:2px 7px;border-radius:999px;background:${escapeHtml(tokens.badgeBg)};color:${escapeHtml(tokens.badgeText)};font-size:10px;font-weight:600;line-height:1.4">` +
        `<button type="button" data-adsos-adchoices="1" aria-label="${adLabel}" style="border:0;background:transparent;color:${escapeHtml(tokens.badgeText)};font-size:10px;font-weight:600;padding:0;cursor:pointer">${adLabel} · ⓘ</button>` +
        closeBtn +
      '</div>';

  return (
    `<div data-adsos-cocos-banner="1" style="position:relative;width:${width}px;height:${height}px;max-width:100%;overflow:hidden;box-sizing:border-box;border-radius:${escapeHtml(zc.borderRadiusPx !== null ? `${zc.borderRadiusPx}px` : '8px')};background:${escapeHtml(tokens.bgColor)};font-family:${escapeHtml(tokens.fontFamily)}">` +
      mediaHtml +
      promoHtml +
      cornerPillHtml +
      feedbackHtml +
    '</div>'
  );
}

export class AdsosBannerView {
  private readonly client: AdsosClient;
  private readonly callbacks: CocosBannerCallbacks;
  private decision: Decision | null = null;
  private lastInput: AdRequestInput | null = null;
  private passbackHtml = '';
  private assetLoaded = false;
  private rendered = false;
  private renderFailed = false;
  private closed = false;
  private anchored = false;
  private renderedAtMs = 0;
  private visibleSinceMs = 0;
  private lastRatioBps = 10000;
  private rootNode: any = null;
  private domRoot: any = null;

  constructor(client: AdsosClient, callbacks: CocosBannerCallbacks = {}) {
    this.client = client;
    this.callbacks = callbacks;
  }

  async load(input: AdRequestInput): Promise<Decision | null> {
    this.lastInput = input;
    this.assetLoaded = false;
    this.rendered = false;
    this.renderFailed = false;
    this.closed = false;
    this.anchored = false;
    this.passbackHtml = '';
    this.visibleSinceMs = 0;
    this.renderedAtMs = 0;
    this.teardownNodes();

    const res = await this.client.requestAd(input);
    if (res.passback) {
      this.decision = null;
      this.passbackHtml = res.passbackHtml || '';
      this.mountPassbackView(this.passbackHtml);
      this.callbacks.onPassback?.(this.passbackHtml);
      return null;
    }

    this.decision = res.filled && res.decision && !isCreativeHidden(res.decision) ? res.decision : null;
    if (!this.decision) return null;

    this.mountCreativeTree(this.decision);
    return this.decision;
  }

  renderHtml(opts?: { width?: number; height?: number; showFeedback?: boolean }): string {
    if (!this.decision) return '';
    return renderCocosBannerHtml(this.decision, {
      width: opts?.width ?? this.callbacks.width,
      height: opts?.height ?? this.callbacks.height,
      locale: this.callbacks.locale || 'en',
      showFeedback: opts?.showFeedback,
    });
  }

  isRendered(): boolean {
    return this.rendered;
  }

  isPassback(): boolean {
    return this.passbackHtml.length > 0;
  }

  isClosed(): boolean {
    return this.closed;
  }

  private requiresPixelGate(decision: Decision): boolean {
    return Boolean(this.callbacks.requireViewportPixelForImpression) ||
      Boolean(resolveZoneControls(decision).appNativeRequireViewport1px) ||
      String(decision.format || '').toLowerCase() === 'native_feed';
  }

  async confirmRendered(visibleRatioBps?: number): Promise<number> {
    if (!this.decision || this.rendered || this.renderFailed || this.passbackHtml || this.closed) {
      return 0;
    }
    this.assetLoaded = true;
    if (this.requiresPixelGate(this.decision) && (typeof visibleRatioBps !== 'number' || visibleRatioBps <= 0)) {
      return 0;
    }
    this.rendered = true;
    this.renderedAtMs = Date.now();
    const status = await this.client.trackImpression(this.decision, true);
    this.callbacks.onRendered?.(this.decision);
    return status;
  }

  async failRender(reason = 'asset_load_error'): Promise<number> {
    if (!this.decision || this.rendered || this.renderFailed || this.passbackHtml) {
      return 0;
    }
    this.renderFailed = true;
    return this.client.releaseOnNoRender(this.decision, reason);
  }

  async handleClick(): Promise<string | null> {
    if (!this.decision || this.passbackHtml || this.closed) return null;
    const elapsed = this.renderedAtMs > 0 ? Math.max(0, Date.now() - this.renderedAtMs) : 0;
    const clickPlan = resolveDualTrackClick(this.decision);
    if (!clickPlan || clickPlan.shouldPostAsyncClick) {
      await this.client.trackClick(this.decision, {
        timeToClickMs: elapsed,
        visibleRatioBps: this.lastRatioBps,
        pageVisible: true,
      });
    }
    const safeUrl = clickPlan ? clickPlan.url : resolveSafeLanding(this.decision);
    if (recordCreativeClickHide(this.decision)) {
      this.closed = true;
      this.teardownNodes();
    }
    if (safeUrl) {
      const ccObj = (globalThis as any).cc;
      if (ccObj?.sys?.openURL) {
        ccObj.sys.openURL(safeUrl);
      } else if (typeof (globalThis as any).open === 'function') {
        (globalThis as any).open(safeUrl, '_blank', 'noopener,noreferrer');
      }
    }
    this.callbacks.onClick?.(this.decision, safeUrl);
    return safeUrl;
  }

  handleWhyThisAd(): string | null {
    const raw = (this.decision?.compliance?.why_this_ad_url || '').trim();
    if (!raw.startsWith('https://') && !raw.startsWith('http://')) return null;
    if (this.callbacks.onWhyThisAd) {
      this.callbacks.onWhyThisAd(raw);
    } else {
      const ccObj = (globalThis as any).cc;
      if (ccObj?.sys?.openURL) ccObj.sys.openURL(raw);
    }
    return raw;
  }

  handleDoNotSell(): void {
    if (this.decision) {
      this.callbacks.onDoNotSell?.(this.decision);
    }
  }

  async reportAd(
    reasonCode: 'offensive' | 'misleading' | 'irrelevant' | 'repetitive' | 'malware' | 'illegal' | 'other' = 'misleading',
    action: 'report' | 'mute' = 'report',
    comment = '',
  ): Promise<number> {
    if (!this.decision) return 0;
    const targetDecision = this.decision;
    this.closed = true;
    this.teardownNodes();
    const res = await this.client.reportAd(targetDecision, {
      siteId: this.lastInput?.siteId,
      zoneId: this.lastInput?.zoneId,
      publisherId: this.lastInput?.publisherId,
      userKey: this.lastInput?.userKey,
      reasonCode,
      action,
      comment,
    });
    this.callbacks.onReportFeedback?.(targetDecision, reasonCode, action);
    return res.status;
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    const d = this.decision;
    this.teardownNodes();
    if (d && !this.rendered && !this.renderFailed && !this.passbackHtml) {
      await this.client.releaseOnNoRender(d, 'user_closed');
    }
    this.callbacks.onClose?.();
  }

  complianceLabels(locale = 'en') {
    const c = this.decision?.compliance;
    const base = COMPLIANCE_I18N_LABELS[locale] || COMPLIANCE_I18N_LABELS.en;
    return {
      adLabel: c?.ad_label_text || base.adLabel,
      whyThisAd: base.whyThisAd,
      whyThisAdUrl: c?.why_this_ad_url || '',
      doNotSell: base.doNotSell,
      oneClickCloseRequired: Boolean(c?.one_click_close_required),
      doNotSellLink: Boolean(c?.do_not_sell_link),
      aiDisclosureText: c?.ai_disclosure_text || (c?.ai_generated ? base.aiLabel : ''),
      reportOrMute: base.reportOrMute,
      closeAd: base.closeAd,
    };
  }

  async onTickVisibility(x: number, y: number, w: number, h: number, winW: number, winH: number, nowMs: number): Promise<boolean> {
    if (!this.decision || this.passbackHtml || this.closed) return false;
    const bps = computeRectVisibilityBps(x, y, w, h, winW, winH);
    this.lastRatioBps = bps;
    if (!this.rendered) {
      if (this.assetLoaded && bps > 0) {
        await this.confirmRendered(bps);
      } else {
        return false;
      }
    }
    const isVideo = String(this.decision.kind || '').toLowerCase() === 'video' || Boolean(this.decision.videoUrl);
    const minVisibleMs = isVideo ? 2000 : 1000;
    if (bps < 5000) {
      this.visibleSinceMs = 0;
      return false;
    }
    if (!this.anchored) {
      this.anchored = true;
      this.visibleSinceMs = nowMs;
      await this.client.trackViewability(this.decision, bps, 0, true);
      return false;
    }
    if (this.visibleSinceMs === 0) this.visibleSinceMs = nowMs;
    const elapsed = nowMs - this.visibleSinceMs;
    if (elapsed >= minVisibleMs) {
      await this.client.trackViewability(this.decision, bps, elapsed, true);
      return true;
    }
    return false;
  }

  private mountPassbackView(pbHtml: string): void {
    const safeHtml = sanitizePassbackHtml(pbHtml);
    const ccObj = (globalThis as any).cc;
    if (ccObj && typeof ccObj.Node === 'function') {
      const node = new ccObj.Node('AdsosPassback');
      const wv = ccObj.WebView ? node.addComponent(ccObj.WebView) : null;
      if (wv && typeof wv.loadHTMLString === 'function') {
        wv.loadHTMLString(safeHtml);
      }
      if (this.callbacks.parentNode?.addChild) {
        this.callbacks.parentNode.addChild(node);
      }
      this.rootNode = node;
      return;
    }
    const doc = (globalThis as any).document;
    const container = this.callbacks.domContainer;
    if (doc && container && typeof doc.createElement === 'function') {
      const frame = doc.createElement('iframe');
      frame.setAttribute?.('sandbox', 'allow-popups');
      frame.setAttribute?.('data-adsos-passback', '1');
      frame.srcdoc = safeHtml;
      container.appendChild?.(frame);
      this.domRoot = frame;
    }
  }

  private mountCreativeTree(decision: Decision): void {
    const labels = this.complianceLabels(this.callbacks.locale || 'en');
    const tokens = resolveStyleTokens(decision.style, { theme: decision.style?.tokens?.theme === 'light' ? 'light' : 'dark' });
    const ccObj = (globalThis as any).cc;
    if (ccObj && typeof ccObj.Node === 'function') {
      const root = new ccObj.Node('AdsosBannerRoot');
      const bw = Math.max(120, Math.floor(this.callbacks.width || decision.width || 320));
      const bh = Math.max(40, Math.floor(this.callbacks.height || decision.height || 50));
      if (ccObj.UITransform) {
        const ut = root.addComponent(ccObj.UITransform);
        ut?.setContentSize?.(bw, bh);
      }
      if (decision.imageUrl && ccObj.Sprite && ccObj.assetManager?.loadRemote) {
        const sprite = root.addComponent(ccObj.Sprite);
        ccObj.assetManager.loadRemote(decision.imageUrl, (err: unknown, imgAsset: any) => {
          if (err || !imgAsset) {
            void this.failRender('asset_load_error');
            return;
          }
          if (ccObj.SpriteFrame && sprite) {
            const sf = new ccObj.SpriteFrame();
            sf.texture = imgAsset;
            sprite.spriteFrame = sf;
          }
          void this.confirmRendered();
        });
      } else if (decision.html && ccObj.WebView) {
        const wv = root.addComponent(ccObj.WebView);
        wv?.loadHTMLString?.(decision.html);
        if (typeof root.on === 'function') {
          root.on('loaded', () => { void this.confirmRendered(); });
          root.on('error', () => { void this.failRender('asset_load_error'); });
        }
      }

      if (typeof root.on === 'function' && ccObj.Node?.EventType?.TOUCH_END) {
        root.on(ccObj.Node.EventType.TOUCH_END, (event?: any) => {
          if (event?.propagationStopped) return;
          void this.handleClick();
        });
      }

      let childOffsetX = bw / 2 - 28;
      const addLabelBtn = (name: string, text: string, handler: () => void) => {
        const child = new ccObj.Node(name);
        if (ccObj.UITransform) {
          const cut = child.addComponent(ccObj.UITransform);
          cut?.setContentSize?.(Math.max(24, text.length * 7 + 12), 20);
        }
        if (typeof child.setPosition === 'function') {
          child.setPosition(childOffsetX, bh / 2 - 12, 0);
          childOffsetX -= Math.max(30, text.length * 7 + 16);
        }
        if (ccObj.Label) {
          const lbl = child.addComponent(ccObj.Label);
          if (lbl) {
            lbl.string = text;
            lbl.fontSize = 11;
          }
        }
        if (ccObj.Button) child.addComponent(ccObj.Button);
        if (typeof child.on === 'function' && ccObj.Node?.EventType?.TOUCH_END) {
          child.on(ccObj.Node.EventType.TOUCH_END, (event?: any) => {
            if (event) {
              event.propagationStopped = true;
              event.stopPropagation?.();
            }
            handler();
          });
        }
        root.addChild?.(child);
      };

      addLabelBtn('AdBadge', `${labels.adLabel} · ⓘ`, () => {});
      if (labels.whyThisAdUrl) {
        addLabelBtn('WhyThisAd', labels.whyThisAd, () => { this.handleWhyThisAd(); });
      }
      if (labels.doNotSellLink) {
        addLabelBtn('DoNotSell', labels.doNotSell, () => { this.handleDoNotSell(); });
      }
      addLabelBtn('ReportMute', labels.reportOrMute, () => { void this.reportAd('misleading', 'report'); });
      if (labels.oneClickCloseRequired) {
        addLabelBtn('CloseAd', '×', () => { void this.close(); });
      }
      this.callbacks.parentNode?.addChild?.(root);
      this.rootNode = root;
      return;
    }

    // HTML5 / Cocos Web Preview DOM fallback (in-frame translucent corner pill, 0px height inflation)
    const doc = (globalThis as any).document;
    const container = this.callbacks.domContainer;
    if (doc && container && typeof doc.createElement === 'function') {
      const width = Math.max(120, Math.floor(this.callbacks.width || decision.width || 320));
      const height = Math.max(40, Math.floor(this.callbacks.height || decision.height || 50));
      const zc = resolveZoneControls(decision);
      const domTokens = resolveStyleTokens(decision.style, { zoneControls: zc });
      const wrap = doc.createElement('div');
      wrap.setAttribute?.('data-adsos-cocos-banner', '1');
      if (wrap.style) {
        wrap.style.position = 'relative';
        wrap.style.width = `${width}px`;
        wrap.style.maxWidth = '100%';
        wrap.style.height = `${height}px`;
        wrap.style.overflow = 'hidden';
        wrap.style.boxSizing = 'border-box';
        wrap.style.borderRadius = zc.borderRadiusPx !== null ? `${zc.borderRadiusPx}px` : '8px';
        wrap.style.background = domTokens.bgColor;
        wrap.style.fontFamily = domTokens.fontFamily;
      }
      if (decision.videoUrl) {
        const vid = doc.createElement('video');
        vid.src = decision.videoUrl;
        vid.muted = zc.videoStartMuted !== false;
        vid.autoplay = true;
        vid.playsInline = true;
        if (decision.imageUrl) vid.poster = decision.imageUrl;
        if (vid.style) {
          vid.style.display = 'block';
          vid.style.width = `${width}px`;
          vid.style.maxWidth = '100%';
          vid.style.height = `${height}px`;
          vid.style.objectFit = 'contain';
          vid.style.background = '#0f172a';
        }
        vid.addEventListener?.('loadeddata', () => { void this.confirmRendered(); });
        vid.addEventListener?.('error', () => { void this.failRender('asset_load_error'); });
        wrap.appendChild?.(vid);
      } else if (decision.imageUrl) {
        const img = doc.createElement('img');
        img.src = decision.imageUrl;
        if (img.style) {
          img.style.display = 'block';
          img.style.width = `${width}px`;
          img.style.maxWidth = '100%';
          img.style.height = `${height}px`;
          img.style.objectFit = 'contain';
        }
        img.addEventListener?.('load', () => { void this.confirmRendered(); });
        img.addEventListener?.('error', () => { void this.failRender('asset_load_error'); });
        img.addEventListener?.('click', () => { void this.handleClick(); });
        wrap.appendChild?.(img);
      } else if (decision.html) {
        const frame = doc.createElement('iframe');
        frame.setAttribute?.('sandbox', 'allow-popups');
        frame.srcdoc = decision.html;
        if (frame.style) {
          frame.style.width = `${width}px`;
          frame.style.height = `${height}px`;
          frame.style.border = '0';
          frame.style.display = 'block';
        }
        frame.addEventListener?.('load', () => { void this.confirmRendered(); });
        wrap.appendChild?.(frame);
      }

      // In-frame translucent corner pill (0px height inflation)
      const pill = doc.createElement('div');
      pill.setAttribute?.('data-adsos-corner-pill', '1');
      if (pill.style) {
        pill.style.position = 'absolute';
        pill.style.top = '4px';
        pill.style.right = '4px';
        pill.style.zIndex = '10';
        pill.style.display = 'inline-flex';
        pill.style.alignItems = 'center';
        pill.style.gap = '4px';
        pill.style.padding = '2px 7px';
        pill.style.borderRadius = '999px';
        pill.style.background = tokens.badgeBg;
        pill.style.color = tokens.badgeText;
        pill.style.fontSize = '10px';
        pill.style.fontWeight = '600';
      }

      // In-slot feedback overlay (hidden until corner pill clicked)
      const fbOverlay = doc.createElement('div');
      fbOverlay.setAttribute?.('data-adsos-banner-feedback', '1');
      if (fbOverlay.style) {
        fbOverlay.style.position = 'absolute';
        fbOverlay.style.inset = '0';
        fbOverlay.style.zIndex = '20';
        fbOverlay.style.display = 'none';
        fbOverlay.style.alignItems = 'center';
        fbOverlay.style.justifyContent = 'center';
        fbOverlay.style.gap = '6px';
        fbOverlay.style.padding = '4px 8px';
        fbOverlay.style.overflowX = 'auto';
        fbOverlay.style.whiteSpace = 'nowrap';
        fbOverlay.style.background = 'rgba(15, 23, 42, 0.92)';
      }

      const mkBtn = (txt: string, fn: () => void, bg = '#ffffff', color = '#0f172a') => {
        const b = doc.createElement('button');
        b.textContent = txt;
        if (b.style) {
          b.style.border = '0';
          b.style.borderRadius = '6px';
          b.style.background = bg;
          b.style.color = color;
          b.style.fontSize = '10px';
          b.style.fontWeight = '700';
          b.style.padding = '3px 7px';
          b.style.cursor = 'pointer';
        }
        b.addEventListener?.('click', (ev?: any) => {
          ev?.stopPropagation?.();
          fn();
        });
        return b;
      };

      const isCompactDom = height <= 90;
      const adBtn = mkBtn(isCompactDom ? 'ⓘ' : `${labels.adLabel} · ⓘ`, () => {
        if (fbOverlay.style) {
          fbOverlay.style.display = fbOverlay.style.display === 'none' ? 'flex' : 'none';
        }
      }, 'transparent', tokens.badgeText);
      adBtn.setAttribute?.('aria-label', labels.adLabel);
      if (isCompactDom && pill.style) {
        pill.style.top = '2px';
        pill.style.right = '2px';
        pill.style.padding = '0 3px';
        pill.style.minWidth = '20px';
        pill.style.height = '20px';
      }
      pill.appendChild?.(adBtn);
      const showCloseDom = labels.oneClickCloseRequired || zc.closeable === true;
      if (showCloseDom) {
        pill.appendChild?.(mkBtn('×', () => { void this.close(); }, 'transparent', '#ffffff'));
      }
      const domPromo = String(decision.promoCode || decision.promo_code || '').trim().slice(0, 40);
      if (domPromo && !isCompactDom) {
        const promoEl = doc.createElement('span');
        promoEl.setAttribute?.('data-adsos-promo-code', domPromo);
        promoEl.textContent = `Code: ${domPromo}`;
        if (promoEl.style) {
          promoEl.style.position = 'absolute';
          promoEl.style.left = '6px';
          promoEl.style.bottom = '6px';
          promoEl.style.zIndex = '10';
          promoEl.style.padding = '2px 8px';
          promoEl.style.borderRadius = '999px';
          promoEl.style.background = '#fef3c7';
          promoEl.style.color = '#0f172a';
          promoEl.style.border = '1px dashed #d97706';
          promoEl.style.fontSize = '10px';
          promoEl.style.fontWeight = '800';
        }
        wrap.appendChild?.(promoEl);
      }

      if (labels.whyThisAdUrl) fbOverlay.appendChild?.(mkBtn(labels.whyThisAd, () => { this.handleWhyThisAd(); }));
      if (labels.doNotSellLink) fbOverlay.appendChild?.(mkBtn(labels.doNotSell, () => { this.handleDoNotSell(); }));
      fbOverlay.appendChild?.(mkBtn(labels.reportOrMute, () => { void this.reportAd('misleading', 'report'); }));
      fbOverlay.appendChild?.(mkBtn(labels.closeAd, () => {
        if (fbOverlay.style) fbOverlay.style.display = 'none';
      }, tokens.ctaBg, tokens.ctaText));

      wrap.appendChild?.(pill);
      wrap.appendChild?.(fbOverlay);
      container.appendChild?.(wrap);
      this.domRoot = wrap;
    }
  }

  private teardownNodes(): void {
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
