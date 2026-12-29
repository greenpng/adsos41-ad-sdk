// AdsOS 4.1 Cocos Creator Commercial Rewarded Video Ad — MIT License
import type { AdsosClient, Decision } from './AdsosClient.ts';
import {
  buildCircularProgressRingSvg,
  COMPLIANCE_I18N_LABELS,
  escapeHtml,
  isCreativeHidden,
  recordCreativeClickHide,
  resolveDualTrackClick,
  resolveRewardDisplay,
  resolveSafeLanding,
  resolveStyleTokens,
  resolveZoneControls,
} from './AdsosClient.ts';

export type RewardedState = 'idle' | 'watching' | 'verifying' | 'granted' | 'rejected';

export interface RewardedAdCallbacks {
  parentNode?: any;
  domContainer?: any;
  locale?: string;
  durationSec?: number;
  onRewardEarned?: (decision: Decision) => void | Promise<void>;
  onRewardRejected?: (decision: Decision, reason: string) => void;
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
  private rewardState: RewardedState = 'idle';
  private foreground = true;
  private mediaFailed = false;
  private posterOnly = false;
  private closed = false;
  private muted = true;
  private showFeedback = false;
  private verifyInFlight: Promise<number> | null = null;
  private elapsedMs = 0;
  private durationMs = 15000;
  private overlayNode: any = null;
  private domOverlay: any = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private visibilityListener: (() => void) | null = null;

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
    this.verifyInFlight = null;
    this.rewardState = 'idle';
    this.foreground = true;
    this.mediaFailed = false;
    this.posterOnly = false;
    this.closed = false;
    this.elapsedMs = 0;
    this.stopTimer();
    this.teardownOverlay();

