import Foundation

/// AdsOS 4.0 iOS host SDK client.
/// Targets 4.0 endpoints: /v1/ad/request, /v1/events/batch, /v1/vast, /v1/vast/event,
/// /v1/reservations/release, /v1/public/ad-feedback, /v1/public/cmp/receipt with
/// server-signed tracker proofs (rid, exp, sig), strict consent propagation,
/// lifecycle state, passback rendering, and guarded deep-link fallback.
public final class AdsosClient {
    public enum AdsosError: Error, Equatable {
        case insecureEndpoint(String)
    }

    public struct CmpReceiptResult: Equatable {
        public let status: Int
        public let receiptId: String
        public let receiptToken: String

        public init(status: Int, receiptId: String = "", receiptToken: String = "") {
            self.status = status
            self.receiptId = receiptId
            self.receiptToken = receiptToken
        }
    }

    public static func isLoopbackHost(_ host: String?) -> Bool {
        guard var h = host?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased(), !h.isEmpty else {
            return false
        }
        if h.hasPrefix("[") && h.hasSuffix("]") {
            h.removeFirst()
            h.removeLast()
        }
        return h == "localhost" || h == "127.0.0.1" || h == "::1"
    }

    public static func isSecurePlatformURL(_ url: URL) -> Bool {
        guard let comps = URLComponents(url: url, resolvingAgainstBaseURL: false),
              let scheme = comps.scheme?.lowercased(),
              let host = comps.host, !host.isEmpty,
              comps.user == nil, comps.password == nil else {
            return false
        }
        switch scheme {
        case "https":
            return true
        case "http":
            return isLoopbackHost(host)
        default:
            return false
        }
    }

    public static func makeDefaultSecureConfiguration(ephemeral: Bool = false) -> URLSessionConfiguration {
        let cfg = ephemeral ? URLSessionConfiguration.ephemeral : URLSessionConfiguration.default
        cfg.tlsMinimumSupportedProtocolVersion = .TLSv13
        return cfg
    }

    public static func makeDefaultSecureSession(ephemeral: Bool = false) -> URLSession {
        return URLSession(configuration: makeDefaultSecureConfiguration(ephemeral: ephemeral))
    }

    public struct Consent: Codable {
        public var region: String
        public var tcf: String?
        public var gpp: String?
        public var gppSid: String?
        public var ccpa: String?
        public var gpc: Bool?
        public var consentModeV2: [String: String]?
        public var piplConsent: Bool?
        public var piplCrossBorderConsent: Bool?
        public var coppaChildDirected: Bool?
        public var visitorAge: Int?
        public var purposeConsents: [String]?
        public var withdrawn: Bool
        public var denied: Bool

        public init(region: String = "NONE", tcf: String? = nil, gpp: String? = nil,
                    gppSid: String? = nil, ccpa: String? = nil, gpc: Bool? = nil,
                    consentModeV2: [String: String]? = nil, piplConsent: Bool? = nil,
                    piplCrossBorderConsent: Bool? = nil, coppaChildDirected: Bool? = nil,
                    visitorAge: Int? = nil, purposeConsents: [String]? = nil,
                    withdrawn: Bool = false, denied: Bool = false) {
            self.region = region
            self.tcf = tcf
            self.gpp = gpp
            self.gppSid = gppSid
            self.ccpa = ccpa
            self.gpc = gpc
            self.consentModeV2 = consentModeV2
            self.piplConsent = piplConsent
            self.piplCrossBorderConsent = piplCrossBorderConsent
            self.coppaChildDirected = coppaChildDirected
            self.visitorAge = visitorAge
            self.purposeConsents = purposeConsents
            self.withdrawn = withdrawn
            self.denied = denied
        }
    }

    public struct DeviceAttestation: Codable {
        public var kind: String
        public var token: String
        public var timestamp: Int64?
        public var app_id: String?
        public init(kind: String, token: String, timestamp: Int64? = nil, appId: String? = nil) {
            self.kind = kind
            self.token = token
            self.timestamp = timestamp
            self.app_id = appId
        }
    }

    public struct ComplianceDecision: Codable {
        public let matched_packs: [String]?
        public let matched_pack_versions: [String]?
        public let party_countries: [String]?
        public let privacy_mode: String?
        public let ad_label_required: Bool?
        public let ad_label_text: String?
        public let one_click_close_required: Bool?
        public let why_this_ad_required: Bool?
        public let why_this_ad_url: String?
        public let ai_generated: Bool?
        public let ai_disclosure_text: String?
        public let algorithm_filing_id: String?
        public let do_not_sell_link: Bool?
        public let data_residency_region: String?
        public let cross_border_consent_required: Bool?
        public let allow_http_landing_urls: Bool?

        public init(
            matched_packs: [String]? = nil,
            matched_pack_versions: [String]? = nil,
            party_countries: [String]? = nil,
            privacy_mode: String? = nil,
            ad_label_required: Bool? = nil,
            ad_label_text: String? = nil,
            one_click_close_required: Bool? = nil,
            why_this_ad_required: Bool? = nil,
            why_this_ad_url: String? = nil,
            ai_generated: Bool? = nil,
            ai_disclosure_text: String? = nil,
            algorithm_filing_id: String? = nil,
            do_not_sell_link: Bool? = nil,
            data_residency_region: String? = nil,
            cross_border_consent_required: Bool? = nil,
            allow_http_landing_urls: Bool? = nil
        ) {
            self.matched_packs = matched_packs
            self.matched_pack_versions = matched_pack_versions
            self.party_countries = party_countries
            self.privacy_mode = privacy_mode
            self.ad_label_required = ad_label_required
            self.ad_label_text = ad_label_text
            self.one_click_close_required = one_click_close_required
            self.why_this_ad_required = why_this_ad_required
            self.why_this_ad_url = why_this_ad_url
            self.ai_generated = ai_generated
            self.ai_disclosure_text = ai_disclosure_text
            self.algorithm_filing_id = algorithm_filing_id
            self.do_not_sell_link = do_not_sell_link
            self.data_residency_region = data_residency_region
            self.cross_border_consent_required = cross_border_consent_required
            self.allow_http_landing_urls = allow_http_landing_urls
        }
    }

    /// Declarative L2 layout descriptor conforming to `adsos.ad-style/v1`.
    public struct StyleLayout: Codable, Equatable {
        public let direction: String?
        public let gap: String?
        public let align: String?
        public let blocks: [String]?
        public let required_blocks: [String]?

        public init(
            direction: String? = nil,
            gap: String? = nil,
            align: String? = nil,
            blocks: [String]? = nil,
            required_blocks: [String]? = nil
        ) {
            self.direction = direction
            self.gap = gap
            self.align = align
            self.blocks = blocks
            self.required_blocks = required_blocks
        }
    }

    /// Server-delivered `adsos.ad-style/v1` L1/L2 style descriptor.
    /// Kept self-contained inside `AdsosClient` so standalone `swiftc AdsosClient.swift` builds stay zero-dependency.
    public struct StyleDescriptor: Codable, Equatable {
        public let schema_version: String?
        public let style_id: String?
        public let version: String?
        public let level: String?
        public let tokens: [String: String]?
        public let layout: StyleLayout?

        private enum CodingKeys: String, CodingKey {
            case schema_version
            case style_id
            case version
            case level
            case tokens
            case layout
        }

        private struct DynamicKey: CodingKey {
            var stringValue: String
            var intValue: Int?
            init?(stringValue: String) { self.stringValue = stringValue; self.intValue = nil }
            init?(intValue: Int) { self.stringValue = String(intValue); self.intValue = intValue }
        }

        public init(
            schema_version: String? = "adsos.ad-style/v1",
            style_id: String? = nil,
            version: String? = nil,
            level: String? = nil,
            tokens: [String: String]? = nil,
            layout: StyleLayout? = nil
        ) {
            self.schema_version = schema_version
            self.style_id = style_id
            self.version = version
            self.level = level
            self.tokens = tokens
            self.layout = layout
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            self.schema_version = try c.decodeIfPresent(String.self, forKey: .schema_version)
            self.style_id = try c.decodeIfPresent(String.self, forKey: .style_id)
            self.version = try c.decodeIfPresent(String.self, forKey: .version)
            self.level = try c.decodeIfPresent(String.self, forKey: .level)
            self.layout = try c.decodeIfPresent(StyleLayout.self, forKey: .layout)
            if c.contains(.tokens) {
                let tc = try c.nestedContainer(keyedBy: DynamicKey.self, forKey: .tokens)
                var parsed: [String: String] = [:]
                for key in tc.allKeys {
                    if let s = try? tc.decode(String.self, forKey: key) {
                        parsed[key.stringValue] = s
                    } else if let b = try? tc.decode(Bool.self, forKey: key) {
                        parsed[key.stringValue] = b ? "true" : "false"
                    } else if let i = try? tc.decode(Int.self, forKey: key) {
                        parsed[key.stringValue] = String(i)
                    } else if let d = try? tc.decode(Double.self, forKey: key) {
                        parsed[key.stringValue] = String(d)
                    }
                }
                self.tokens = parsed
            } else {
                self.tokens = nil
            }
        }
    }

