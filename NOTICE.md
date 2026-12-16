# NOTICE

AdsOS 4.1 公开客户端 SDK、CMS 插件与网页嵌入模板仓库（按 `LICENSE` MIT 许可分发；版权归 greenpng）。

## 1. 仓库范围与合规边界

- 本仓库仅包含从 `services/ad-display` 审定提交投影而来的公开客户端与接入资产（`v4/sdks/`、`v4/plugins/`、`v4/websdk/assets/`），不包含 `legacy-v3/` 历史参考。
- 广告投放服务端实现、账本清分、风控引擎、运营域名、运行配置与密钥均不在本仓库；单独的 SDK / 插件不构成完整广告系统，需配合 AdsOS 4.1 广告联盟平台使用。
- 客户端与插件不伪造可见性或计费证明，计费资格由服务端把关；设备基础信号与合规同意信号（TCF v2.2、GPP、CCPA/GPC、Google Consent Mode v2、PIPL 及跨境单独同意、COPPA 儿童标记等）按调用方与平台规则上报；持久广告标识（GAID/IDFA/持久 visitorId）仅在宿主应用显式授权并提供时发送。
- 全部 10 款宿主 SDK 与 11 款活跃 CMS 插件及通用 JS/GTM/CMP 模板均采用宽松开源许可（**MIT** / **Apache-2.0**）。

## 2. 10 款原生 App / 游戏 / 小程序宿主 SDK（`v4/sdks/`）

| # | SDK ID | 目标平台 / 语言 | 路径 | 许可 |
| :-: | :--- | :--- | :--- | :--- |
| 1 | `android` | Android（Kotlin + Play Integrity） | `v4/sdks/android/` | MIT |
| 2 | `ios` | iOS（Swift 5.9 + App Attest） | `v4/sdks/ios/` | MIT |
| 3 | `unity` | Unity（C# + `AdsosRewardedAd`） | `v4/sdks/unity/` | MIT |
| 4 | `cocos-creator` | Cocos Creator 3.x（TypeScript） | `v4/sdks/cocos-creator/` | MIT |
| 5 | `flutter` | Flutter（Dart） | `v4/sdks/flutter/` | MIT |
| 6 | `react-native` | React Native（TypeScript） | `v4/sdks/react-native/` | MIT |
| 7 | `uni-app` | uni-app（JavaScript / Vue） | `v4/sdks/uni-app/` | MIT |
| 8 | `miniprogram-wechat` | 微信小程序（WXML / WXSS / JS） | `v4/sdks/miniprogram/wechat/` | MIT |
| 9 | `miniprogram-alipay` | 支付宝小程序（AXML / ACSS / JS） | `v4/sdks/miniprogram/alipay/` | MIT |
| 10 | `miniprogram-douyin` | 抖音小程序（TTML / TTSS / JS） | `v4/sdks/miniprogram/douyin/` | MIT |

- 配套清单与冒烟测试：`v4/sdks/manifest.json`、`v4/sdks/checklists/<sdk_id>-checklist.md`、`v4/sdks/smoke/run_sdk_smoke.mjs`，以及适配包（`v4/sdks/{wechat,alipay,douyin,offerwall,cocos}/`，MIT）。

## 3. 11 款活跃 CMS 插件（`v4/plugins/`）

全部 11 款 CMS 插件均支持多品牌（`brand_id` / `display_origin` / `publisher_api_origin`）、10 语种（`v4/plugins/i18n/packs.json`）、严格 TLS 第一方代理与 `/ads.txt` 同步，且全部按 **MIT** 许可分发：

