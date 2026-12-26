# AdsOS 4.1 SDK & Custom Style Examples (`adsos.ad-style/v1`)

Runnable starter templates demonstrating how to integrate AdsOS 4.1 across Web, CMS, Mini-Programs, and Native/Game platforms, and how to customize ad appearance safely with **L1 Design Tokens**, **L2 Declarative Layouts**, and **L3 Sandboxed Web Cards**.

## Contents

| Example | Description |
|---|---|
| [`l1-editorial-dark-theme.json`](l1-editorial-dark-theme.json) | **L1** Design-token theme for dark editorial sites (WCAG AA `>= 4.5:1` contrast, zero white flash, works on all 11 SDKs) |
| [`l2-cross-platform-native-card.json`](l2-cross-platform-native-card.json) | **L2** Declarative native card layout (`media`, `sponsor`, `title`, `body`, `cta`) rendered natively across Web, Mobile, and Mini-Programs |
| [`l3-sandboxed-interactive-card/`](l3-sandboxed-interactive-card/adsos-ad-style.json) | **L3** Opaque-origin sandboxed Web card (`adsos-ad-style.json`, `web/index.html`, `web/style.css`) receiving `adsos-style-init` and signaling clicks via `adsos-style-click` |
| [`web-revive-ins-auto-spc.html`](web-revive-ins-auto-spc.html) | Complete HTML publisher page using declarative `<ins class="adsos-slot">` tags that automatically batch into one `POST /v1/spc` call, plus `auto_host` dark/light CSS variables and `onFilled` callback |
| [`multi-platform-quickstart.md`](multi-platform-quickstart.md) | Concise integration quickstart for Web, 12 CMS plugins, WeChat/Alipay/Douyin Mini-Programs, uni-app, React Native, Cocos Creator, Android, iOS, Flutter, and Unity |

## Security & Privacy Rules for Custom Styles

1. **Presentation Only**: Custom styles control typography, colors, spacing, and layout. Impression, viewability, click routing, frequency capping, and compliance controls (`Ad` label, `Mute/Report`, `Close`) remain owned by the AdsOS SDK.
2. **Strict L3 Sandbox**: L3 templates execute inside `<iframe sandbox="allow-scripts">` with `connect-src 'none'` and no access to host DOM, cookies, or storage. Always communicate click intents strictly via `window.parent.postMessage({ schema: 'adsos.style.v1', type: 'adsos-style-click', requestId }, '*')`.
3. **Accessibility First**: Keep foreground/background text contrast `>= 4.5:1`, overlay close touch targets `>= 44x44px`, and any close delay `<= 5s`.
4. **Top-Right Compliance-Pill Safe Area (`>= 30px`)**: The host WebSDK mounts the translucent `Ad / Sponsored · Do Not Sell · ⓘ · ✕` pill at `top: 4px; right: 4px;` (up to `28px` tall). Always reserve at least **`padding-top: 30px`** (`34px` recommended) on L3 card containers so headlines and sponsor lines never clip under the compliance badge on narrow `300px` slots.