    public static let complianceI18nLabels: [String: [String: String]] = [
        "zh-CN": ["adLabel": "广告", "whyThisAd": "为什么看到此广告", "doNotSell": "请勿出售个人信息", "aiLabel": "由AI生成", "reportOrMute": "举报 / 屏蔽", "feedbackSubmitted": "已提交反馈", "closeAd": "关闭"],
        "zh-TW": ["adLabel": "廣告", "whyThisAd": "為什麼看到此廣告", "doNotSell": "請勿出售個人資訊", "aiLabel": "由AI生成", "reportOrMute": "檢舉 / 屏蔽", "feedbackSubmitted": "已提交回饋", "closeAd": "關閉"],
        "en": ["adLabel": "Sponsored", "whyThisAd": "Why this ad", "doNotSell": "Do Not Sell My Info", "aiLabel": "AI-generated", "reportOrMute": "Report / Mute", "feedbackSubmitted": "Feedback submitted", "closeAd": "Close"],
        "ja": ["adLabel": "広告", "whyThisAd": "この広告について", "doNotSell": "個人情報の販売を拒否", "aiLabel": "AI生成", "reportOrMute": "報告 / 非表示", "feedbackSubmitted": "送信しました", "closeAd": "閉じる"],
        "ko": ["adLabel": "광고", "whyThisAd": "이 광고 정보", "doNotSell": "개인정보 판매 거부", "aiLabel": "AI 생성", "reportOrMute": "신고 / 숨기기", "feedbackSubmitted": "제출됨", "closeAd": "닫기"],
        "es": ["adLabel": "Publicidad", "whyThisAd": "Por qué este anuncio", "doNotSell": "No vender mi información", "aiLabel": "Generado por IA", "reportOrMute": "Reportar / Silenciar", "feedbackSubmitted": "Enviado", "closeAd": "Cerrar"],
        "pt": ["adLabel": "Publicidade", "whyThisAd": "Por que este anúncio", "doNotSell": "Não vender minhas informações", "aiLabel": "Gerado por IA", "reportOrMute": "Denunciar / Silenciar", "feedbackSubmitted": "Enviado", "closeAd": "Fechar"],
        "ru": ["adLabel": "Реклама", "whyThisAd": "Почему эта реклама", "doNotSell": "Не продавать данные", "aiLabel": "Создано ИИ", "reportOrMute": "Пожаловаться / Скрыть", "feedbackSubmitted": "Отправлено", "closeAd": "Закрыть"],
        "de": ["adLabel": "Anzeige", "whyThisAd": "Warum diese Anzeige", "doNotSell": "Daten nicht verkaufen", "aiLabel": "KI-generiert", "reportOrMute": "Melden / Stummschalten", "feedbackSubmitted": "Gesendet", "closeAd": "Schließen"],
        "fr": ["adLabel": "Publicité", "whyThisAd": "Pourquoi cette publicité", "doNotSell": "Ne pas vendre mes infos", "aiLabel": "Généré par IA", "reportOrMute": "Signaler / Masquer", "feedbackSubmitted": "Envoyé", "closeAd": "Fermer"],
    ]

    public struct AdInput {
        public var brandId: String?
        public var siteId: String
        public var zoneId: String
        public var publisherId: String?
        public var deviceType: String
        public var language: String?
        public var width: Int?
        public var height: Int?
        public var geoCountry: String?
        public var attestation: DeviceAttestation?
        public var consent: Consent
        public var keywords: [String]?
        public var userKey: String?
        public var sessionId: String?
        public var mobileSignals: AdsosDeviceIntegrity.MobileSignals?
        public var appId: String?

        public init(brandId: String? = nil, siteId: String, zoneId: String, publisherId: String? = nil,
                    deviceType: String = "mobile", language: String? = nil, width: Int? = nil,
                    height: Int? = nil, geoCountry: String? = nil, attestation: DeviceAttestation? = nil,
                    consent: Consent = Consent(),
                    keywords: [String]? = nil, userKey: String? = nil, sessionId: String? = nil,
                    mobileSignals: AdsosDeviceIntegrity.MobileSignals? = nil,
                    appId: String? = nil) {
            self.brandId = brandId
            self.siteId = siteId
            self.zoneId = zoneId
            self.publisherId = publisherId
            self.deviceType = deviceType
            self.language = language
            self.width = width
            self.height = height
            self.geoCountry = geoCountry
            self.attestation = attestation
            self.consent = consent
            self.keywords = keywords
            self.userKey = userKey
            self.sessionId = sessionId
            self.mobileSignals = mobileSignals
            self.appId = appId
        }
    }

    /// Publisher-configured zone UI harmony & runtime controls synced from Publisher Console.
    public struct ZoneControls: Codable, Equatable {
        public let themeMode: String?
        public let bgColor: String?
        public let textColor: String?
        public let accentColor: String?
        public let borderRadiusPx: Int?
        public let fontFamily: String?
        public let autoRefreshSec: Int?
        public let lazyLoadMarginPx: Int?
        public let maxAdsPerPage: Int?
        public let closeable: Bool?
        public let closeDelaySec: Int?
        public let videoStartMuted: Bool?
        public let responsiveScale: Bool?
        public let appNativeRequireViewport1px: Bool?
        public let vastExternalCpmTrigger: String?
        public let gamAdUnit: String?

        public init(
            themeMode: String? = nil,
            bgColor: String? = nil,
            textColor: String? = nil,
            accentColor: String? = nil,
            borderRadiusPx: Int? = nil,
            fontFamily: String? = nil,
            autoRefreshSec: Int? = nil,
            lazyLoadMarginPx: Int? = nil,
            maxAdsPerPage: Int? = nil,
            closeable: Bool? = nil,
            closeDelaySec: Int? = nil,
            videoStartMuted: Bool? = nil,
            responsiveScale: Bool? = nil,
            appNativeRequireViewport1px: Bool? = nil,
            vastExternalCpmTrigger: String? = nil,
            gamAdUnit: String? = nil
        ) {
            self.themeMode = themeMode
            self.bgColor = bgColor
            self.textColor = textColor
            self.accentColor = accentColor
            self.borderRadiusPx = borderRadiusPx
            self.fontFamily = fontFamily
            self.autoRefreshSec = autoRefreshSec
            self.lazyLoadMarginPx = lazyLoadMarginPx
            self.maxAdsPerPage = maxAdsPerPage
            self.closeable = closeable
            self.closeDelaySec = closeDelaySec
            self.videoStartMuted = videoStartMuted
            self.responsiveScale = responsiveScale
            self.appNativeRequireViewport1px = appNativeRequireViewport1px
            self.vastExternalCpmTrigger = vastExternalCpmTrigger
            self.gamAdUnit = gamAdUnit
        }

