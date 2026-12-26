# AdsOS 4.1 Multi-Platform Ad SDK, CMS Plugins & `adsos.ad-style/v1` Official Guide

> **Scope & Acceptance Notice**: This public repository contains ONLY AdsOS 4.1 multi-platform client SDKs (`v4/sdks/`), 12 CMS plugins (`v4/plugins/`), WebSDK / Prebid / VAST / CMP assets (`v4/websdk/assets/`), runnable customization examples (`v4/sdks/examples/`), and offline/wire-contract verification tools (`tools/`), projected from audited `ad-display` commits under MIT `LICENSE` and `NOTICE.md`. It contains **no** ad-serving backend, ledger, antifraud internals, cluster configuration, or secrets. GitHub Actions runs on read-only hosted runners (`v4-checks.yml`); offline CI checks do **not** replace real device, live cluster, billing, or host-app acceptance testing (see `runner-acceptance.md`).

---

## 1. Platform & SDK Matrix

| Platform / Family | Path | Key Commercial Classes & Capabilities |
|---|---|---|
| **WebSDK** | `v4/websdk/assets/` | `adsos.js` (exact `0px`-inflation IAB banners, frosted AdChoices corner pill, Adaptive Light/Dark Editorial Native, interactive DPA horizontal carousel with per-SKU deep links, Teads-grade Out-Stream Video + Post-Play End-Card, AppLovin-grade Interstitial/Countdown/Rewarded SVG ring, macOS frosted In-Page Push Toast, Sticky Bar, Revive `<ins class="adsos-slot">` Auto-SPC), `adsos-vast.js` (Google-IMA VAST 4.2 + CompanionAds), `adsosBidAdapter.js` (Prebid), `adsos-cmp.js` (TCF v2.2 / GPP / PIPL / DSAR), `adsos4-universal.js`, `adsos4-embed.js` |
| **12 CMS Plugins** | `v4/plugins/` | WordPress, Shopify, Drupal, Joomla 5, Ghost, Discuz!, XenForo, Discourse, Typecho, Z-Blog, Halo, Universal GTM (light/dark transparent slots, forum post-floor native display, Revive `<ins>` Auto-SPC, HMAC proxy) |
| **Android (Kotlin)** | `v4/sdks/android/` | `AdsosClient`, `AdsosBannerView`, `AdsosNativeAdView`, `AdsosInterstitialAd`, `AdsosRewardedAd`, `AdsosStyleTokens` (`adsos.ad-style/v1`, `zoneControls`, `rewardPolicy`, `promoCode`, `hideAfterClickSec`, MRAID 3.0) |
| **iOS (Swift / UIKit)** | `v4/sdks/ios/` | `AdsosClient`, `AdsosBannerView`, `AdsosNativeAdView`, `AdsosInterstitialAd`, `AdsosRewardedAd`, `AdsosStyleTokens` (iOS Simulator `XCTest`, dark/light `UITraitCollection`, `44pt` HIG touch targets, MRAID 3.0) |
| **Flutter (Dart)** | `v4/sdks/flutter/` | Pure-Dart `package:adsos_sdk/adsos.dart` (`AdsosClient`, `AdsosStyleTokens`) + Flutter UI `package:adsos_sdk/adsos_widgets.dart` (`AdsosBanner`, `AdsosNativeAd`, `AdsosInterstitialAd`, `AdsosRewardedAd`) |
| **React Native** | `v4/sdks/react-native/` | `AdsosBanner`, `AdsosNativeCard`, `AdsosInterstitialModal`, `AdsosRewardedModal`, `resolveStyleTokens`, `resolveZoneControls`, `resolveRewardDisplay` (RN + RN-Web compatible) |
| **uni-app** | `v4/sdks/uni-app/` | `adsos-banner.vue` (`0px`-clipping corner pill; `banner`, `native`, `dpa` horizontal `<scroll-view scroll-x>`, `interstitial`, `rewarded`) + `adsos.js` |
| **Mini-Programs** | `v4/sdks/miniprogram/{wechat,alipay,douyin}/` + `v4/sdks/{wechat,alipay,douyin}/` | `<adsos-ad>` component (WXML/WXSS, AXML/ACSS, TTML/TTSS) supporting `banner`, `native`, `interstitial`, `rewarded`, in-frame translucent corner `广告 · ⓘ` pill, `L1` CSS custom properties |
| **Offerwall** | `v4/sdks/offerwall/` | `AdsosOfferwallClient`, `renderOfferwallHtml`, `mountOfferwall` (light/dark Task Hall UI, reward balance, step tags, `Start` / `In Progress` / `Claimed ✓`, XSS-safe) |
| **Cocos & Cocos Creator** | `v4/sdks/cocos-creator/`, `v4/sdks/cocos/` | `AdsosClient`, `AdsosBannerView`, `AdsosInterstitialAd`, `AdsosRewardedAd` (SVG circular countdown ring, reward capsule, post-video End-Card), `AdsosCocosAdapter` |
| **Unity (C#)** | `v4/sdks/unity/` | `AdsosClient`, `AdsosBannerView` (`EnsureCommercialUI()`), `AdsosInterstitialAd`, `AdsosRewardedAd`, engine-free `Runtime/Core/AdsosStyleTokens.cs` |

---

## 2. Quickstart Snippets

### 2.1 Web — Revive-Style Declarative `<ins class="adsos-slot">` Auto-SPC (Recommended)

Place any number of `<ins class="adsos-slot">` tags on a page; `adsos.js` / `adsos4-universal.js` automatically batches every slot into a single `POST /v1/spc` request (also accepts `data-revive-zoneid` as a compatibility alias):

```html
<ins class="adsos-slot"
  data-adsos-site="site_001"
  data-adsos-zone="zone_leaderboard"
  style="display:block;width:728px;height:90px;max-width:100%;background:transparent;"></ins>

<ins class="adsos-slot"
  data-adsos-site="site_001"
  data-adsos-zone="zone_article_native"
  data-adsos-presentation="native_widget"
  style="display:block;width:100%;max-width:100%;background:transparent;color:inherit;"></ins>

<script async
  src="https://display.example.com/sdk/adsos4-universal.js"
  data-site="site_001"
  data-cmp="auto"
  data-locale="auto"></script>
```

### 2.2 Web — Programmatic `AdsOS.init()`

```html
<div id="ad-slot-1" style="width:300px;height:250px;position:relative;"></div>
<script src="https://display.example.com/sdk/adsos.js"></script>
<script>
  window.AdsOS.init({
    endpoint: 'https://display.example.com',
    siteId: 'site_001',
    zoneId: 'zone_sidebar_300x250',
    slot: '#ad-slot-1',
    onFilled: function (publicAd) {
      // Receives strictly sanitized public creative/style metadata only.
      console.log('Rendered format:', publicAd.format, publicAd.width, publicAd.height);
    },
  });
</script>
```

### 2.3 Mobile & Cross-Platform Quick Imports

- **Android (Kotlin)**: `AdsosClient`, `AdsosBannerView`, `AdsosNativeAdView`, `AdsosInterstitialAd`, `AdsosRewardedAd` in package `io.adsos.sdk` (`v4/sdks/android/`).
- **iOS (Swift)**: `import AdsosSDK` (`AdsosClient`, `AdsosBannerView`, `AdsosNativeAdView`, `AdsosInterstitialAd`, `AdsosRewardedAd`, `AdsosStyleTokens` in `v4/sdks/ios/`).
- **Flutter (Dart)**: `import 'package:adsos_sdk/adsos.dart';` for pure-Dart core client/tokens, or `import 'package:adsos_sdk/adsos_widgets.dart';` for all Flutter UI widgets (`v4/sdks/flutter/`).
- **React Native**: `import { AdsosBanner, AdsosNativeCard, AdsosInterstitialModal, AdsosRewardedModal } from './v4/sdks/react-native/src/components';`
- **Offerwall**: `const { AdsosOfferwallClient, mountOfferwall } = require('./v4/sdks/offerwall/index.js');`

For complete copy-paste examples across all platforms, see `v4/sdks/examples/multi-platform-quickstart.md`.

---

## 3. Customizing Ad Presentation (`zoneControls` & `adsos.ad-style/v1`)

AdsOS 4.1 separates **publisher host-page harmony** from **brand/zone custom style packages** using a deterministic 5-level precedence chain:

> **Compliance Floor** (`Ad` / `Sponsored` / `ⓘ` / one-click close) **>** **Zone Presentation & `zoneControls`** **>** **Zone / Site / Brand `adsos.ad-style/v1` Style Package** **>** **Host Auto-Adaptation (`themeMode: "auto_host"`)** **>** **Creative Defaults**

### 3.1 Publisher `zoneControls` (Host-Page Harmony & Runtime UX)

Configured per zone in the Publisher Portal (`ZonesPage`) and delivered on `decision.zoneControls`:

| Group | Fields | Purpose |
|---|---|---|
| **Host UI Harmony** | `themeMode` (`auto_host` \| `light` \| `dark` \| `custom`), `bgColor`, `textColor`, `accentColor`, `borderRadiusPx`, `fontFamily` | Automatically detects host luminance & typography (`auto_host`) or applies exact publisher palette (`custom`). |
| **Runtime & Visitor UX** | `autoRefreshSec` (`0` or `30..300`), `lazyLoadMarginPx`, `maxAdsPerPage`, `closeable`, `closeDelaySec` (`0..5`), `videoStartMuted`, `responsiveScale`, `allowPageSkin` (opt-in only, default `false`), `appNativeRequireViewport1px`, `vastExternalCpmTrigger`, `gamAdUnit` | Protects page layout (`CLS < 0.05`), caps ads per page, gates close delay without overriding mandatory compliance controls, and prevents dark-mode FOUC. |

### 3.2 `adsos.ad-style/v1` Three-Level Customization Tiers

Operators and publishers author, preview, publish, sync, and roll back custom style packages in **Cluster Panel → Ad Studio** (or via the Cluster Panel `ad-studio-v1` API):

1. **L1 — Design Token Overrides (`level: "L1"`)**: Safe CSS/native color, border radius, typography, elevation, and dark/light token overrides. Automatically applied across **all platforms** (Web, Mobile, Mini-Program, uni-app, RN, Cocos, Unity) with WCAG AA contrast validation (`>= 4.5:1`) and `>= 44×44` touch targets.
2. **L2 — Cross-Platform Declarative Layout (`level: "L2"`)**: Safe JSON block ordering, media aspect ratio, CTA placement, and badge alignment rendered natively by each host SDK without executing arbitrary scripts.
3. **L3 — Sandboxed Web Custom Card (`level: "L3"`)**: Custom HTML/CSS/JS card executed strictly inside an isolated `<iframe sandbox="allow-scripts">` (never `allow-same-origin`) with a strict Content Security Policy. Receives public-only creative and theme fields via `adsos-style-init` `postMessage`. Reserve a top compliance-pill safe area (`padding-top >= 30px`, `34px` recommended) on narrow slots (`<= 320px`) so card titles never overlap the top-right frosted compliance badge (`Sponsored · Do Not Sell · ⓘ · ✕`).

### 3.3 Built-In Visitor-UX Guarantees (`UX-1` – `UX-4`)

- **No unsolicited host page mutation**: `skin_wallpaper_apply` never modifies `document.body` unless the publisher explicitly enables `allowPageSkin: true`.
- **No ad resurrection after dismissal**: Clicking `Mute ad`, `Report`, Close, or pressing `Escape` immediately cancels active `autoRefreshSec` timers and stores a polite session dismiss cooldown.
- **Zero dark-mode FOUC & low CLS (`< 0.05`)**: Iframes inherit host background color before DOM insertion, and post-paint resizes above the reader's active reading line are clamped/deferred.
- **Non-blocking mobile adhesion**: Mobile `sticky_bar` height is capped at `<= min(90px, 15% viewport height)` and `in_page_push` uses `pointer-events: none` outside the visible toast card.

---

## 4. Runnable Starter Examples (`v4/sdks/examples/`)

All starter templates are automatically projected from `services/ad-display/src/sdks/examples/` and validated by `tools/check_public.py`:

- `v4/sdks/examples/README.md` — Walkthrough of L1/L2/L3 publishing, previewing, and rollback.
- `v4/sdks/examples/l1-editorial-dark-theme.json` — L1 dark editorial token preset.
- `v4/sdks/examples/l2-cross-platform-native-card.json` — L2 cross-platform native card layout.
- `v4/sdks/examples/l3-sandboxed-interactive-card/` — Complete L3 sandboxed card (`adsos-ad-style.json`, `web/index.html`, `web/style.css`).
- `v4/sdks/examples/web-revive-ins-auto-spc.html` — Revive `<ins class="adsos-slot">` batched Auto-SPC page.
- `v4/sdks/examples/multi-platform-quickstart.md` — Copy-paste guide for Web, CMS, Mobile, Mini-Program, Game, and Offerwall SDKs.

---

## 5. Security & Zero-Antifraud-Leakage Boundary

Custom styles (`L1`/`L2`/`L3`), custom SDK packages, tutorials, examples, and public callbacks operate strictly on the **public rendering and measurement boundary**:

- Cluster Panel upload validators fail closed (`HTTP 400`) if any custom SDK or custom style attempts to read, wrap, spoof, or reference internal integrity/scoring layers or tamper with mandatory compliance chrome.
- WebSDK `onFilled` callbacks and L3 `adsos-style-init` messages pass through a **strict public-field allowlist** — internal integrity, scoring, and diagnostic metadata are never exposed to publisher scripts or custom templates.
- `python3 tools/check_public.py` enforces an automated **Zero-Antifraud-Internal-Leakage Gate** across every public source, doc, plugin, and example file on every push and PR.

---

## 6. Local Verification & Hosted CI Commands

```bash
# 1. Projection manifest, SHA-256 / Git blob parity, Runner guards & Zero-Antifraud-Leakage Gate
python3 tools/check_public.py

# 2. Wire-contract differential proxy self-test (zero unknown fields, zero unexpanded macros, LOG-01, IR-05)
node tools/sdk_wire_contract_proxy.mjs --self-test

# 3. Mini-Programs (WeChat/Alipay/Douyin), uni-app, Offerwall, React Native, Cocos & All-10-SDK smoke
node tools/test_miniprogram_cocos_offerwall.mjs

# 4. All 11 CMS plugins (PHP syntax + built-in server HMAC proxy + Ghost/Shopify/Discourse/Halo/GTM + ZIPs)
node tools/test_cms_plugins.mjs

# 5. Real multi-SDK offline fixture through wire-contract proxy (Chromium)
node tools/real_multi_sdk_live_runner.mjs --offline-fixture --browser chromium

# 6. Full real-browser WebSDK visual, layout, 0px IAB inflation, Revive <ins> Auto-SPC & Wave 2 zoneControls E2E
node tools/websdk_browser_e2e.mjs --browser chromium
```

All GitHub Actions checks in `.github/workflows/v4-checks.yml` run strictly on GitHub-hosted runners (`ubuntu`, `macos`, `windows`) with `contents: read`, `persist-credentials: false`, pinned action SHAs, and zero private credentials.
