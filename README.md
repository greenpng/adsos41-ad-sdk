# AdsOS 4.1 广告展示 SDK 与 Runner

> 状态：4.1 客户端 SDK、CMS 插件与 Web SDK/CMP 资产已投影，CI 检查不替代真实宿主与广告联调验收

只包含 AdsOS 4.1 多平台客户端 SDK、CMS 插件与网页 SDK/Prebid/VAST/CMP 源码（位于 `v4/sdks/`、`v4/plugins/` 与 `v4/websdk/assets/`，从 `ad-display` 审定提交投影），不包含广告投放服务端、账本、风控、运行配置或密钥，也不包含 `legacy-v3/` 历史参考。

保留原客户端 MIT `LICENSE` 与 `NOTICE.md`。`python3 tools/check_public.py` 核对公开范围及固定来源。GitHub Actions 手动运行 `v4-checks.yml` 执行源码/单元/编译/分析检查，不把 CI 绿灯当作 4.1 展示、计费、与服务端集成或真实设备通过。

后续真机与宿主验收必须交真实宿主渲染、事件、同意拒绝、无填充/失败、视频与升级兼容的证据。Android/iOS 模拟器、Unity 合法 Editor 和移动真机各自记录；本仓离线 CI 不替代这些通过结果。

所有 Runner 只用 GitHub 托管环境，只读权限、不持久化 Git 凭据、不提供私服/SSH/云密钥或生产广告请求。不会把公开 PR 接入带私密网络权限的自托管 Runner。