        private enum CodingKeys: String, CodingKey {
            case themeMode, theme_mode
            case bgColor, bg_color
            case textColor, text_color
            case accentColor, accent_color
            case borderRadiusPx, border_radius_px
            case fontFamily, font_family
            case autoRefreshSec, auto_refresh_sec
            case lazyLoadMarginPx, lazy_load_margin_px
            case maxAdsPerPage, max_ads_per_page
            case closeable
            case closeDelaySec, close_delay_sec
            case videoStartMuted, video_start_muted
            case responsiveScale, responsive_scale
            case appNativeRequireViewport1px, app_native_require_viewport_1px_before_imp, app_native_require_viewport_1px
            case vastExternalCpmTrigger, vast_external_cpm_trigger
            case gamAdUnit, gam_ad_unit
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            themeMode = try c.decodeIfPresent(String.self, forKey: .themeMode) ?? c.decodeIfPresent(String.self, forKey: .theme_mode)
            bgColor = try c.decodeIfPresent(String.self, forKey: .bgColor) ?? c.decodeIfPresent(String.self, forKey: .bg_color)
            textColor = try c.decodeIfPresent(String.self, forKey: .textColor) ?? c.decodeIfPresent(String.self, forKey: .text_color)
            accentColor = try c.decodeIfPresent(String.self, forKey: .accentColor) ?? c.decodeIfPresent(String.self, forKey: .accent_color)
            borderRadiusPx = try c.decodeIfPresent(Int.self, forKey: .borderRadiusPx) ?? c.decodeIfPresent(Int.self, forKey: .border_radius_px)
            fontFamily = try c.decodeIfPresent(String.self, forKey: .fontFamily) ?? c.decodeIfPresent(String.self, forKey: .font_family)
            autoRefreshSec = try c.decodeIfPresent(Int.self, forKey: .autoRefreshSec) ?? c.decodeIfPresent(Int.self, forKey: .auto_refresh_sec)
            lazyLoadMarginPx = try c.decodeIfPresent(Int.self, forKey: .lazyLoadMarginPx) ?? c.decodeIfPresent(Int.self, forKey: .lazy_load_margin_px)
            maxAdsPerPage = try c.decodeIfPresent(Int.self, forKey: .maxAdsPerPage) ?? c.decodeIfPresent(Int.self, forKey: .max_ads_per_page)
            closeable = try c.decodeIfPresent(Bool.self, forKey: .closeable)
            closeDelaySec = try c.decodeIfPresent(Int.self, forKey: .closeDelaySec) ?? c.decodeIfPresent(Int.self, forKey: .close_delay_sec)
            videoStartMuted = try c.decodeIfPresent(Bool.self, forKey: .videoStartMuted) ?? c.decodeIfPresent(Bool.self, forKey: .video_start_muted)
            responsiveScale = try c.decodeIfPresent(Bool.self, forKey: .responsiveScale) ?? c.decodeIfPresent(Bool.self, forKey: .responsive_scale)
            appNativeRequireViewport1px = try c.decodeIfPresent(Bool.self, forKey: .appNativeRequireViewport1px)
                ?? c.decodeIfPresent(Bool.self, forKey: .app_native_require_viewport_1px_before_imp)
                ?? c.decodeIfPresent(Bool.self, forKey: .app_native_require_viewport_1px)
            vastExternalCpmTrigger = try c.decodeIfPresent(String.self, forKey: .vastExternalCpmTrigger) ?? c.decodeIfPresent(String.self, forKey: .vast_external_cpm_trigger)
            gamAdUnit = try c.decodeIfPresent(String.self, forKey: .gamAdUnit) ?? c.decodeIfPresent(String.self, forKey: .gam_ad_unit)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encodeIfPresent(themeMode, forKey: .themeMode)
            try c.encodeIfPresent(bgColor, forKey: .bgColor)
            try c.encodeIfPresent(textColor, forKey: .textColor)
            try c.encodeIfPresent(accentColor, forKey: .accentColor)
            try c.encodeIfPresent(borderRadiusPx, forKey: .borderRadiusPx)
            try c.encodeIfPresent(fontFamily, forKey: .fontFamily)
            try c.encodeIfPresent(autoRefreshSec, forKey: .autoRefreshSec)
            try c.encodeIfPresent(lazyLoadMarginPx, forKey: .lazyLoadMarginPx)
            try c.encodeIfPresent(maxAdsPerPage, forKey: .maxAdsPerPage)
            try c.encodeIfPresent(closeable, forKey: .closeable)
            try c.encodeIfPresent(closeDelaySec, forKey: .closeDelaySec)
            try c.encodeIfPresent(videoStartMuted, forKey: .videoStartMuted)
            try c.encodeIfPresent(responsiveScale, forKey: .responsiveScale)
            try c.encodeIfPresent(appNativeRequireViewport1px, forKey: .appNativeRequireViewport1px)
            try c.encodeIfPresent(vastExternalCpmTrigger, forKey: .vastExternalCpmTrigger)
            try c.encodeIfPresent(gamAdUnit, forKey: .gamAdUnit)
        }
    }

    /// Advertiser rewarded policy metadata emitted on rewarded decisions.
    public struct RewardPolicy: Codable, Equatable {
        public let rewardItem: String
        public let rewardAmount: Int
        public let verifyMode: String?

        public init(rewardItem: String = "Reward", rewardAmount: Int = 1, verifyMode: String? = nil) {
            self.rewardItem = rewardItem
            self.rewardAmount = rewardAmount
            self.verifyMode = verifyMode
        }

        private enum CodingKeys: String, CodingKey {
            case rewardItem, reward_item
            case rewardAmount, reward_amount
            case verifyMode, verify_mode
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            let item = (try c.decodeIfPresent(String.self, forKey: .rewardItem) ?? c.decodeIfPresent(String.self, forKey: .reward_item) ?? "Reward")
                .trimmingCharacters(in: .whitespacesAndNewlines)
            let amount = try c.decodeIfPresent(Int.self, forKey: .rewardAmount) ?? c.decodeIfPresent(Int.self, forKey: .reward_amount) ?? 1
            self.rewardItem = item.isEmpty ? "Reward" : item
            self.rewardAmount = amount > 0 ? amount : 1
            self.verifyMode = try c.decodeIfPresent(String.self, forKey: .verifyMode) ?? c.decodeIfPresent(String.self, forKey: .verify_mode)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(rewardItem, forKey: .rewardItem)
            try c.encode(rewardAmount, forKey: .rewardAmount)
            try c.encodeIfPresent(verifyMode, forKey: .verifyMode)
        }
    }

    /// Advertiser DPA SKU product item.
    public struct ProductItem: Codable, Equatable {
        public let skuId: String
        public let title: String
        public let imageUrl: String?
        public let price: String?
        public let originalPrice: String?
        public let discountText: String?
        public let landingUrl: String?
        public let availability: String?

        public init(
            skuId: String = "",
            title: String = "",
            imageUrl: String? = nil,
            price: String? = nil,
            originalPrice: String? = nil,
            discountText: String? = nil,
            landingUrl: String? = nil,
            availability: String? = nil
        ) {
            self.skuId = skuId
            self.title = title
            self.imageUrl = imageUrl
            self.price = price
            self.originalPrice = originalPrice
            self.discountText = discountText
            self.landingUrl = landingUrl
            self.availability = availability
        }

        private enum CodingKeys: String, CodingKey {
            case skuId, sku_id
            case title
            case imageUrl, image_url
            case price
            case originalPrice, original_price
            case discountText, discount_text
            case landingUrl, landing_url
            case availability
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            self.skuId = try c.decodeIfPresent(String.self, forKey: .skuId) ?? c.decodeIfPresent(String.self, forKey: .sku_id) ?? ""
            self.title = try c.decodeIfPresent(String.self, forKey: .title) ?? ""
            self.imageUrl = try c.decodeIfPresent(String.self, forKey: .imageUrl) ?? c.decodeIfPresent(String.self, forKey: .image_url)
            self.price = try c.decodeIfPresent(String.self, forKey: .price)
            self.originalPrice = try c.decodeIfPresent(String.self, forKey: .originalPrice) ?? c.decodeIfPresent(String.self, forKey: .original_price)
            self.discountText = try c.decodeIfPresent(String.self, forKey: .discountText) ?? c.decodeIfPresent(String.self, forKey: .discount_text)
            self.landingUrl = try c.decodeIfPresent(String.self, forKey: .landingUrl) ?? c.decodeIfPresent(String.self, forKey: .landing_url)
            self.availability = try c.decodeIfPresent(String.self, forKey: .availability)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(skuId, forKey: .skuId)
            try c.encode(title, forKey: .title)
            try c.encodeIfPresent(imageUrl, forKey: .imageUrl)
            try c.encodeIfPresent(price, forKey: .price)
            try c.encodeIfPresent(originalPrice, forKey: .originalPrice)
            try c.encodeIfPresent(discountText, forKey: .discountText)
            try c.encodeIfPresent(landingUrl, forKey: .landingUrl)
            try c.encodeIfPresent(availability, forKey: .availability)
        }
    }

