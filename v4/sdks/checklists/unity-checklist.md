# AdsOS 4.0 SDK Integration & Compliance Checklist — Unity (C#)

- **SDK ID**: `unity`
- **License**: `MIT` (G09 verified)
- **Target API**: `4.10.0` (`/v1/ad/request`, `/v1/events/batch`, `/v1/vast`, `/v1/reservations/release`)

## 1. Multi-Brand & Endpoint Configuration
- [ ] Configure HTTPS `display_origin` (strict TLS 1.2/1.3).
- [ ] Pass `brandId` (`X-AdsOS-Brand-ID` header + `brand_id` body field).
- [ ] Supply `siteId` and `zoneId` from Publisher Console.

## 2. Consent & B11 Compliance Propagation
- [ ] Propagate `region`, `tcf`, `gpp`, `gppSid`, `ccpa`, `gpc`, `consentModeV2`, `piplConsent`, `piplCrossBorderConsent`, `coppaChildDirected`, `visitorAge`.
- [ ] When `privacy_mode == "contextual_only"` or `cross_border_consent_required == true`, suppress all local device/user identifiers and rely solely on contextual signals.
- [ ] Handle HTTP `204` (`X-AdsOS-No-Fill-Reason: NOT_ELIGIBLE | NO_AD | SLOT_CONFIG | CONSENT_REQUIRED | SERVICE_BUSY`) cleanly without emitting tracking beacons.

## 3. Compliance UI & Localization (10 Languages)
- [ ] Render `decision.compliance.ad_label_text` (or fallback from 10-language pack `zh-CN`, `zh-TW`, `en`, `ja`, `ko`, `es`, `pt`, `ru`, `de`, `fr`) when `ad_label_required == true`.
- [ ] Render 1-click close button (`×`) when `one_click_close_required == true`.
- [ ] Link `why_this_ad_url` when `why_this_ad_required == true`.
- [ ] Render `ai_disclosure_text` when `ai_generated == true` and `algorithm_filing_id` when provided.
- [ ] Render Do Not Sell action when `do_not_sell_link == true`.

## 4. Anti-Fraud Attestation & Tracking Integrity
- [ ] Populate `device.attestation` (`play_integrity / app_attest`) so `ad-display` forwards tokens into Wave 8 `type_signals`.
- [ ] Emit impression only after real ad render; call `/v1/reservations/release` on render failure or timeout.
- [ ] Validate deep-link landing URLs against `javascript:`, `data:`, `vbscript:`, and protocol-relative schemes before navigation.

## 5. Unity IL2CPP Stripping & Store Requirements
- [ ] Preserve `[Serializable]` DTOs (`AdsosDecision`, `AdsosTrackers`, `ComplianceDecision`, `AdsosStyleDescriptor`, `AdsosStyleLayout`, `AdsosRewardItem`) in `link.xml` against IL2CPP managed code stripping.
- [ ] Include `PrivacyInfo.xcprivacy` (iOS ATT/App Attest) and Play Integrity Data Safety declarations for mobile builds.

## 6. Commercial Visual UI & `adsos.ad-style/v1` Formats
- [ ] `AdsosBannerView.EnsureCommercialUI()` auto-creates a `0px`-inflation translucent corner AdChoices pill (`Ad · ⓘ`), `44×44` close target, and in-frame feedback panel when inspector references are unset.
- [ ] Parse `adsos.ad-style/v1` L1/L2 style tokens via engine-free `AdsosStyleTokens` (`Runtime/Core/AdsosStyleTokens.cs`) verified by `.NET 8` xUnit `CoreTests`.
- [ ] Verify full-screen `AdsosInterstitialAd` (countdown lock -> `44×44` close unlock + End-Card) and `AdsosRewardedAd` (reward capsule transition, mute toggle, single-fire `OnUserEarnedReward`).