| # | CMS ID | 插件名称与分发包 | 路径 | 许可 |
| :-: | :--- | :--- | :--- | :--- |
| 1 | `wordpress` | WordPress / WooCommerce（`adsos4-publisher.zip`） | `v4/plugins/wordpress/` | MIT |
| 2 | `shopify` | Shopify Theme App Extension（`adsos4-shopify.zip`、`adsos4-embed.js`） | `v4/plugins/shopify/` | MIT |
| 3 | `joomla5` | Joomla 5 System Plugin（`plg_system_adsos4.zip`） | `v4/plugins/joomla5/` | MIT |
| 4 | `drupal` | Drupal 10/11（`adsos4_publisher.zip`） | `v4/plugins/drupal/` | MIT |
| 5 | `ghost` | Ghost（`adsos4-ghost.zip`） | `v4/plugins/ghost/` | MIT |
| 6 | `discourse` | Discourse（`discourse-adsos4.zip`） | `v4/plugins/discourse/` | MIT |
| 7 | `xenforo` | XenForo 2.x（`AdsOS4-Publisher.zip`） | `v4/plugins/xenforo/` | MIT |
| 8 | `halo` | Halo 2.x（`plugin-adsos4.zip`） | `v4/plugins/halo/` | MIT |
| 9 | `zblog` | Z-BlogPHP（`adsos4_publisher.zip`） | `v4/plugins/zblog/` | MIT |
| 10 | `typecho` | Typecho（`Adsos4Publisher.zip`） | `v4/plugins/typecho/` | MIT |
| 11 | `discuz` | Discuz! X3.5（`adsos4_publisher.zip`） | `v4/plugins/discuz/` | MIT |

## 4. 通用 JS / GTM 嵌入与 Web SDK / CMP 模板

- **通用 JS 与 Google Tag Manager 模板（`v4/plugins/universal/`、`v4/websdk/assets/`）**：
  - `v4/websdk/assets/adsos4-universal.js`（单行异步通用嵌入脚本，支持多品牌、`data-cmp="auto"`、`data-locale="auto"`）
  - `v4/plugins/universal/adsos4-universal-snippet.html`（通用 HTML 嵌入片段）
  - `v4/plugins/universal/adsos4-gtm-template.tpl` 与 `v4/plugins/universal/adsos4-gtm-container-sample.json`（GTM 自定义模板，支持 Consent Mode v2）
- **内置 CMP 与 Web SDK 资产（`v4/websdk/assets/`，MIT）**：
  - `adsos-cmp.js`（WCAG 2.2 AA、10 语种、支持 `__tcfapi`、`__gpp`、Consent Mode v2、CCPA/GPC 与 PIPL 独立开关的内置轻量级 CMP）
  - `adsos.js`、`adsos-rt.js`、`adsos-vast.js`、`adsos-sw.js`、`adsos-verify-wrapper.js`、`adsosBidAdapter.js`、`adsos-prebid-adapter.js`

## 5. 宿主组件与开发依赖声明

- 显示能力依赖宿主平台组件：Android / iOS / uni-app 及小程序使用平台内建 WebView / 原生渲染组件；Flutter 使用官方插件 `webview_flutter`（BSD-3-Clause，Flutter 团队版权）；React Native 可选 HTML 渲染使用 peer 依赖 `react-native-webview`（MIT，Microsoft / react-native-webview 贡献者版权）。
- TypeScript SDK（`react-native`、`cocos-creator`）的构建期开发依赖（仅 CI / 本地测试使用，不进入最终 App 产物）：`typescript`（Apache-2.0，Microsoft）。具体许可文本以各包分发的 `LICENSE` 为准。
- 工具链版本声明以各 SDK 目录下的 `README.md` 与 `checklists/` 中的平台要求为准。

## 6. 第三方数据与归属声明（服务端地理定位，如适用）

与本 SDK 配合使用的 AdsOS 广告展示服务端在启用服务端 IP 地理定位时采用 DB-IP Lite 数据库，按 Creative Commons Attribution 4.0 International (CC-BY-4.0, https://creativecommons.org/licenses/by/4.0/) 许可使用；本公开客户端 SDK 仓库不包含 GeoIP 数据库文件。

IP Geolocation by DB-IP (https://db-ip.com)