    public struct Decision: Codable {
        public let requestId: String?
        public let auctionId: String?
        public let campaignId: String
        public let creativeId: String
        public let billingModel: String?
        public let format: String?
        public let kind: String?
        public let html: String?
        public let imageUrl: String?
        public let videoUrl: String?
        public let bundleUrl: String?
        public let trackers: Trackers
        public let landingUrl: String?
        public let deepLinkUrl: String?
        public let clickId: String?
        public let resolvedLandingUrl: String?
        public let resolvedDeepLinkUrl: String?
        public let clickRedirectUrl: String?
        public let clickNavigationMode: String?
        public let viewAnchorToken: String?
        public let compliance: ComplianceDecision?
        public let title: String?
        public let body: String?
        public let cta: String?
        public let sponsor: String?
        public let iconUrl: String?
        public let style: StyleDescriptor?
        public let zoneControls: ZoneControls?
        public let rewardPolicy: RewardPolicy?
        public let promoCode: String?
        public let products: [ProductItem]?
        public let hideAfterClickSec: Int?
        public let width: Int?
        public let height: Int?

        public struct Trackers: Codable {
            public let impression: String
            public let viewability: String
            public let click: String

            public init(impression: String, viewability: String, click: String) {
                self.impression = impression
                self.viewability = viewability
                self.click = click
            }
        }

        public init(requestId: String? = nil, auctionId: String? = nil, campaignId: String,
                    creativeId: String, billingModel: String? = nil, format: String? = nil,
                    kind: String? = nil, html: String? = nil, imageUrl: String? = nil,
                    videoUrl: String? = nil, bundleUrl: String? = nil, trackers: Trackers,
                    landingUrl: String? = nil, deepLinkUrl: String? = nil,
                    clickId: String? = nil, resolvedLandingUrl: String? = nil,
                    resolvedDeepLinkUrl: String? = nil, clickRedirectUrl: String? = nil,
                    clickNavigationMode: String? = nil, viewAnchorToken: String? = nil,
                    compliance: ComplianceDecision? = nil, title: String? = nil,
                    body: String? = nil, cta: String? = nil, sponsor: String? = nil,
                    iconUrl: String? = nil, style: StyleDescriptor? = nil,
                    zoneControls: ZoneControls? = nil, rewardPolicy: RewardPolicy? = nil,
                    promoCode: String? = nil, products: [ProductItem]? = nil,
                    hideAfterClickSec: Int? = nil,
                    width: Int? = nil, height: Int? = nil) {
            self.requestId = requestId
            self.auctionId = auctionId
            self.campaignId = campaignId
            self.creativeId = creativeId
            self.billingModel = billingModel
            self.format = format
            self.kind = kind
            self.html = html
            self.imageUrl = imageUrl
            self.videoUrl = videoUrl
            self.bundleUrl = bundleUrl
            self.trackers = trackers
            self.landingUrl = landingUrl
            self.deepLinkUrl = deepLinkUrl
            self.clickId = clickId
            self.resolvedLandingUrl = resolvedLandingUrl
            self.resolvedDeepLinkUrl = resolvedDeepLinkUrl
            self.clickRedirectUrl = clickRedirectUrl
            self.clickNavigationMode = clickNavigationMode
            self.viewAnchorToken = viewAnchorToken
            self.compliance = compliance
            self.title = title
            self.body = body
            self.cta = cta
            self.sponsor = sponsor
            self.iconUrl = iconUrl
            self.style = style
            self.zoneControls = zoneControls
            self.rewardPolicy = rewardPolicy
            self.promoCode = promoCode
            self.products = products
            self.hideAfterClickSec = hideAfterClickSec
            self.width = width
            self.height = height
        }
    }

    public struct DualTrackClickResolution {
        public let mode: String
        public let url: URL
        public let shouldPostAsyncClick: Bool
        public let clickId: String
    }

    public struct BatchTrackResult {
        public let status: Int
        public let viewAnchorSig: String
        public let firstViewableAt: String
    }

    public enum AdResult {
        case filled(Decision)
        case passback(html: String, width: Int, height: Int, reason: String)
        case noFill
    }

    private let endpoint: URL
    private let brandId: String
    private let session: URLSession
    private var isForeground: Bool = true
    private let rewardClaimLock = NSLock()
    private var claimedRewardRequests = Set<String>()
    private let cryptoLock = NSLock()
    private var _appCryptoConfig: AdsosCryptoEnvelope.AppCryptoConfig?
    private var _clockOffsetMs: Int64 = 0

    public var appId: String
    public var sdkVersion: String
    public var pinnedManifestRootPubB64u: String?
    public var deviceIntegrityCollector: (() -> AdsosDeviceIntegrity.MobileSignals)?
    public var appAttestManager: AdsosAppAttestManager?
    public var nowMsProvider: () -> Int64 = { Int64(Date().timeIntervalSince1970 * 1000) }

    public init(
        endpoint: URL,
        brandId: String = "",
        session: URLSession? = nil,
        appId: String = "",
        sdkVersion: String = "ios/4.2.0",
        pinnedManifestRootPubB64u: String? = nil
    ) throws {
        guard Self.isSecurePlatformURL(endpoint) else {
            throw AdsosError.insecureEndpoint(
                "AdsOS platform endpoint requires https:// (loopback http:// allowed only for localhost tests): \(endpoint.absoluteString)"
            )
        }
        self.endpoint = endpoint
        self.brandId = brandId.trimmingCharacters(in: .whitespacesAndNewlines)
        self.session = session ?? Self.makeDefaultSecureSession()
        self.appId = appId.trimmingCharacters(in: .whitespacesAndNewlines)
        self.sdkVersion = sdkVersion
        self.pinnedManifestRootPubB64u = pinnedManifestRootPubB64u
    }

    @discardableResult
    public func setAppCryptoConfig(_ config: AdsosCryptoEnvelope.AppCryptoConfig?, verifyManifest: Bool = true) -> Bool {
        if let cfg = config, verifyManifest, let pinned = pinnedManifestRootPubB64u?.trimmingCharacters(in: .whitespacesAndNewlines), !pinned.isEmpty {
            guard let pubRaw = try? AdsosCryptoEnvelope.base64UrlDecode(pinned),
                  AdsosCryptoEnvelope.verifyKeyManifest(cfg, pinnedRootPubRaw: pubRaw) else {
                return false
            }
        }
        cryptoLock.lock()
        _appCryptoConfig = config
        cryptoLock.unlock()
        return true
    }

    public func getAppCryptoConfig() -> AdsosCryptoEnvelope.AppCryptoConfig? {
        cryptoLock.lock()
        defer { cryptoLock.unlock() }
        return _appCryptoConfig
    }

    public func getClockOffsetMs() -> Int64 {
        cryptoLock.lock()
        defer { cryptoLock.unlock() }
        return _clockOffsetMs
    }

    public func fetchSdkConfig(siteId: String = "", zoneId: String = "", overrideBrandId: String? = nil) async throws -> [String: Any]? {
        let effectiveBrand = resolveEffectiveBrand(overrideBrandId)
        var comp = URLComponents(url: endpoint.appendingPathComponent("/v1/sdk/config"), resolvingAgainstBaseURL: false)
        var items = [URLQueryItem(name: "platform", value: "ios")]
        if !effectiveBrand.isEmpty { items.append(URLQueryItem(name: "brand_id", value: effectiveBrand)) }
        if !siteId.isEmpty { items.append(URLQueryItem(name: "site_id", value: siteId)) }
        if !zoneId.isEmpty { items.append(URLQueryItem(name: "zone_id", value: zoneId)) }
        comp?.queryItems = items
        guard let url = comp?.url else { return nil }
        var req = URLRequest(url: url)
        req.httpMethod = "GET"
        req.setValue("application/json", forHTTPHeaderField: "Accept")
        if !effectiveBrand.isEmpty {
            req.setValue(effectiveBrand, forHTTPHeaderField: "X-AdsOS-Brand-ID")
        }
        let (data, response) = try await session.data(for: req)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard (200..<300).contains(status),
              let root = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else {
            return nil
        }
        if let cryptoDict = root["app_crypto"], JSONSerialization.isValidJSONObject(cryptoDict),
           let cryptoData = try? JSONSerialization.data(withJSONObject: cryptoDict),
           let parsedCfg = try? JSONDecoder().decode(AdsosCryptoEnvelope.AppCryptoConfig.self, from: cryptoData) {
            _ = setAppCryptoConfig(parsedCfg, verifyManifest: true)
        } else {
            _ = setAppCryptoConfig(nil, verifyManifest: false)
        }
        return root
    }

