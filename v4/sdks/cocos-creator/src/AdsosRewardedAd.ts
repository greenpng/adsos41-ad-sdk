// AdsOS 4.0 Cocos Creator Rewarded Video Ad — MIT License
import type { AdsosClient, Decision } from './AdsosClient.ts';
import { COMPLIANCE_I18N_LABELS, resolveSafeLanding } from './AdsosClient.ts';

export interface RewardedAdCallbacks {
  parentNode?: any;
  domContainer?: any;
  locale?: string;
  durationSec?: number;
  onRewardEarned?: (decision: Decision) => void | Promise<void>;
  onVerifyReward?: (decision: Decision) => Promise<boolean>;
  onClosed?: (completed: boolean) => void;
  onReportFeedback?: (decision: Decision, reasonCode: string, action: string) => void;
}

export class AdsosRewardedAd {
  private readonly client: AdsosClient;
  private readonly callbacks: RewardedAdCallbacks;
  private decision: Decision | null = null;
  private started = false;
  private completed = false;
  private rewardGranted = false;
  private closed = false;
  private elapsedMs = 0;
  private durationMs = 15000;
  private overlayNode: any = null;
  private domOverlay: any = null;
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(client: AdsosClient, callbacks: RewardedAdCallbacks = {}) {
    this.client = client;
    this.callbacks = callbacks;
  }

  vastTagUrl(siteId: string, zoneId: string, country?: string): string {
    return this.client.buildVastUrl(siteId, zoneId, 'rewarded', country ? { country } : undefined);
  }

  async load(siteId: string, zoneId: string, country = 'US'): Promise<Decision | null> {
    this.started = false;
    this.completed = false;
    this.rewardGranted = false;
    this.closed = false;
    this.elapsedMs = 0;
    this.stopTimer();

    const res = await this.client.requestAd({
      siteId,
      zoneId,
      presentation: 'rewarded',
      geo: { country },
      consent: { region: 'NONE' },
    });
    if (res.passback) {
      this.decision = null;
      return null;
    }
    this.decision = res.filled && res.decision ? res.decision : null;
    if (this.decision) {
      const sec = this.decision.durationSec || this.callbacks.durationSec || 15;
      this.durationMs = Math.max(1000, sec * 1000);
    }
    return this.decision;
  }

  isCompleted(): boolean {
    return this.completed;
  }

  isRewardGranted(): boolean {
    return this.rewardGranted;
  }

  async show(): Promise<boolean> {
    if (!this.decision || this.closed) return false;
    this.started = true;
    await this.client.trackImpression(this.decision, true);
    this.mountRewardedOverlay(this.decision);
    return true;
  }

  async tickCountdown(deltaMs: number): Promise<boolean> {
    if (!this.decision || !this.started || this.closed || this.completed) return this.completed;
    this.elapsedMs = Math.min(this.durationMs, this.elapsedMs + Math.max(0, deltaMs));
    if (this.elapsedMs >= this.durationMs) {
      this.completed = true;
      this.stopTimer();
      await this.complete();
    }
    return this.completed;
  }

  async onVideoEnded(): Promise<number> {
    if (!this.decision || !this.started || this.closed) return 0;
    this.elapsedMs = this.durationMs;
    this.completed = true;
    this.stopTimer();
    return this.complete();
  }

  async complete(): Promise<number> {
    if (!this.decision || !this.completed || this.closed) {
      return 0;
    }
    const status = await this.client.trackVastComplete(this.decision, 10000);
    if (!this.rewardGranted) {
      if (this.callbacks.onVerifyReward) {
        const verified = await this.callbacks.onVerifyReward(this.decision);
        if (!verified) return status;
      }
      this.rewardGranted = true;
      await this.callbacks.onRewardEarned?.(this.decision);
    }
    return status;
  }

  async handleClick(): Promise<string | null> {
    if (!this.decision || this.closed) return null;
    await this.client.trackClick(this.decision, {
      timeToClickMs: this.elapsedMs,
      visibleRatioBps: 10000,
      pageVisible: true,
    });
    const safeUrl = resolveSafeLanding(this.decision);
    if (safeUrl) {
      const ccObj = (globalThis as any).cc;
      if (ccObj?.sys?.openURL) ccObj.sys.openURL(safeUrl);
    }
    return safeUrl;
  }

  async reportAd(
    reasonCode: 'offensive' | 'misleading' | 'irrelevant' | 'repetitive' | 'malware' | 'illegal' | 'other' = 'misleading',
    action: 'report' | 'mute' = 'report',
  ): Promise<number> {
    if (!this.decision) return 0;
    const target = this.decision;
    await this.close();
    const res = await this.client.reportAd(target, { reasonCode, action });
    this.callbacks.onReportFeedback?.(target, reasonCode, action);
    return res.status;
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.stopTimer();
    this.teardownOverlay();
    if (this.decision && !this.started) {
      await this.client.releaseOnNoRender(this.decision, 'user_closed');
    }
    this.callbacks.onClosed?.(this.completed);
  }

  private mountRewardedOverlay(decision: Decision): void {
    const loc = this.callbacks.locale || 'en';
    const labels = COMPLIANCE_I18N_LABELS[loc] || COMPLIANCE_I18N_LABELS.en;
    const ccObj = (globalThis as any).cc;
    if (ccObj && typeof ccObj.Node === 'function') {
      const node = new ccObj.Node('AdsosRewardedOverlay');
      if (decision.videoUrl && ccObj.VideoPlayer) {
        const vp = node.addComponent(ccObj.VideoPlayer);
        if (vp) vp.remoteURL = decision.videoUrl;
        if (typeof node.on === 'function') {
          node.on('completed', () => { void this.onVideoEnded(); });
        }
      } else {
        this.timer = setInterval(() => { void this.tickCountdown(1000); }, 1000);
      }
      if (ccObj.Label) {
        const badge = new ccObj.Node('AdBadge');
        const lbl = badge.addComponent(ccObj.Label);
        if (lbl) lbl.string = decision.compliance?.ad_label_text || labels.adLabel;
        node.addChild?.(badge);
      }
      this.callbacks.parentNode?.addChild?.(node);
      this.overlayNode = node;
      return;
    }

    const doc = (globalThis as any).document;
    const container = this.callbacks.domContainer;
    if (doc && container && typeof doc.createElement === 'function') {
      const wrap = doc.createElement('div');
      wrap.setAttribute?.('data-adsos-cocos-rewarded', '1');
      if (decision.videoUrl) {
        const video = doc.createElement('video');
        video.src = decision.videoUrl;
        video.addEventListener?.('ended', () => { void this.onVideoEnded(); });
        wrap.appendChild?.(video);
      } else {
        this.timer = setInterval(() => { void this.tickCountdown(1000); }, 1000);
      }
      const closeBtn = doc.createElement('button');
      closeBtn.textContent = '×';
      closeBtn.addEventListener?.('click', () => { void this.close(); });
      wrap.appendChild?.(closeBtn);
      container.appendChild?.(wrap);
      this.domOverlay = wrap;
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