    const res = await this.client.requestAd({
      siteId,
      zoneId,
      presentation: 'rewarded',
      geo: { country },
      consent: { region: 'NONE' },
    });
    if (res.passback || !res.filled || !res.decision || isCreativeHidden(res.decision)) {
      this.decision = null;
      return null;
    }
    this.decision = res.decision;
    if (this.decision) {
      const zc = resolveZoneControls(this.decision);
      this.muted = zc.videoStartMuted !== false;
      this.showFeedback = false;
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

  getRewardState(): RewardedState {
    return this.rewardState;
  }

  setForeground(active: boolean): void {
    this.foreground = Boolean(active);
  }

  onMediaError(posterOnly = false): void {
    this.mediaFailed = true;
    this.posterOnly = Boolean(posterOnly);
    this.rewardState = 'rejected';
    this.stopTimer();
    if (this.decision && !this.rewardGranted) {
      this.callbacks.onRewardRejected?.(this.decision, posterOnly ? 'poster_only' : 'media_error');
    }
    this.refreshDomOverlay();
  }

  getRemainingSec(): number {
    return Math.max(0, Math.ceil((this.durationMs - this.elapsedMs) / 1000));
  }

  async show(): Promise<boolean> {
    if (!this.decision || this.closed) return false;
    this.started = true;
    this.rewardState = 'watching';
    const doc = (globalThis as any).document;
    if (doc && typeof doc.addEventListener === 'function' && !this.visibilityListener) {
      this.visibilityListener = () => {
        this.setForeground(doc.visibilityState !== 'hidden');
      };
      doc.addEventListener('visibilitychange', this.visibilityListener);
    }
    await this.client.trackImpression(this.decision, true);
    this.mountRewardedOverlay(this.decision);
    return true;
  }

  async tickCountdown(deltaMs: number): Promise<boolean> {
    if (!this.decision || !this.started || this.closed || this.completed || !this.foreground || this.mediaFailed || this.posterOnly) {
      return this.completed;
    }
    this.elapsedMs = Math.min(this.durationMs, this.elapsedMs + Math.max(0, deltaMs));
    if (this.elapsedMs >= this.durationMs) {
      this.completed = true;
      this.stopTimer();
      await this.complete();
    }
    this.refreshDomOverlay();
    return this.completed;
  }

  async onVideoEnded(): Promise<number> {
    if (!this.decision || !this.started || this.closed || this.mediaFailed || this.posterOnly) return 0;
    this.elapsedMs = this.durationMs;
    this.completed = true;
    this.stopTimer();
    const status = await this.complete();
    this.refreshDomOverlay();
    return status;
  }

  async complete(): Promise<number> {
    if (!this.decision || !this.completed || this.closed || this.mediaFailed || this.posterOnly) {
      return 0;
    }
    if (this.rewardGranted) {
      return 200;
    }
    if (this.verifyInFlight) {
      return this.verifyInFlight;
    }
    const activeDec = this.decision;
    const activeReqId = activeDec.requestId;
    this.rewardState = 'verifying';
    this.refreshDomOverlay();
    const runVerify = (async (): Promise<number> => {
      const eventType = activeDec.videoUrl ? 'vast_complete' : 'reward_complete';
      let serverRes: { status: number; ok: boolean; rewardClaimed: boolean; rewardStatus: string };
      try {
        serverRes = await this.client.trackVastCompleteWithResult(activeDec, 10000, eventType);
      } catch (_) {
        if (!this.closed && this.decision?.requestId === activeReqId) {
          this.rewardState = 'rejected';
          this.callbacks.onRewardRejected?.(activeDec, 'network_error');
          this.refreshDomOverlay();
        }
        return 0;
      }
      if (this.closed || this.mediaFailed || this.posterOnly || this.decision?.requestId !== activeReqId) {
        return 0;
      }
      if (!serverRes.rewardClaimed) {
        this.rewardState = 'rejected';
        this.callbacks.onRewardRejected?.(activeDec, serverRes.rewardStatus || `http_${serverRes.status}`);
        this.refreshDomOverlay();
        return serverRes.status;
      }
      if (this.callbacks.onVerifyReward) {
        const verified = await this.callbacks.onVerifyReward(activeDec);
        if (this.closed || this.mediaFailed || this.posterOnly || this.decision?.requestId !== activeReqId) {
          return 0;
        }
        if (!verified) {
          this.rewardState = 'rejected';
          this.callbacks.onRewardRejected?.(activeDec, 'verifier_rejected');
          this.refreshDomOverlay();
          return serverRes.status;
        }
      }
      if (this.closed || this.mediaFailed || this.posterOnly || this.rewardGranted || this.decision?.requestId !== activeReqId) {
        return 0;
      }
      this.rewardGranted = true;
      this.rewardState = 'granted';
      await this.callbacks.onRewardEarned?.(activeDec);
      this.refreshDomOverlay();
      return serverRes.status;
    })();
    this.verifyInFlight = runVerify.finally(() => {
      if (this.verifyInFlight === runVerify) {
        this.verifyInFlight = null;
      }
    });
    return this.verifyInFlight;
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
      await this.close();
    }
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

  renderHtml(): string {
    if (!this.decision) return '';
    const d = this.decision;
    const loc = this.callbacks.locale || 'en';
    const isZh = loc.startsWith('zh');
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
    const body = escapeHtml(d.body || (isZh ? '奖励已到账，立即体验精选内容' : 'Your reward has been credited to your account'));
    const cta = escapeHtml(d.cta || (isZh ? '立即安装领取' : 'Install & Claim'));
    const promoCode = String(d.promoCode || d.promo_code || '').trim().slice(0, 40);
    const promoHtml = promoCode
      ? `<div data-adsos-promo-code="${escapeHtml(promoCode)}" style="display:inline-flex;padding:4px 10px;border-radius:999px;background:#fef3c7;color:#0f172a;border:1px dashed #d97706;font-size:11px;font-weight:800">Code: ${escapeHtml(promoCode)}</div>`
      : '';
    const remSec = this.getRemainingSec();
    const totalSec = Math.max(1, Math.round(this.durationMs / 1000));
    const unlocked = this.rewardGranted || this.rewardState === 'granted';
    const isRejected = this.rewardState === 'rejected';
    const canClose = unlocked || isRejected || Boolean(d.compliance?.one_click_close_required);
    const rp = resolveRewardDisplay(d, loc);
    const capsuleText = this.rewardState === 'verifying'
      ? (isZh ? '奖励验证中…' : 'Verifying reward…')
      : (isRejected
          ? (isZh ? '奖励未发放' : 'Reward unavailable')
          : (unlocked ? rp.formatUnlocked() : rp.formatWatching(remSec)));
    const capsuleBg = isRejected ? '#dc2626' : (unlocked ? tokens.rewardBg : 'rgba(30,41,59,0.92)');
    const capsuleFg = isRejected ? '#ffffff' : (unlocked ? tokens.rewardText : '#ffffff');
    const videoMutedAttr = this.muted ? ' muted' : '';
    const progressPct = Math.max(0, Math.min(100, Math.round((this.elapsedMs / Math.max(1, this.durationMs)) * 100)));
    const ringSvg = buildCircularProgressRingSvg(canClose ? 0 : remSec, totalSec, { ringColor: unlocked ? '#10b981' : '#fbbf24', size: 44 });

    const endCardIconHtml = d.iconUrl || d.imageUrl
      ? `<img src="${escapeHtml(d.iconUrl || d.imageUrl)}" alt="${title}" style="width:76px;height:76px;border-radius:18px;object-fit:cover;box-shadow:0 10px 24px rgba(2,6,23,0.4)" />`
      : `<div style="width:76px;height:76px;border-radius:18px;background:${escapeHtml(tokens.ctaBg)};color:${escapeHtml(tokens.ctaText)};display:flex;align-items:center;justify-content:center;font-size:26px;font-weight:800">${initials}</div>`;

    const stageHtml = unlocked
      ? (
        '<div data-adsos-rewarded-endcard="1" style="padding:28px 22px 24px;display:flex;flex-direction:column;align-items:center;text-align:center;gap:12px">' +
          endCardIconHtml +
          `<div data-adsos-reward-badge="1" style="display:inline-flex;align-items:center;padding:5px 14px;border-radius:999px;background:${escapeHtml(tokens.rewardBg)};color:${escapeHtml(tokens.rewardText)};font-size:12px;font-weight:800">${escapeHtml(capsuleText)}</div>` +
          `<h3 style="margin:0;font-size:20px;font-weight:800;color:${escapeHtml(tokens.textColor)}">${title}</h3>` +
          `<p style="margin:0;font-size:13px;line-height:1.45;color:${escapeHtml(tokens.mutedColor)}">${body}</p>` +
          promoHtml +
          `<button type="button" data-adsos-rewarded-cta="1" style="width:100%;border:0;border-radius:999px;padding:13px 20px;background:${escapeHtml(tokens.ctaBg)};color:${escapeHtml(tokens.ctaText)};font-size:15px;font-weight:800;cursor:pointer;margin-top:6px">${cta}</button>` +
        '</div>'
      )
      : (
        '<div data-adsos-rewarded-stage="1">' +
          '<div style="position:relative;background:#020617">' +
            (d.videoUrl
              ? `<video src="${escapeHtml(d.videoUrl)}" autoplay playsinline${videoMutedAttr} style="display:block;width:100%;height:260px;object-fit:contain;background:#020617"></video>`
              : (d.imageUrl
                  ? `<img src="${escapeHtml(d.imageUrl)}" alt="${title}" style="display:block;width:100%;height:260px;object-fit:contain;background:#020617;border:0" />`
                  : `<div style="width:100%;height:260px;background:linear-gradient(135deg,#0f172a 0%,#1e3a8a 100%);display:flex;align-items:center;justify-content:center;padding:24px;box-sizing:border-box;color:#f8fafc;font-size:19px;font-weight:800;text-align:center">${title}</div>`)) +
            `<button type="button" data-adsos-rewarded-mute="1" aria-label="Toggle mute" style="position:absolute;bottom:10px;right:10px;width:44px;height:44px;border:1px solid rgba(255,255,255,0.22);border-radius:999px;background:rgba(15,23,42,0.82);color:#ffffff;font-size:15px;cursor:pointer;display:flex;align-items:center;justify-content:center">${this.muted ? '🔇' : '🔊'}</button>` +
            `<div style="position:absolute;left:0;right:0;bottom:0;height:4px;background:rgba(255,255,255,0.18)"><div data-adsos-reward-progress="1" style="width:${progressPct}%;height:100%;background:#10b981"></div></div>` +
          '</div>' +
          '<div style="padding:16px 18px;display:flex;align-items:center;justify-content:space-between;gap:12px">' +
            `<div style="min-width:0;flex:1"><div style="font-size:16px;font-weight:800;color:${escapeHtml(tokens.textColor)}">${title}</div><div style="font-size:12px;color:${escapeHtml(tokens.mutedColor)};margin-top:2px">${sponsor}</div></div>` +
            `<button type="button" data-adsos-rewarded-cta="1" style="border:0;border-radius:999px;padding:10px 18px;background:${escapeHtml(tokens.ctaBg)};color:${escapeHtml(tokens.ctaText)};font-size:13px;font-weight:800;cursor:pointer;white-space:nowrap">${cta}</button>` +
          '</div>' +
        '</div>'
      );

    const feedbackSheetHtml =
      `<div data-adsos-rewarded-feedback="1" style="position:absolute;inset:0;z-index:30;background:rgba(15,23,42,0.94);display:${this.showFeedback ? 'flex' : 'none'};flex-direction:column;align-items:center;justify-content:center;gap:10px;padding:20px;box-sizing:border-box">` +
        `<div style="color:#f8fafc;font-size:14px;font-weight:800">${adLabel} · AdChoices</div>` +
        `<button type="button" data-adsos-fb-mute="1" style="width:100%;max-width:220px;min-height:44px;border:0;border-radius:999px;padding:10px 16px;background:rgba(255,255,255,0.14);color:#f8fafc;font-size:13px;font-weight:700;cursor:pointer">${escapeHtml(labels.closeAd)}</button>` +
        `<button type="button" data-adsos-fb-report="1" style="width:100%;max-width:220px;min-height:44px;border:0;border-radius:999px;padding:10px 16px;background:rgba(255,255,255,0.14);color:#f8fafc;font-size:13px;font-weight:700;cursor:pointer">${escapeHtml(labels.reportOrMute)}</button>` +
        '<button type="button" data-adsos-fb-cancel="1" style="border:0;min-height:44px;background:transparent;color:#cbd5e1;font-size:12px;font-weight:600;padding:6px 16px;cursor:pointer">Cancel</button>' +
      '</div>';

    return (
      `<div data-adsos-cocos-rewarded="1" style="position:fixed;inset:0;z-index:9999;background:rgba(2,6,23,0.88);backdrop-filter:blur(10px);display:flex;align-items:center;justify-content:center;padding:max(16px,env(safe-area-inset-top)) 16px max(16px,env(safe-area-inset-bottom));box-sizing:border-box;font-family:${escapeHtml(tokens.fontFamily)}">` +
        `<div data-adsos-rewarded-card="1" style="position:relative;width:100%;max-width:440px;max-height:92vh;overflow-y:auto;border-radius:${escapeHtml(tokens.borderRadius)};background:${escapeHtml(tokens.surfaceColor)};color:${escapeHtml(tokens.textColor)};border:1px solid ${escapeHtml(tokens.borderColor)};box-shadow:0 24px 56px rgba(2,6,23,0.58)">` +
          '<div style="display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 14px;background:#0f172a;border-bottom:1px solid rgba(148,163,184,0.2)">' +
            `<div data-adsos-reward-capsule="1" style="display:inline-flex;align-items:center;padding:6px 13px;border-radius:999px;background:${escapeHtml(capsuleBg)};color:${escapeHtml(capsuleFg)};font-size:12px;font-weight:800;max-width:62%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escapeHtml(capsuleText)}</div>` +
            '<div style="display:flex;align-items:center;gap:8px;flex:0 0 auto">' +
              `<button type="button" data-adsos-rewarded-adchoices="1" style="border:0;border-radius:999px;padding:4px 9px;background:${escapeHtml(tokens.badgeBg)};color:${escapeHtml(tokens.badgeText)};font-size:10px;font-weight:600;cursor:pointer">${adLabel} · ⓘ</button>` +
              `<button type="button" data-adsos-rewarded-close="1" ${canClose ? '' : 'disabled '}aria-label="${canClose ? 'Close rewarded ad' : `${remSec}s remaining`}" style="width:44px;height:44px;min-width:44px;min-height:44px;padding:0;border:0;border-radius:999px;background:transparent;cursor:${canClose ? 'pointer' : 'default'};display:flex;align-items:center;justify-content:center">${ringSvg}</button>` +
            '</div>' +
          '</div>' +
          stageHtml +
          feedbackSheetHtml +
        '</div>' +
      '</div>'
    );
  }

  private mountRewardedOverlay(decision: Decision): void {
    const loc = this.callbacks.locale || 'en';
    const labels = COMPLIANCE_I18N_LABELS[loc] || COMPLIANCE_I18N_LABELS.en;
    const ccObj = (globalThis as any).cc;
    if (ccObj && typeof ccObj.Node === 'function') {
      const node = new ccObj.Node('AdsosRewardedOverlay');
      if (decision.videoUrl && ccObj.VideoPlayer) {
        const vp = node.addComponent(ccObj.VideoPlayer);
        if (vp) {
          vp.remoteURL = decision.videoUrl;
          const zc = resolveZoneControls(decision);
          vp.mute = zc.videoStartMuted !== false;
        }
        if (typeof node.on === 'function') {
          node.on('completed', () => { void this.onVideoEnded(); });
        }
      } else {
        this.timer = setInterval(() => { void this.tickCountdown(1000); }, 1000);
      }
      if (ccObj.Label) {
        const badge = new ccObj.Node('AdBadge');
        const lbl = badge.addComponent(ccObj.Label);
        if (lbl) lbl.string = `${decision.compliance?.ad_label_text || labels.adLabel} · ⓘ`;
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
      wrap.innerHTML = this.renderHtml();
      wrap.addEventListener?.('click', (ev?: any) => {
        const tgt = ev?.target?.closest?.('[data-adsos-rewarded-close],[data-adsos-rewarded-cta],[data-adsos-rewarded-adchoices],[data-adsos-rewarded-mute],[data-adsos-fb-mute],[data-adsos-fb-report],[data-adsos-fb-cancel]');
        if (!tgt) return;
        if (tgt.hasAttribute?.('data-adsos-rewarded-close')) {
          if (this.completed || this.rewardGranted || this.rewardState === 'rejected' || this.decision?.compliance?.one_click_close_required) {
            void this.close();
          }
        } else if (tgt.hasAttribute?.('data-adsos-rewarded-cta')) {
          void this.handleClick();
        } else if (tgt.hasAttribute?.('data-adsos-rewarded-mute')) {
          // P0-05: Mutate audio/button state in-place — NEVER wipe domOverlay.innerHTML while <video> plays!
          this.muted = !this.muted;
          const v = wrap.querySelector?.('video');
          if (v) v.muted = this.muted;
          tgt.textContent = this.muted ? '🔇' : '🔊';
        } else if (tgt.hasAttribute?.('data-adsos-rewarded-adchoices')) {
          this.showFeedback = !this.showFeedback;
          const fb = wrap.querySelector?.('[data-adsos-rewarded-feedback]');
          if (fb && fb.style) fb.style.display = this.showFeedback ? 'flex' : 'none';
          else this.refreshDomOverlay();
        } else if (tgt.hasAttribute?.('data-adsos-fb-mute')) {
          void this.reportAd('repetitive', 'mute');
        } else if (tgt.hasAttribute?.('data-adsos-fb-report')) {
          void this.reportAd('misleading', 'report');
        } else if (tgt.hasAttribute?.('data-adsos-fb-cancel')) {
          this.showFeedback = false;
          const fb = wrap.querySelector?.('[data-adsos-rewarded-feedback]');
          if (fb && fb.style) fb.style.display = 'none';
          else this.refreshDomOverlay();
        }
      });
      if (decision.videoUrl) {
        const vid = wrap.querySelector?.('video');
        vid?.addEventListener?.('ended', () => { void this.onVideoEnded(); });
        vid?.addEventListener?.('error', () => { this.onMediaError(false); });
        vid?.addEventListener?.('timeupdate', () => {
          if (this.closed || this.completed || this.mediaFailed || this.posterOnly) return;
          const curMs = Math.max(0, Math.round(Number(vid.currentTime || 0) * 1000));
          this.elapsedMs = Math.min(this.durationMs, curMs);
          this.syncLiveProgressDom();
        });
      } else {
        this.timer = setInterval(() => { void this.tickCountdown(1000); }, 1000);
      }
      container.appendChild?.(wrap);
      this.domOverlay = wrap;
    }
  }

  private syncLiveProgressDom(): void {
    if (!this.domOverlay || !this.decision) return;
    const prog = this.domOverlay.querySelector?.('[data-adsos-reward-progress]');
    if (prog && prog.style) {
      prog.style.width = `${Math.max(0, Math.min(100, Math.round((this.elapsedMs / Math.max(1, this.durationMs)) * 100)))}%`;
    }
    const cap = this.domOverlay.querySelector?.('[data-adsos-reward-capsule]');
    if (cap && this.rewardState === 'watching') {
      const rp = resolveRewardDisplay(this.decision, this.callbacks.locale || 'en');
      cap.textContent = rp.formatWatching(this.getRemainingSec());
    }
  }

  private refreshDomOverlay(): void {
    if (this.domOverlay && 'innerHTML' in this.domOverlay) {
      const hasLiveVideo = Boolean(this.decision?.videoUrl && this.rewardState === 'watching' && this.domOverlay.querySelector?.('video'));
      if (hasLiveVideo) {
        this.syncLiveProgressDom();
        return;
      }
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
    const doc = (globalThis as any).document;
    if (this.visibilityListener && doc && typeof doc.removeEventListener === 'function') {
      doc.removeEventListener('visibilitychange', this.visibilityListener);
      this.visibilityListener = null;
    }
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