    private func postProtectedData(
        path: String,
        plaintextData: Data,
        zoneId: String = "",
        overrideBrandId: String? = nil,
        appIdOverride: String? = nil,
        allowRetry: Bool = true
    ) async throws -> (Data, Int) {
        let effectiveBrand = resolveEffectiveBrand(overrideBrandId)
        let effectiveAppId = (appIdOverride?.isEmpty == false ? appIdOverride! : appId).trimmingCharacters(in: .whitespacesAndNewlines)
        let cfg = getAppCryptoConfig()
        let activeKey = (cfg?.isEnabled == true) ? cfg?.activeKey() : nil

        var req = URLRequest(url: endpoint.appendingPathComponent(path))
        req.httpMethod = "POST"
        req.setValue("no-store", forHTTPHeaderField: "Cache-Control")
        if !effectiveBrand.isEmpty {
            req.setValue(effectiveBrand, forHTTPHeaderField: "X-AdsOS-Brand-ID")
        }

        var sealed: AdsosCryptoEnvelope.SealedRequest?
        if let key = activeKey {
            let tsMs = nowMsProvider() + getClockOffsetMs()
            let s = try AdsosCryptoEnvelope.sealRequest(
                plaintext: plaintextData,
                serverPubB64u: key.pub,
                kid: key.kid,
                alg: key.alg,
                brandId: effectiveBrand,
                appId: effectiveAppId,
                zoneId: zoneId,
                sdkVer: sdkVersion,
                httpMethod: "POST",
                httpPath: path,
                tsMs: tsMs
            )
            sealed = s
            req.setValue(AdsosCryptoEnvelope.mediaType, forHTTPHeaderField: "Content-Type")
            req.setValue(AdsosCryptoEnvelope.mediaType, forHTTPHeaderField: "Accept")
            req.httpBody = try JSONEncoder().encode(s.envelope)
        } else {
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
            req.httpBody = plaintextData
        }

        defer { sealed?.session.zeroize() }

        let (data, response) = try await session.data(for: req)
        let httpResp = response as? HTTPURLResponse
        let status = httpResp?.statusCode ?? 0
        let respCT = (httpResp?.value(forHTTPHeaderField: "Content-Type") ?? "").lowercased()

        if let activeSealed = sealed, allowRetry, status == 401 {
            let errObj = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
            let errCode = (errObj?["error"] as? String) ?? ""
            if errCode == "app_crypto_clock_skew",
               let srvMsStr = httpResp?.value(forHTTPHeaderField: AdsosCryptoEnvelope.headerServerTimeMs),
               let srvMs = Int64(srvMsStr.trimmingCharacters(in: .whitespacesAndNewlines)) {
                cryptoLock.lock()
                _clockOffsetMs = srvMs - nowMsProvider()
                cryptoLock.unlock()
                activeSealed.session.zeroize()
                return try await postProtectedData(
                    path: path,
                    plaintextData: plaintextData,
                    zoneId: zoneId,
                    overrideBrandId: overrideBrandId,
                    appIdOverride: appIdOverride,
                    allowRetry: false
                )
            }
        }
        if let activeSealed = sealed, allowRetry, status == 409 {
            let errObj = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
            if (errObj?["error"] as? String) == "app_crypto_key_expired" {
                activeSealed.session.zeroize()
                _ = try? await fetchSdkConfig(zoneId: zoneId, overrideBrandId: overrideBrandId)
                return try await postProtectedData(
                    path: path,
                    plaintextData: plaintextData,
                    zoneId: zoneId,
                    overrideBrandId: overrideBrandId,
                    appIdOverride: appIdOverride,
                    allowRetry: false
                )
            }
        }

        if let activeSealed = sealed, !data.isEmpty, respCT.contains(AdsosCryptoEnvelope.mediaType) {
            let respEnv = try JSONDecoder().decode(AdsosCryptoEnvelope.ResponseWireEnvelope.self, from: data)
            let decrypted = try AdsosCryptoEnvelope.openResponse(respEnv, session: activeSealed.session, httpStatus: status)
            return (decrypted, status)
        }
        return (data, status)
    }

    public func onForeground() { isForeground = true }
    public func onBackground() { isForeground = false }

    private func resolveEffectiveBrand(_ overrideBrand: String? = nil) -> String {
        let cand = (overrideBrand ?? brandId).trimmingCharacters(in: .whitespacesAndNewlines)
        return cand
    }

    public static func sanitizePassbackHTML(_ html: String) -> String {
        var out = html
        for _ in 0..<8 {
            var next = out.replacingOccurrences(of: "(?is)<script\\b[^>]*>[\\s\\S]*?</script\\s*>", with: "", options: .regularExpression)
            next = next.replacingOccurrences(of: "(?i)</?script\\b[^>]*>", with: "", options: .regularExpression)
            next = next.replacingOccurrences(of: "(?i)(?:[\\s/]+)on[a-z0-9_-]*\\s*=\\s*(\"[^\"]*\"|'[^']*'|[^\\s>]+)", with: "", options: .regularExpression)
            next = next.replacingOccurrences(of: "(?i)([\"'])on[a-z0-9_-]*\\s*=\\s*(\"[^\"]*\"|'[^']*'|[^\\s>]+)", with: "$1", options: .regularExpression)
            next = next.replacingOccurrences(of: "(?i)(?:javascript|vbscript|data)\\s*:", with: "about:blank#", options: .regularExpression)
            if next == out { break }
            out = next
        }
        return out
    }

    public func requestAd(_ input: AdInput) async throws -> AdResult {
        let now = nowMsProvider()
        let requestId = "ios_\(String(now, radix: 36))_\(UUID().uuidString.prefix(8))"
        let effectiveBrand = resolveEffectiveBrand(input.brandId)
        let effectiveAppId = (input.appId?.isEmpty == false ? input.appId! : (input.attestation?.app_id?.isEmpty == false ? input.attestation!.app_id! : appId))
            .trimmingCharacters(in: .whitespacesAndNewlines)
        let resolvedMobile = input.mobileSignals ?? deviceIntegrityCollector?()

        struct Device: Codable { let type: String; var os: String = "ios"; var language: String?; var width: Int?; var height: Int?; var attestation: DeviceAttestation? }
        struct Geo: Codable { var country: String? }
        struct Body: Codable {
            let requestId: String
            let brand_id: String?
            let app_id: String?
            let siteId: String
            let zoneId: String
            var publisherId: String?
            var userKey: String?
            var sessionId: String?
            let device: Device
            let mobile_signals: AdsosDeviceIntegrity.MobileSignals?
            let geo: Geo
            let consent: Consent
            var keywords: [String]?
        }
        let body = Body(requestId: requestId, brand_id: effectiveBrand.isEmpty ? nil : effectiveBrand,
                        app_id: effectiveAppId.isEmpty ? nil : effectiveAppId,
                        siteId: input.siteId, zoneId: input.zoneId,
                        publisherId: input.publisherId, userKey: input.userKey, sessionId: input.sessionId,
                        device: Device(type: input.deviceType, language: input.language, width: input.width, height: input.height, attestation: input.attestation),
                        mobile_signals: resolvedMobile,
                        geo: Geo(country: input.geoCountry), consent: input.consent, keywords: input.keywords)

        let bodyData = try JSONEncoder().encode(body)
        let (data, status) = try await postProtectedData(
            path: "/v1/ad/request",
            plaintextData: bodyData,
            zoneId: input.zoneId,
            overrideBrandId: effectiveBrand,
            appIdOverride: effectiveAppId
        )
        if status == 204 { return .noFill }
        guard status == 200 else { throw URLError(.badServerResponse) }

        if let rawObj = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] {
            let decObj = rawObj["decision"] as? [String: Any]
            let isPassback = (rawObj["passback"] as? Bool == true) ||
                             (decObj?["passback"] as? Bool == true)
            let pbHtml = (rawObj["passback_html"] as? String) ??
                         (decObj?["passbackHtml"] as? String) ??
                         (decObj?["passback_html"] as? String) ?? ""
            let isFillFalse = (rawObj["fill"] as? Bool == false) || (decObj?["fill"] as? Bool == false)
            if isPassback || (isFillFalse && !pbHtml.isEmpty) {
                let w = (decObj?["width"] as? Int) ?? input.width ?? 300
                let h = (decObj?["height"] as? Int) ?? input.height ?? 250
                let reason = (rawObj["reason"] as? String) ?? (decObj?["reason"] as? String) ?? "no_fill"
                return .passback(html: Self.sanitizePassbackHTML(pbHtml), width: w, height: h, reason: reason)
            }
        }

