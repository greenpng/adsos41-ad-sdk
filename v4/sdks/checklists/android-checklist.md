# AdsOS 4.0 SDK Integration & Compliance Checklist — Android (Kotlin)

- **SDK ID**: `android`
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
- [ ] Populate `device.attestation` (`play_integrity`) so `ad-display` forwards tokens into Wave 8 `type_signals`.
- [ ] Emit impression only after real ad render; call `/v1/reservations/release` on render failure or timeout.
- [ ] Validate deep-link landing URLs against `javascript:`, `data:`, `vbscript:`, and protocol-relative schemes before navigation.

## 5. Google Play Store & Android Platform Compliance
- [ ] Declare Google Play Data Safety disclosures (ephemeral IP/contextual signals vs. consented device signals).
- [ ] Configure Google Play Integrity API verification for in-app / in-game attestation challenges (`/v1/attestation/challenge`, `/v1/attestation/verify`).
- [ ] Enforce TLS 1.2/1.3 in `network_security_config.xml` (no cleartext HTTP traffic in release builds).

## 6. Commercial Visual UI & `adsos.ad-style/v1` Formats
- [ ] Banner chrome uses a floating translucent corner AdChoices pill (`Ad · ⓘ`, `0px` height inflation) with in-frame frosted feedback overlay and `>=44dp` close touch target.
- [ ] Parse `decision.style` (`adsos.ad-style/v1` L1/L2 tokens) via `AdsosStyleTokens` with CSS/script injection rejection and Light/Dark fallbacks.
- [ ] Verify all commercial formats (`AdsosBannerView`, `AdsosNativeAdView`, `AdsosInterstitialAd`, `AdsosRewardedAd`) with countdown close unlock, branded End-Cards, and single-fire `onUserEarnedReward`.
