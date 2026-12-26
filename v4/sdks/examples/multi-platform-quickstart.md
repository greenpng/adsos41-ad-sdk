# AdsOS 4.1 Multi-Platform Integration Quickstart

All 11 AdsOS 4.1 SDKs share the same delivery endpoints (`/v1/ad/request`, `/v1/spc`, `/v1/events/batch`), `zoneControls`, and `adsos.ad-style/v1` L1/L2 design token schema.

---

## 1. Web (`v4/websdk/assets/adsos.js`)

```html
<script async src="https://ads.example.test/sdk/adsos.js" data-endpoint="https://ads.example.test"></script>
<ins class="adsos-slot" data-adsos-site="site_1" data-adsos-zone="zone_banner_1"></ins>
```

Programmatic initialization with `onFilled` and `lazyLoadMarginPx`:

```javascript
window.adsosQ = window.adsosQ || [];
window.adsosQ.push(function (AdsOS) {
  AdsOS.init({
    endpoint: 'https://ads.example.test',
    siteId: 'site_1',
    zoneId: 'zone_native_1',
    slot: '#native-slot',
    lazyLoadMarginPx: 250,
    onFilled: function (decision) {
      console.log('Rendered format:', decision.presentation);
    }
  });
});
```

---

## 2. CMS & Forum Plugins (`v4/plugins/`)

Twelve ready-to-deploy plugins are included: **WordPress**, **Shopify**, **Ghost**, **Drupal**, **Joomla**, **Discuz**, **XenForo**, **Flarum**, **Typecho**, **Halo**, **Hexo**, and **Hugo**.

- WordPress shortcode: `[adsos_zone zone="zone_sidebar_1" format="300x250"]`
- Universal embed snippet (`v4/websdk/assets/adsos4-universal.js`): mount `<div data-adsos-zone="zone_1" data-adsos-site="site_1"></div>` with `<script async src="https://ads.example.test/sdk/adsos4-universal.js" data-endpoint="https://ads.example.test"></script>`.

---

## 3. Mini-Programs (`v4/sdks/miniprogram/{wechat,alipay,douyin}`) & uni-app (`v4/sdks/uni-app`)

```javascript
// WeChat / Alipay / Douyin Mini-Program
const client = createMiniProgramClient({
  endpoint: 'https://ads.example.test',
  siteId: 'mp_site_1',
  zoneId: 'mp_zone_banner',
  consent: { region: 'CN', piplConsent: true }
});
const decision = await client.requestAd();
```

In **uni-app**, mount `<adsos-banner :endpoint="ep" site-id="uni_site" zone-id="uni_zone" />` — the component resolves `zoneControls` CSS variables and enforces two-phase MRC viewability automatically.

---

## 4. React Native (`v4/sdks/react-native`) & Cocos Creator (`v4/sdks/cocos-creator`)

```tsx
// React Native
import { AdsosClient, AdsosBanner, AdsosNativeCard } from '@adsos/react-native';

const client = new AdsosClient({ endpoint: 'https://ads.example.test', siteId: 'app_rn' });
<AdsosNativeCard client={client} zoneId="rn_native_1" hostDarkMode={isDark} />
```

```ts
// Cocos Creator
import { AdsosClient, renderRewardedOverlay } from './AdsosClient';
const client = new AdsosClient({ endpoint: 'https://ads.example.test', siteId: 'game_1' });
```

---

## 5. Mobile & Game Native SDKs (`android`, `ios`, `flutter`, `unity`)

- **Android (`v4/sdks/android`)**: `AdsosClient` + `AdsosBannerView` / `AdsosNativeView` / `AdsosInterstitialDialog` / `AdsosRewardedDialog` (automatically adapts to `Configuration.UI_MODE_NIGHT_MASK` and `zoneControls`).
- **iOS (`v4/sdks/ios`)**: `AdsosClient` + `AdsosBannerView` / `AdsosNativeView` / `AdsosInterstitialController` / `AdsosRewardedController` (SwiftUI & UIKit, adapts to `UITraitCollection.userInterfaceStyle`).
- **Flutter (`v4/sdks/flutter`)**: import `package:adsos_sdk/adsos.dart` (pure Dart client) and `package:adsos_sdk/adsos_widgets.dart` (`AdsosBannerWidget`, `AdsosNativeCardWidget`, `AdsosInterstitialDialog`, `AdsosRewardedDialog`).
- **Unity (`v4/sdks/unity`)**: `AdsosClient` + `AdsosStyleTokens.Resolve(decision, hostDarkMode)` with cross-platform banner, native, interstitial, and rewarded helpers.

---

## 6. Offerwall Task Hall (`v4/sdks/offerwall`)

```javascript
import { createOfferwallClient, renderOfferwallHtml } from './index.js';
const ow = createOfferwallClient({ endpoint: 'https://ads.example.test', siteId: 'app_1', zoneId: 'ow_zone' });
const res = await ow.fetchTasks({ userKey: 'user_42' });
```