        struct Wrapper: Codable { let decision: Decision? }
        let wrapper = try JSONDecoder().decode(Wrapper.self, from: data)
        guard let decision = wrapper.decision else { throw URLError(.cannotDecodeContentData) }
        return .filled(decision)
    }

    public func postEventsBatchWithResult(_ events: [[String: Any]]) async throws -> BatchTrackResult {
        let bodyData = try JSONSerialization.data(withJSONObject: ["events": events])
        let (data, status) = try await postProtectedData(
            path: "/v1/events/batch",
            plaintextData: bodyData
        )
        var anchorSig = ""
        var firstAt = ""
        if let obj = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] {
            if let results = obj["results"] as? [[String: Any]], let first = results.first {
                anchorSig = (first["view_anchor_sig"] as? String) ?? ""
                firstAt = (first["first_viewable_at"] as? String) ?? ""
            } else {
                anchorSig = (obj["view_anchor_sig"] as? String) ?? ""
                firstAt = (obj["first_viewable_at"] as? String) ?? ""
            }
        }
        return BatchTrackResult(status: status, viewAnchorSig: anchorSig, firstViewableAt: firstAt)
    }

    public func postEventsBatch(_ events: [[String: Any]]) async throws -> Int {
        return try await postEventsBatchWithResult(events).status
    }

    public struct VmapAdBreak: Equatable {
        public let breakId: String
        public let timeOffset: String
        public let breakType: String
        public let adTagUri: String

        public init(breakId: String, timeOffset: String, breakType: String, adTagUri: String) {
            self.breakId = breakId
            self.timeOffset = timeOffset
            self.breakType = breakType
            self.adTagUri = adTagUri
        }
    }

    public func vmapURL(siteId: String, zoneId: String) -> URL? {
        var comp = URLComponents(url: endpoint.appendingPathComponent("/v1/vmap"), resolvingAgainstBaseURL: false)
        var items = [
            URLQueryItem(name: "site", value: siteId),
            URLQueryItem(name: "zone", value: zoneId),
        ]
        let effectiveBrand = resolveEffectiveBrand()
        if !effectiveBrand.isEmpty {
            items.append(URLQueryItem(name: "brand_id", value: effectiveBrand))
        }
        comp?.queryItems = items
        return comp?.url
    }

    public func parseVmapAdBreaks(_ xml: String) -> [VmapAdBreak] {
        var results: [VmapAdBreak] = []
        guard let breakRe = try? NSRegularExpression(
            pattern: "<(?:vmap:)?AdBreak\\b([^>]*)>([\\s\\S]*?)</(?:vmap:)?AdBreak>",
            options: [.caseInsensitive]
        ), let tagRe = try? NSRegularExpression(
            pattern: "<(?:vmap:)?AdTagURI\\b[^>]*>(?:\\s*<!\\[CDATA\\[([\\s\\S]*?)\\]\\]>\\s*|([\\s\\S]*?))</(?:vmap:)?AdTagURI>",
            options: [.caseInsensitive]
        ) else {
            return results
        }
        let ns = xml as NSString
        func extractAttr(_ attrs: String, _ name: String) -> String {
            guard let re = try? NSRegularExpression(pattern: "\(name)\\s*=\\s*\"([^\"]*)\"", options: [.caseInsensitive]) else {
                return ""
            }
            let aNs = attrs as NSString
            guard let m = re.firstMatch(in: attrs, range: NSRange(location: 0, length: aNs.length)), m.numberOfRanges > 1 else {
                return ""
            }
            return aNs.substring(with: m.range(at: 1))
        }
        for m in breakRe.matches(in: xml, range: NSRange(location: 0, length: ns.length)) {
            let attrs = ns.substring(with: m.range(at: 1))
            let body = ns.substring(with: m.range(at: 2))
            let bNs = body as NSString
            guard let tm = tagRe.firstMatch(in: body, range: NSRange(location: 0, length: bNs.length)) else { continue }
            var uri = ""
            if tm.range(at: 1).location != NSNotFound {
                uri = bNs.substring(with: tm.range(at: 1))
            } else if tm.range(at: 2).location != NSNotFound {
                uri = bNs.substring(with: tm.range(at: 2))
            }
            uri = uri.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !uri.isEmpty else { continue }
            let bid = extractAttr(attrs, "breakId")
            let off = extractAttr(attrs, "timeOffset")
            let btype = extractAttr(attrs, "breakType")
            results.append(VmapAdBreak(
                breakId: bid.isEmpty ? "break_\(results.count + 1)" : bid,
                timeOffset: off.isEmpty ? "start" : off,
                breakType: btype.isEmpty ? "linear" : btype,
                adTagUri: uri
            ))
        }
        return results
    }

    public func vastURL(siteId: String, zoneId: String, placement: String = "in_stream") -> URL? {
        var comp = URLComponents(url: endpoint.appendingPathComponent("/v1/vast"), resolvingAgainstBaseURL: false)
        var items = [
            URLQueryItem(name: "site", value: siteId),
            URLQueryItem(name: "zone", value: zoneId),
            URLQueryItem(name: "placement", value: placement),
        ]
        let effectiveBrand = resolveEffectiveBrand()
        if !effectiveBrand.isEmpty {
            items.append(URLQueryItem(name: "brand_id", value: effectiveBrand))
        }
        comp?.queryItems = items
        return comp?.url
    }

    public func parseProof(_ trackerURL: String) -> (rid: String, exp: String, sig: String) {
        guard let comp = URLComponents(string: trackerURL), let items = comp.queryItems else {
            return ("", "", "")
        }
        let lookup = Dictionary(uniqueKeysWithValues: items.map { ($0.name, $0.value ?? "") })
        return (lookup["rid"] ?? "", lookup["exp"] ?? "", lookup["sig"] ?? "")
    }

    public func trackImpressionWithAnchor(_ decision: Decision, rendered: Bool = true) async throws -> BatchTrackResult {
        let proof = parseProof(decision.trackers.impression)
        return try await postEventsBatchWithResult([[
            "request_id": proof.rid,
            "event_type": "impression",
            "exp": proof.exp,
            "sig": proof.sig,
            "rendered": rendered,
        ]])
    }

    public func trackImpression(_ decision: Decision, rendered: Bool = true) async throws -> Int {
        return try await trackImpressionWithAnchor(decision, rendered: rendered).status
    }

    public func trackViewabilityWithAnchor(
        _ decision: Decision,
        visibleRatioBps: Int,
        continuousVisibleMs: Int,
        pageVisible: Bool? = nil,
        viewAnchorSig: String? = nil,
        firstViewableAt: String? = nil
    ) async throws -> BatchTrackResult {
        let proof = parseProof(decision.trackers.viewability)
        let effectiveAnchor = (viewAnchorSig?.isEmpty == false ? viewAnchorSig : decision.viewAnchorToken) ?? ""
        var ev: [String: Any] = [
            "request_id": proof.rid,
            "event_type": "viewability",
            "exp": proof.exp,
            "sig": proof.sig,
            "visible_ratio_bps": visibleRatioBps,
            "continuous_visible_ms": continuousVisibleMs,
            "page_visible": pageVisible ?? isForeground,
            "occluded": false,
        ]
        if !effectiveAnchor.isEmpty { ev["view_anchor_sig"] = effectiveAnchor }
        if let firstAt = firstViewableAt, !firstAt.isEmpty { ev["first_viewable_at"] = firstAt }
        return try await postEventsBatchWithResult([ev])
    }

    public func trackViewability(
        _ decision: Decision,
        visibleRatioBps: Int,
        continuousVisibleMs: Int,
        pageVisible: Bool? = nil,
        viewAnchorSig: String? = nil,
        firstViewableAt: String? = nil
    ) async throws -> Int {
        return try await trackViewabilityWithAnchor(
            decision,
            visibleRatioBps: visibleRatioBps,
            continuousVisibleMs: continuousVisibleMs,
            pageVisible: pageVisible,
            viewAnchorSig: viewAnchorSig,
            firstViewableAt: firstViewableAt
        ).status
    }

    public func trackClick(_ decision: Decision, timeToClickMs: Int64 = 0, visibleRatioBps: Int = 10000, pageVisible: Bool? = nil) async throws -> Int {
        let proof = parseProof(decision.trackers.click)
        var ev: [String: Any] = [
            "request_id": proof.rid,
            "event_type": "click",
            "exp": proof.exp,
            "sig": proof.sig,
            "time_to_click_ms": timeToClickMs,
            "visible_ratio_bps": visibleRatioBps,
            "page_visible": pageVisible ?? isForeground,
        ]
        if let cid = decision.clickId, !cid.isEmpty { ev["event_id"] = cid }
        return try await postEventsBatch([ev])
    }

    public struct RewardClaimResult: Equatable {
        public let status: Int
        public let rewardClaimed: Bool
        public let rewardStatus: String
        public let rewardId: String
    }

    public func trackRewardComplete(_ decision: Decision, completionPctBps: Int = 10000, eventType: String? = nil) async throws -> RewardClaimResult {
        let trackerUrl = !decision.trackers.viewability.isEmpty ? decision.trackers.viewability : decision.trackers.impression
        let proof = parseProof(trackerUrl)
        let reqKey = (decision.requestId ?? proof.rid).trimmingCharacters(in: .whitespacesAndNewlines)
        if !reqKey.isEmpty {
            rewardClaimLock.lock()
            let alreadyClaimed = claimedRewardRequests.contains(reqKey)
            rewardClaimLock.unlock()
            if alreadyClaimed {
                return RewardClaimResult(status: 200, rewardClaimed: false, rewardStatus: "replay", rewardId: "")
            }
        }
        let evType = eventType ?? ((decision.videoUrl?.isEmpty == false) ? "vast_complete" : "reward_complete")
        let body: [String: Any] = [
            "events": [[
                "request_id": proof.rid,
                "event_type": evType,
                "exp": proof.exp,
                "sig": proof.sig,
                "completion_pct_bps": completionPctBps,
                "visible_ratio_bps": 10000,
                "page_visible": isForeground,
            ]]
        ]
        let bodyData = try JSONSerialization.data(withJSONObject: body)
        let (data, status) = try await postProtectedData(
            path: "/v1/events/batch",
            plaintextData: bodyData
        )
        let httpOk = (200..<300).contains(status)
        var explicitClaim: Bool?
        var rewardStatus = ""
        var rewardId = ""
        var bodyFail = false
        var isBillingReplay = false
        if let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
            let first = (json["results"] as? [[String: Any]])?.first ?? json
            if let rc = first["reward_claimed"] as? Bool { explicitClaim = rc }
            else if let rc = json["reward_claimed"] as? Bool { explicitClaim = rc }
            rewardStatus = ((first["reward_status"] as? String) ?? (json["reward_status"] as? String) ?? "").lowercased()
            rewardId = (first["reward_id"] as? String) ?? (json["reward_id"] as? String) ?? ""
            bodyFail = (first["ok"] as? Bool == false) || (json["ok"] as? Bool == false)
            isBillingReplay = (first["replay"] as? Bool == true) ||
                ((first["reasons"] as? [String])?.contains(where: { $0.lowercased() == "duplicate_completion" }) == true)
        }
        let isRewardReplay = rewardStatus == "replay"
        let rejected = !httpOk || explicitClaim == false || rewardStatus == "rejected" || rewardStatus == "denied" || rewardStatus == "invalid" || rewardStatus == "failed" || bodyFail
        let strictVerify = decision.rewardPolicy?.verifyMode?.lowercased() == "server_strict"
        let freshRewardClaim = explicitClaim == true || rewardStatus == "claimed"
        let claimed = !rejected && !isRewardReplay && (freshRewardClaim || (!isBillingReplay && !strictVerify && explicitClaim == nil && httpOk))
        if claimed && !reqKey.isEmpty {
            rewardClaimLock.lock()
            claimedRewardRequests.insert(reqKey)
            rewardClaimLock.unlock()
        }
        let effectiveStatus = !rewardStatus.isEmpty ? rewardStatus : ((isRewardReplay || (isBillingReplay && !freshRewardClaim)) ? "replay" : "")
        return RewardClaimResult(status: status, rewardClaimed: claimed, rewardStatus: effectiveStatus, rewardId: rewardId)
    }

    public func reportAdFeedback(
        decision: Decision?,
        reasonCode: String = "misleading",
        action: String = "report",
        comment: String = "",
        pageURL: String = "",
        userKey: String = "",
        siteId: String = "",
        zoneId: String = "",
        publisherId: String = "",
        overrideBrandId: String? = nil
    ) async throws -> Int {
        let effectiveBrand = resolveEffectiveBrand(overrideBrandId)
        var payload: [String: Any] = [
            "request_id": decision?.requestId ?? "",
            "campaign_id": decision?.campaignId ?? "",
            "creative_id": decision?.creativeId ?? "",
            "site_id": siteId,
            "zone_id": zoneId,
            "publisher_id": publisherId,
            "reason_code": reasonCode,
            "action": action,
        ]
        if !effectiveBrand.isEmpty { payload["brand_id"] = effectiveBrand }
        if !comment.isEmpty { payload["comment"] = comment }
        if !pageURL.isEmpty { payload["page_url"] = pageURL }
        if !userKey.isEmpty { payload["user_key"] = userKey }

        var req = URLRequest(url: endpoint.appendingPathComponent("/v1/public/ad-feedback"))
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        if !effectiveBrand.isEmpty {
            req.setValue(effectiveBrand, forHTTPHeaderField: "X-AdsOS-Brand-ID")
        }
        req.httpBody = try JSONSerialization.data(withJSONObject: payload)
        let (_, response) = try await session.data(for: req)
        return (response as? HTTPURLResponse)?.statusCode ?? 0
    }

    public func submitCmpReceipt(
        siteId: String,
        consentMode: String,
        region: String = "NONE",
        gdprApplies: Bool = false,
        tcfString: String = "",
        usPrivacy: String = "",
        gppString: String = "",
        userKey: String = "",
        zoneId: String = "",
        cmpVendor: String = "",
        receiptId: String = "",
        receiptToken: String = "",
        overrideBrandId: String? = nil
    ) async throws -> CmpReceiptResult {
        let effectiveBrand = resolveEffectiveBrand(overrideBrandId)
        var payload: [String: Any] = [
            "site_id": siteId,
            "consent_mode": consentMode,
            "region": region,
            "gdpr_applies": gdprApplies,
        ]
        if !effectiveBrand.isEmpty { payload["brand_id"] = effectiveBrand }
        if !receiptId.isEmpty { payload["receipt_id"] = receiptId }
        if !receiptToken.isEmpty { payload["receipt_token"] = receiptToken }
        if !zoneId.isEmpty { payload["zone_id"] = zoneId }
        if !userKey.isEmpty { payload["user_key"] = userKey }
        if !cmpVendor.isEmpty { payload["cmp_vendor"] = cmpVendor }
        if !tcfString.isEmpty { payload["tcf_string"] = tcfString }
        if !usPrivacy.isEmpty { payload["us_privacy"] = usPrivacy }
        if !gppString.isEmpty { payload["gpp_string"] = gppString }

        var req = URLRequest(url: endpoint.appendingPathComponent("/v1/public/cmp/receipt"))
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        if !effectiveBrand.isEmpty {
            req.setValue(effectiveBrand, forHTTPHeaderField: "X-AdsOS-Brand-ID")
        }
        req.httpBody = try JSONSerialization.data(withJSONObject: payload)
        let (data, response) = try await session.data(for: req)
        let code = (response as? HTTPURLResponse)?.statusCode ?? 0
        var rId = receiptId
        var rTok = receiptToken
        if !data.isEmpty,
           let obj = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] {
            if let rid = (obj["receipt_id"] as? String) ?? (obj["receiptId"] as? String), !rid.isEmpty {
                rId = rid
            }
            if let rtok = (obj["receipt_token"] as? String) ?? (obj["receiptToken"] as? String), !rtok.isEmpty {
                rTok = rtok
            }
        }
        return CmpReceiptResult(status: code, receiptId: rId, receiptToken: rTok)
    }

    public func releaseOnNoRender(_ decision: Decision, reason: String = "no_render") async throws -> Int {
        let proof = parseProof(decision.trackers.impression)
        let bodyData = try JSONSerialization.data(withJSONObject: [
            "request_id": proof.rid,
            "exp": proof.exp,
            "sig": proof.sig,
            "reason": reason,
        ])
        let (_, status) = try await postProtectedData(
            path: "/v1/reservations/release",
            plaintextData: bodyData
        )
        return status
    }

    private func injectClickId(_ url: URL, clickId: String?) -> URL {
        guard let cid = clickId, !cid.isEmpty, var comp = URLComponents(url: url, resolvingAgainstBaseURL: false) else {
            return url
        }
        var items = comp.queryItems ?? []
        if !items.contains(where: { $0.name == "cid" }) {
            items.append(URLQueryItem(name: "cid", value: cid))
            comp.queryItems = items
        }
        return comp.url ?? url
    }

    public func resolveDualTrackClick(_ decision: Decision) -> DualTrackClickResolution? {
        let mode = (decision.clickNavigationMode ?? "").trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        let cid = decision.clickId ?? ""
        let deepLink = (decision.resolvedDeepLinkUrl ?? decision.deepLinkUrl ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let landing = (decision.resolvedLandingUrl ?? decision.landingUrl ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let redirectRaw = (decision.clickRedirectUrl ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let allowHttpLanding = decision.compliance?.allow_http_landing_urls == true
        let lowerLanding = landing.lowercased()
        let isHttpLanding = lowerLanding.hasPrefix("https://") ||
            (allowHttpLanding && lowerLanding.hasPrefix("http://"))

        if mode == "redirect" || (mode.isEmpty && deepLink.isEmpty && !redirectRaw.isEmpty && isHttpLanding) {
            if let redirURL = URL(string: redirectRaw), Self.isSecurePlatformURL(redirURL) {
                return DualTrackClickResolution(mode: "redirect", url: redirURL, shouldPostAsyncClick: false, clickId: cid)
            }
        }
        guard let safeURL = resolveSafeLanding(decision) else { return nil }
        return DualTrackClickResolution(
            mode: "direct_async",
            url: injectClickId(safeURL, clickId: cid),
            shouldPostAsyncClick: true,
            clickId: cid
        )
    }

    public func resolveSafeLanding(_ decision: Decision) -> URL? {
        let allowHttpLanding = decision.compliance?.allow_http_landing_urls == true
        func parseAllowedLanding(_ raw: String) -> URL? {
            let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !trimmed.isEmpty,
                  trimmed.rangeOfCharacter(from: .whitespacesAndNewlines) == nil,
                  trimmed.rangeOfCharacter(from: .controlCharacters) == nil else {
                return nil
            }
            let lower = trimmed.lowercased()
            if lower.hasPrefix("javascript:") || lower.hasPrefix("data:") || lower.hasPrefix("vbscript:") ||
               lower.hasPrefix("file:") || lower.hasPrefix("//") {
                return nil
            }
            guard let url = URL(string: trimmed), let scheme = url.scheme?.lowercased(), !scheme.isEmpty else {
                return nil
            }
            if scheme == "https" {
                return (url.host?.isEmpty == false) ? url : nil
            }
            if scheme == "http" {
                return (allowHttpLanding && url.host?.isEmpty == false) ? url : nil
            }
            return url
        }

        let candidate = decision.resolvedDeepLinkUrl ?? decision.deepLinkUrl ?? decision.resolvedLandingUrl ?? decision.landingUrl ?? ""
        if let allowed = parseAllowedLanding(candidate) {
            return allowed
        }
        let fallback = (decision.resolvedLandingUrl ?? decision.landingUrl ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let lowerFb = fallback.lowercased()
        if lowerFb.hasPrefix("https://") || (allowHttpLanding && lowerFb.hasPrefix("http://")) {
            return parseAllowedLanding(fallback)
        }
        return nil
    }

    public func attestAndBuildDeviceAttestation(
        publisherId: String,
        appId: String,
        keyId: String,
        counter: Int64 = 1,
        tokenProvider: (String) async throws -> String
    ) async throws -> DeviceAttestation {
        let nonceId = try await requestAttestationChallenge(publisherId: publisherId, appId: appId, keyId: keyId)
        let token = try await tokenProvider(nonceId)
        _ = try await verifyAppAttest(publisherId: publisherId, appId: appId, keyId: keyId, nonceId: nonceId, counter: counter, token: token)
        return DeviceAttestation(kind: "app_attest", token: token, timestamp: Int64(Date().timeIntervalSince1970), appId: appId)
    }

    public func registerAppAttestKey(
        publisherId: String,
        appId: String,
        existingKeyId: String? = nil,
        manager: AdsosAppAttestManager? = nil
    ) async throws -> (status: Int, payload: AdsosAppAttestManager.RegistrationPayload) {
        guard let mgr = manager ?? appAttestManager else {
            throw AdsosAppAttestError.unsupported
        }
        let nonceId = try await requestAttestationChallenge(publisherId: publisherId, appId: appId, keyId: existingKeyId ?? "")
        let reg = try await mgr.register(existingKeyId: existingKeyId, challenge: Data(nonceId.utf8))
        let attB64 = reg.attestationObjectBase64
        let bodyData = try JSONSerialization.data(withJSONObject: [
            "platform": "ios",
            "phase": "register",
            "publisher_id": publisherId,
            "app_id": appId,
            "key_id": reg.keyId,
            "nonce_id": nonceId,
            "attestation_object": attB64,
            "client_data_hash": reg.clientDataHashBase64,
            "token": attB64,
        ])
        let (_, status) = try await postProtectedData(
            path: "/v1/attestation/verify",
            plaintextData: bodyData,
            appIdOverride: appId
        )
        return (status, reg)
    }

    public func assertAppAttest(
        publisherId: String,
        appId: String,
        keyId: String,
        clientData: Data,
        nonceId: String = "",
        manager: AdsosAppAttestManager? = nil
    ) async throws -> (status: Int, payload: AdsosAppAttestManager.AssertionPayload) {
        guard let mgr = manager ?? appAttestManager else {
            throw AdsosAppAttestError.unsupported
        }
        let assertion = try await mgr.assert(keyId: keyId, clientData: clientData)
        let asrtB64 = assertion.assertionBase64
        let bodyData = try JSONSerialization.data(withJSONObject: [
            "platform": "ios",
            "phase": "assert",
            "publisher_id": publisherId,
            "app_id": appId,
            "key_id": assertion.keyId,
            "nonce_id": nonceId,
            "assertion": asrtB64,
            "client_data_hash": assertion.clientDataHashBase64,
            "token": asrtB64,
        ])
        let (_, status) = try await postProtectedData(
            path: "/v1/attestation/verify",
            plaintextData: bodyData,
            appIdOverride: appId
        )
        return (status, assertion)
    }

    public func requestAttestationChallenge(publisherId: String, appId: String, keyId: String) async throws -> String {
        let bodyData = try JSONSerialization.data(withJSONObject: [
            "platform": "ios",
            "publisher_id": publisherId,
            "app_id": appId,
            "key_id": keyId,
        ])
        let (data, _) = try await postProtectedData(
            path: "/v1/attestation/challenge",
            plaintextData: bodyData,
            appIdOverride: appId
        )
        let obj = (try JSONSerialization.jsonObject(with: data)) as? [String: Any]
        return (obj?["nonce_id"] as? String) ?? ""
    }

    public func verifyAppAttest(publisherId: String, appId: String, keyId: String, nonceId: String, counter: Int64, token: String) async throws -> Int {
        let bodyData = try JSONSerialization.data(withJSONObject: [
            "platform": "ios",
            "publisher_id": publisherId,
            "app_id": appId,
            "key_id": keyId,
            "nonce_id": nonceId,
            "counter": counter,
            "token": token,
        ])
        let (_, status) = try await postProtectedData(
            path: "/v1/attestation/verify",
            plaintextData: bodyData,
            appIdOverride: appId
        )
        return status
    }

    public func sendGameHeartbeat(_ decision: Decision, counterValid: Bool = true, appIdMatch: Bool = true) async throws -> Int {
        let proof = parseProof(decision.trackers.viewability)
        return try await postEventsBatch([[
            "request_id": proof.rid,
            "event_type": "viewability",
            "exp": proof.exp,
            "sig": proof.sig,
            "publisher_type": "in_game",
            "visible_ratio_bps": 10000,
            "continuous_visible_ms": 1000,
            "page_visible": isForeground,
            "type_signals": [
                "app_attest": [
                    "verified": counterValid && appIdMatch,
                    "counter_valid": counterValid,
                    "risk_metric": 0,
                    "app_id_match": appIdMatch,
                ]
            ],
        ]])
    }
}
