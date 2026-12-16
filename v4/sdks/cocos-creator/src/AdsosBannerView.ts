// AdsOS 4.0 Cocos Creator Banner View — MIT License
import type { AdsosClient, AdRequestInput, Decision } from './AdsosClient.ts';
import {
  COMPLIANCE_I18N_LABELS,
  computeRectVisibilityBps,
  resolveDualTrackClick,
  resolveSafeLanding,
  sanitizePassbackHtml,
} from './AdsosClient.ts';

export interface CocosBannerCallbacks {
  parentNode?: any;
  domContainer?: any;
  locale?: string;
  requireViewportPixelForImpression?: boolean;
  onRendered?: (decision: Decision) => void;
  onPassback?: (passbackHtml: string) => void;
  onClick?: (decision: Decision, landingUrl: string | null) => void;
  onWhyThisAd?: (url: string) => void;
  onDoNotSell?: (decision: Decision) => void;
  onReportFeedback?: (decision: Decision, reasonCode: string, action: string) => void;
  onClose?: () => void;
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

    this.decision = res.filled && res.decision ? res.decision : null;
    if (!this.decision) return null;

    this.mountCreativeTree(this.decision);
    return this.decision;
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
    const ccObj = (globalThis as any).cc;
    if (ccObj && typeof ccObj.Node === 'function') {
      const root = new ccObj.Node('AdsosBannerRoot');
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

      const addLabelBtn = (name: string, text: string, handler: () => void) => {
        const child = new ccObj.Node(name);
        if (ccObj.Label) {
          const lbl = child.addComponent(ccObj.Label);
          if (lbl) lbl.string = text;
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

      addLabelBtn('AdBadge', labels.adLabel, () => {});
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

    // HTML5 / Cocos Web Preview DOM fallback
    const doc = (globalThis as any).document;
    const container = this.callbacks.domContainer;
    if (doc && container && typeof doc.createElement === 'function') {
      const wrap = doc.createElement('div');
      wrap.setAttribute?.('data-adsos-cocos-banner', '1');
      if (decision.imageUrl) {
        const img = doc.createElement('img');
        img.src = decision.imageUrl;
        img.addEventListener?.('load', () => { void this.confirmRendered(); });
        img.addEventListener?.('error', () => { void this.failRender('asset_load_error'); });
        img.addEventListener?.('click', () => { void this.handleClick(); });
        wrap.appendChild?.(img);
      } else if (decision.html) {
        const frame = doc.createElement('iframe');
        frame.setAttribute?.('sandbox', 'allow-popups');
        frame.srcdoc = decision.html;
        frame.addEventListener?.('load', () => { void this.confirmRendered(); });
        wrap.appendChild?.(frame);
      }
      const bar = doc.createElement('div');
      const mkBtn = (txt: string, fn: () => void) => {
        const b = doc.createElement('button');
        b.textContent = txt;
        b.addEventListener?.('click', (ev?: any) => {
          ev?.stopPropagation?.();
          fn();
        });
        bar.appendChild?.(b);
      };
      mkBtn(labels.adLabel, () => {});
      if (labels.whyThisAdUrl) mkBtn(labels.whyThisAd, () => { this.handleWhyThisAd(); });
      if (labels.doNotSellLink) mkBtn(labels.doNotSell, () => { this.handleDoNotSell(); });
      mkBtn(labels.reportOrMute, () => { void this.reportAd('misleading', 'report'); });
      if (labels.oneClickCloseRequired) mkBtn('×', () => { void this.close(); });
      wrap.appendChild?.(bar);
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
