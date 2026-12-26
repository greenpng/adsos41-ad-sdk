// AdsOS 4.0 Wave 8 Cocos Adapter delegating single-source to ../../cocos-creator/src/* — MIT License
import {
  AdsosClient,
  buildCircularProgressRingSvg,
  clearHiddenCreatives,
  COMPLIANCE_I18N_LABELS,
  computeRectVisibilityBps,
  isCreativeHidden,
  parseTrackerProof,
  recordCreativeClickHide,
  resolveEventsBatchUrl,
  resolveRewardDisplay,
  resolveSafeLanding,
  resolveStyleTokens,
  resolveZoneControls,
  sanitizePassbackHtml,
  sanitizeStyleTokenValue,
} from '../../cocos-creator/src/AdsosClient.ts';
import type { SdkConfigResponse } from '../../cocos-creator/src/AdsosClient.ts';
import { AdsosBannerView, renderCocosBannerHtml } from '../../cocos-creator/src/AdsosBannerView.ts';
import { AdsosInterstitialAd } from '../../cocos-creator/src/AdsosInterstitialAd.ts';
import { AdsosRewardedAd } from '../../cocos-creator/src/AdsosRewardedAd.ts';

export {
  AdsosClient,
  AdsosBannerView,
  AdsosInterstitialAd,
  AdsosRewardedAd,
  buildCircularProgressRingSvg,
  clearHiddenCreatives,
  isCreativeHidden,
  recordCreativeClickHide,
  renderCocosBannerHtml,
  resolveRewardDisplay,
  resolveZoneControls,
  COMPLIANCE_I18N_LABELS,
  computeRectVisibilityBps,
  parseTrackerProof,
  resolveEventsBatchUrl,
  resolveSafeLanding,
  resolveStyleTokens,
  sanitizePassbackHtml,
  sanitizeStyleTokenValue,
};

export interface CocosAdRequest {
  brandId?: string;
  siteId: string;
  zoneId: string;
  publisherId?: string;
  userKey?: string;
  consent?: Record<string, unknown>;
}

const AD_REQUEST_PATH = '/v1/ad/request';

export class AdsosCocosAdapter {
  private readonly endpoint: string;
  private readonly brandId: string;
  private readonly client: AdsosClient;

  constructor(
    endpoint: string,
    brandId = '',
    opts?: { eventsOrigin?: string; sdkConfig?: SdkConfigResponse | null; fetchImpl?: typeof fetch },
  ) {
    this.endpoint = String(endpoint || '').replace(/\/+$/, '');
    this.brandId = String(brandId || '').trim();
    this.client = new AdsosClient({
      endpoint: this.endpoint,
      brandId: this.brandId,
      eventsOrigin: opts?.eventsOrigin,
      sdkConfig: opts?.sdkConfig,
      fetchImpl: opts?.fetchImpl,
    });
  }

  getEventsBatchUrl(): string {
    return this.client.getEventsBatchUrl();
  }

  async fetchConfig() {
    return this.client.fetchConfig();
  }

  async requestRewardedAd(req: CocosAdRequest): Promise<{ status: number; body: any }> {
    const res = await this.client.requestAd({
      brandId: req.brandId,
      siteId: req.siteId,
      zoneId: req.zoneId,
      publisherId: req.publisherId || '',
      userKey: req.userKey || '',
      presentation: 'rewarded',
      device: { type: 'mobile', os: 'cocos' },
      consent: (req.consent as any) || { region: 'NONE', withdrawn: false, denied: false },
    });
    if (res.passback) {
      return {
        status: 200,
        body: { ok: true, fill: false, passback: true, passback_html: res.passbackHtml, decision: res.decision },
      };
    }
    if (!res.filled) return { status: 204, body: null };
    return { status: 200, body: { ok: true, decision: res.decision, endpoint: AD_REQUEST_PATH } };
  }

  async requestInterstitialAd(req: CocosAdRequest): Promise<{ status: number; body: any }> {
    const res = await this.client.requestAd({
      brandId: req.brandId,
      siteId: req.siteId,
      zoneId: req.zoneId,
      publisherId: req.publisherId || '',
      userKey: req.userKey || '',
      presentation: 'interstitial',
      device: { type: 'mobile', os: 'cocos' },
      consent: (req.consent as any) || { region: 'NONE', withdrawn: false, denied: false },
    });
    if (res.passback) {
      return {
        status: 200,
        body: { ok: true, fill: false, passback: true, passback_html: res.passbackHtml, decision: res.decision },
      };
    }
    if (!res.filled) return { status: 204, body: null };
    return { status: 200, body: { ok: true, decision: res.decision, endpoint: AD_REQUEST_PATH } };
  }

  async sendGameHeartbeat(requestId: string, exp: string, sig: string): Promise<{ status: number; body: any }> {
    const status = await this.client.trackViewability(
      {
        requestId,
        trackers: {
          impression: '',
          viewability: `${this.endpoint}/v1/view?rid=${encodeURIComponent(requestId)}&exp=${encodeURIComponent(exp)}&sig=${encodeURIComponent(sig)}`,
          click: '',
        },
      },
      10000,
      1000,
      true,
    );
    return { status, body: { ok: status >= 200 && status < 300 } };
  }

  async reportAd(opts: {
    brandId?: string;
    requestId?: string;
    campaignId?: string;
    creativeId?: string;
    siteId?: string;
    zoneId?: string;
    publisherId?: string;
    reasonCode?: 'offensive' | 'misleading' | 'irrelevant' | 'repetitive' | 'malware' | 'illegal' | 'other';
    action?: 'report' | 'mute';
    comment?: string;
    userKey?: string;
  }): Promise<{ status: number; body: Record<string, unknown> | null }> {
    return this.client.reportAd(
      {
        requestId: opts.requestId || '',
        campaignId: opts.campaignId || '',
        creativeId: opts.creativeId || '',
        trackers: { impression: '', viewability: '', click: '' },
      },
      opts,
    );
  }

  async submitCmpReceipt(input: Parameters<AdsosClient['submitCmpReceipt']>[0]) {
    return this.client.submitCmpReceipt(input);
  }

  async releaseOnNoRender(requestId: string, exp: string, sig: string, reason = 'no_render'): Promise<number> {
    return this.client.releaseOnNoRender(
      {
        requestId,
        trackers: {
          impression: `${this.endpoint}/v1/imp?rid=${encodeURIComponent(requestId)}&exp=${encodeURIComponent(exp)}&sig=${encodeURIComponent(sig)}`,
          viewability: '',
          click: '',
        },
      },
      reason,
    );
  }
}
