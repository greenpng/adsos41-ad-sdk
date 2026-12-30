package io.adsos.sdk

import android.net.Uri
import android.os.Build
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.InetAddress
import java.net.Socket
import java.net.URI
import java.net.URL
import java.security.NoSuchAlgorithmException
import java.util.UUID
import javax.net.ssl.HttpsURLConnection
import javax.net.ssl.SSLContext
import javax.net.ssl.SSLHandshakeException
import javax.net.ssl.SSLSocket
import javax.net.ssl.SSLSocketFactory

/**
 * AdsOS 4.0 Android host SDK client.
 * Targets 4.0 endpoints: /v1/ad/request, /v1/events/batch, /v1/vast, /v1/vast/event,
 * /v1/reservations/release, /v1/public/ad-feedback, /v1/public/cmp/receipt with
 * server-signed tracker proofs (rid, exp, sig), strict consent propagation, and
 * guarded deep-link fallback.
 */
class AdsosClient(
    private val endpoint: String,
    private val requestIdPrefix: String = "and",
    private val brandId: String = "",
    var appId: String = "",
    var sdkVersion: String = "android/4.2.0",
    var pinnedManifestRootPubB64u: String? = null,
    var deviceIntegrityCollector: (() -> AdsosDeviceIntegrity.MobileSignals)? = null,
    var playIntegrityCoordinator: AdsosPlayIntegrity.Coordinator? = null,
    var nowMsProvider: () -> Long = { System.currentTimeMillis() },
) {
    private val base = requireSecurePlatformUrl(endpoint).trimEnd('/')
    private val claimedRewardRequests = java.util.Collections.synchronizedSet(mutableSetOf<String>())
    @Volatile
    private var appCryptoConfig: AdsosCryptoEnvelope.AppCryptoConfig? = null
    @Volatile
    private var clockOffsetMs: Long = 0L

    fun setAppCryptoConfig(config: AdsosCryptoEnvelope.AppCryptoConfig?, verifyManifest: Boolean = true): Boolean {
        if (config == null) {
            appCryptoConfig = null
            return true
        }
        val pinned = pinnedManifestRootPubB64u?.trim().orEmpty()
        if (verifyManifest && pinned.isNotEmpty()) {
            val pubRaw = runCatching { AdsosCryptoEnvelope.base64UrlDecode(pinned) }.getOrNull() ?: return false
            if (!AdsosCryptoEnvelope.verifyKeyManifest(config, pubRaw)) {
                return false
            }
        }
        appCryptoConfig = config
        return true
    }

    fun getAppCryptoConfig(): AdsosCryptoEnvelope.AppCryptoConfig? = appCryptoConfig

    fun getClockOffsetMs(): Long = clockOffsetMs

    fun fetchSdkConfig(
        siteId: String = "",
        zoneId: String = "",
        overrideBrandId: String? = null,
    ): JSONObject? {
        val effectiveBrand = resolveEffectiveBrand(overrideBrandId)
        val sb = StringBuilder("$base/v1/sdk/config?platform=android")
        if (effectiveBrand.isNotEmpty()) sb.append("&brand_id=").append(Uri.encode(effectiveBrand))
        if (siteId.isNotBlank()) sb.append("&site_id=").append(Uri.encode(siteId))
        if (zoneId.isNotBlank()) sb.append("&zone_id=").append(Uri.encode(zoneId))
        val conn = openSecureConnection(sb.toString())
        conn.requestMethod = "GET"
        conn.connectTimeout = 5_000
        conn.readTimeout = 10_000
        conn.setRequestProperty("Accept", "application/json")
        if (effectiveBrand.isNotEmpty()) {
            conn.setRequestProperty("X-AdsOS-Brand-ID", effectiveBrand)
        }
        val status = conn.responseCode
        val text = (if (status in 200..299) conn.inputStream else conn.errorStream)
            ?.bufferedReader(Charsets.UTF_8)?.use { it.readText() } ?: ""
        conn.disconnect()
        if (status !in 200..299 || text.isBlank()) return null
        val root = JSONObject(text)
        val cryptoObj = root.optJSONObject("app_crypto")
        if (cryptoObj != null) {
            val parsed = AdsosCryptoEnvelope.AppCryptoConfig.fromJson(cryptoObj)
            if (parsed != null) {
                setAppCryptoConfig(parsed, verifyManifest = true)
            }
        } else {
            appCryptoConfig = null
        }
        return root
    }

    private data class HttpJsonResult(
        val status: Int,
        val bodyText: String,
    )

    private fun postProtectedJson(
        path: String,
        body: JSONObject,
        zoneId: String = "",
        overrideBrandId: String? = null,
        appIdOverride: String? = null,
        allowRetry: Boolean = true,
    ): HttpJsonResult {
        val effectiveBrand = resolveEffectiveBrand(overrideBrandId)
        val effectiveAppId = (appIdOverride?.takeIf { it.isNotBlank() } ?: appId).trim()
        val cryptoCfg = appCryptoConfig
        val activeKey = if (cryptoCfg != null && cryptoCfg.isEnabled()) cryptoCfg.activeKey() else null

        var sealed: AdsosCryptoEnvelope.SealedRequest? = null
        val wireBytes: ByteArray
        val contentType: String
        if (activeKey != null) {
            val nowMs = nowMsProvider() + clockOffsetMs
            sealed = AdsosCryptoEnvelope.sealRequest(
                plaintextUtf8 = body.toString(),
                serverPubB64u = activeKey.pub,
                kid = activeKey.kid,
                brandId = effectiveBrand,
                appId = effectiveAppId,
                zoneId = zoneId,
                sdkVer = sdkVersion,
                httpMethod = "POST",
                httpPath = path,
                tsMs = nowMs,
            )
            wireBytes = sealed.envelopeJson.toString().toByteArray(Charsets.UTF_8)
            contentType = AdsosCryptoEnvelope.MEDIA_TYPE
        } else {
            wireBytes = body.toString().toByteArray(Charsets.UTF_8)
            contentType = "application/json"
        }

        val conn = openSecureConnection("$base$path")
        var status = 0
        var respText = ""
        var respContentType = ""
        var serverTimeHeader: String? = null
        try {
            conn.requestMethod = "POST"
            conn.doOutput = true
            conn.connectTimeout = 5_000
            conn.readTimeout = 10_000
            conn.setRequestProperty("Content-Type", contentType)
            conn.setRequestProperty("Cache-Control", "no-store")
            if (sealed != null) {
                conn.setRequestProperty("Accept", AdsosCryptoEnvelope.MEDIA_TYPE)
            }
            if (effectiveBrand.isNotEmpty()) {
                conn.setRequestProperty("X-AdsOS-Brand-ID", effectiveBrand)
            }
            conn.outputStream.use { it.write(wireBytes) }
            status = conn.responseCode
            respContentType = conn.getHeaderField("Content-Type").orEmpty()
            serverTimeHeader = conn.getHeaderField(AdsosCryptoEnvelope.HEADER_SERVER_TIME_MS)
            respText = if (status == 204) {
                ""
            } else {
                (if (status in 200..299) conn.inputStream else conn.errorStream)
                    ?.bufferedReader(Charsets.UTF_8)?.use { it.readText() } ?: ""
            }
        } finally {
            conn.disconnect()
        }

        try {
            if (sealed != null && allowRetry && status == 401) {
                val errCode = runCatching { JSONObject(respText).optString("error", "") }.getOrDefault("")
                val serverMs = serverTimeHeader?.trim()?.toLongOrNull()
                if (errCode == "app_crypto_clock_skew" && serverMs != null) {
                    clockOffsetMs = serverMs - nowMsProvider()
                    sealed.session.zeroize()
                    return postProtectedJson(path, body, zoneId, overrideBrandId, appIdOverride, allowRetry = false)
                }
            }
            if (sealed != null && allowRetry && status == 409) {
                val errCode = runCatching { JSONObject(respText).optString("error", "") }.getOrDefault("")
                if (errCode == "app_crypto_key_expired") {
                    sealed.session.zeroize()
                    runCatching { fetchSdkConfig(zoneId = zoneId, overrideBrandId = overrideBrandId) }
                    return postProtectedJson(path, body, zoneId, overrideBrandId, appIdOverride, allowRetry = false)
                }
            }

            if (sealed != null && respText.isNotBlank() && respContentType.contains(AdsosCryptoEnvelope.MEDIA_TYPE, ignoreCase = true)) {
                val decrypted = AdsosCryptoEnvelope.openResponse(JSONObject(respText), sealed.session, status)
                return HttpJsonResult(status = status, bodyText = decrypted)
            }
            return HttpJsonResult(status = status, bodyText = respText)
        } finally {
            sealed?.session?.zeroize()
        }
    }

    private class TlsHardenedSocketFactory(
        private val delegate: SSLSocketFactory,
        private val sdkIntProvider: () -> Int = { Build.VERSION.SDK_INT },
    ) : SSLSocketFactory() {
        override fun getDefaultCipherSuites(): Array<String> = delegate.defaultCipherSuites
        override fun getSupportedCipherSuites(): Array<String> = delegate.supportedCipherSuites
        override fun createSocket(s: Socket, host: String, port: Int, autoClose: Boolean): Socket =
            hardenSocket(delegate.createSocket(s, host, port, autoClose))
        override fun createSocket(host: String, port: Int): Socket =
            hardenSocket(delegate.createSocket(host, port))
        override fun createSocket(host: String, port: Int, localHost: InetAddress, localPort: Int): Socket =
            hardenSocket(delegate.createSocket(host, port, localHost, localPort))
        override fun createSocket(host: InetAddress, port: Int): Socket =
            hardenSocket(delegate.createSocket(host, port))
        override fun createSocket(address: InetAddress, port: Int, localAddress: InetAddress, localPort: Int): Socket =
            hardenSocket(delegate.createSocket(address, port, localAddress, localPort))

        private fun hardenSocket(sock: Socket): Socket {
            if (sock is SSLSocket) {
                try {
                    sock.enabledProtocols = selectEnabledTlsProtocols(sock.supportedProtocols, sdkIntProvider())
                } catch (e: SSLHandshakeException) {
                    runCatching { sock.close() }
                    throw e
                }
            }
            return sock
        }
    }

    internal val sslSocketFactory: SSLSocketFactory by lazy(LazyThreadSafetyMode.SYNCHRONIZED) {
        buildCachedSslSocketFactory()
    }

    private fun openSecureConnection(urlString: String): HttpURLConnection {
        val safe = requireSecurePlatformUrl(urlString)
        val conn = URL(safe).openConnection() as HttpURLConnection
        if (conn is HttpsURLConnection) {
            conn.sslSocketFactory = sslSocketFactory
        }
        return conn
    }

    data class DeviceAttestation(
        val kind: String,
        val token: String,
        val timestamp: Long? = null,
        val appId: String? = null,
    )

    data class ComplianceDecision(
        val matchedPacks: List<String> = emptyList(),
        val matchedPackVersions: List<String> = emptyList(),
        val partyCountries: List<String> = emptyList(),
        val privacyMode: String = "contextual_only",
        val adLabelRequired: Boolean = false,
        val adLabelText: String = "",
        val oneClickCloseRequired: Boolean = false,
        val whyThisAdRequired: Boolean = false,
        val whyThisAdUrl: String = "",
        val aiGenerated: Boolean = false,
        val aiDisclosureText: String = "",
        val algorithmFilingId: String = "",
        val doNotSellLink: Boolean = false,
        val dataResidencyRegion: String = "",
        val crossBorderConsentRequired: Boolean = false,
        val allowHttpLandingUrls: Boolean = false,
    )

    data class Consent(
        val region: String = "NONE",
        val tcf: String? = null,
        val gpp: String? = null,
        val gppSid: String? = null,
        val ccpa: String? = null,
        val gpc: Boolean = false,
        val consentModeV2: Map<String, String>? = null,
        val piplConsent: Boolean? = null,
        val piplCrossBorderConsent: Boolean? = null,
        val coppaChildDirected: Boolean = false,
        val visitorAge: Int? = null,
        val purposeConsents: List<String>? = null,
        val withdrawn: Boolean = false,
        val denied: Boolean = false,
    )

    data class AdInput(
        val brandId: String? = null,
        val siteId: String,
        val zoneId: String,
        val publisherId: String? = null,
        val deviceType: String = "mobile",
        val language: String? = null,
        val width: Int? = null,
        val height: Int? = null,
        val geoCountry: String? = null,
        val attestation: DeviceAttestation? = null,
        val consent: Consent = Consent(),
        val keywords: List<String>? = null,
        val userKey: String? = null,
        val sessionId: String? = null,
        val presentation: String? = null,
        val mobileSignals: AdsosDeviceIntegrity.MobileSignals? = null,
        val appId: String? = null,
    )

    companion object {
        val COMPLIANCE_I18N_LABELS: Map<String, Map<String, String>> = mapOf(
            "zh-CN" to mapOf("adLabel" to "广告", "whyThisAd" to "为什么看到此广告", "doNotSell" to "请勿出售个人信息", "aiLabel" to "由AI生成", "reportOrMute" to "举报 / 屏蔽", "feedbackSubmitted" to "已提交反馈", "closeAd" to "关闭"),
            "zh-TW" to mapOf("adLabel" to "廣告", "whyThisAd" to "為什麼看到此廣告", "doNotSell" to "請勿出售個人資訊", "aiLabel" to "由AI生成", "reportOrMute" to "檢舉 / 屏蔽", "feedbackSubmitted" to "已提交回饋", "closeAd" to "關閉"),
            "en" to mapOf("adLabel" to "Sponsored", "whyThisAd" to "Why this ad", "doNotSell" to "Do Not Sell My Info", "aiLabel" to "AI-generated", "reportOrMute" to "Report / Mute", "feedbackSubmitted" to "Feedback submitted", "closeAd" to "Close"),
            "ja" to mapOf("adLabel" to "広告", "whyThisAd" to "この広告について", "doNotSell" to "個人情報の販売を拒否", "aiLabel" to "AI生成", "reportOrMute" to "報告 / 非表示", "feedbackSubmitted" to "送信しました", "closeAd" to "閉じる"),
            "ko" to mapOf("adLabel" to "광고", "whyThisAd" to "이 광고 정보", "doNotSell" to "개인정보 판매 거부", "aiLabel" to "AI 생성", "reportOrMute" to "신고 / 숨기기", "feedbackSubmitted" to "제출됨", "closeAd" to "닫기"),
            "es" to mapOf("adLabel" to "Publicidad", "whyThisAd" to "Por qué este anuncio", "doNotSell" to "No vender mi información", "aiLabel" to "Generado por IA", "reportOrMute" to "Reportar / Silenciar", "feedbackSubmitted" to "Enviado", "closeAd" to "Cerrar"),
            "pt" to mapOf("adLabel" to "Publicidade", "whyThisAd" to "Por que este anúncio", "doNotSell" to "Não vender minhas informações", "aiLabel" to "Gerado por IA", "reportOrMute" to "Denunciar / Silenciar", "feedbackSubmitted" to "Enviado", "closeAd" to "Fechar"),
            "ru" to mapOf("adLabel" to "Реклама", "whyThisAd" to "Почему эта реклама", "doNotSell" to "Не продавать данные", "aiLabel" to "Создано ИИ", "reportOrMute" to "Пожаловаться / Скрыть", "feedbackSubmitted" to "Отправлено", "closeAd" to "Закрыть"),
            "de" to mapOf("adLabel" to "Anzeige", "whyThisAd" to "Warum diese Anzeige", "doNotSell" to "Daten nicht verkaufen", "aiLabel" to "KI-generiert", "reportOrMute" to "Melden / Stummschalten", "feedbackSubmitted" to "Gesendet", "closeAd" to "Schließen"),
            "fr" to mapOf("adLabel" to "Publicité", "whyThisAd" to "Pourquoi cette publicité", "doNotSell" to "Ne pas vendre mes infos", "aiLabel" to "Généré par IA", "reportOrMute" to "Signaler / Masquer", "feedbackSubmitted" to "Envoyé", "closeAd" to "Fermer"),
        )

        private val SCRIPT_TAG_REGEX = Regex("<script\\b[^>]*>[\\s\\S]*?</script\\s*>", RegexOption.IGNORE_CASE)
        private val STRAY_SCRIPT_TAG_REGEX = Regex("</?script\\b[^>]*>", RegexOption.IGNORE_CASE)
        private val INLINE_HANDLER_REGEX = Regex("(?:[\\s/]+)on[a-z0-9_-]*\\s*=\\s*(\"[^\"]*\"|'[^']*'|[^\\s>]+)", RegexOption.IGNORE_CASE)
        private val QUOTED_ADJ_HANDLER_REGEX = Regex("([\"'])on[a-z0-9_-]*\\s*=\\s*(\"[^\"]*\"|'[^']*'|[^\\s>]+)", RegexOption.IGNORE_CASE)
        private val UNSAFE_URI_REGEX = Regex("(?:javascript|vbscript|data)\\s*:", RegexOption.IGNORE_CASE)

        fun sanitizePassbackHtml(rawHtml: String): String {
            var out = rawHtml
            for (i in 0 until 8) {
                var next = SCRIPT_TAG_REGEX.replace(out, "")
                next = STRAY_SCRIPT_TAG_REGEX.replace(next, "")
                next = INLINE_HANDLER_REGEX.replace(next, "")
                next = QUOTED_ADJ_HANDLER_REGEX.replace(next, "$1")
                next = UNSAFE_URI_REGEX.replace(next, "about:blank#")
                if (next == out) break
                out = next
            }
            return out
        }

        fun isLoopbackHost(host: String?): Boolean {
            val h = host?.trim()?.lowercase()?.removePrefix("[")?.removeSuffix("]").orEmpty()
            return h == "localhost" || h == "127.0.0.1" || h == "::1"
        }

        fun isSecurePlatformUrl(rawUrl: String?): Boolean {
            val trimmed = rawUrl?.trim().orEmpty()
            if (trimmed.isEmpty()) return false
            return runCatching {
                val uri = URI(trimmed)
                val scheme = uri.scheme?.lowercase().orEmpty()
                val host = uri.host
                when (scheme) {
                    "https" -> !host.isNullOrBlank()
                    "http" -> !host.isNullOrBlank() && isLoopbackHost(host)
                    else -> false
                }
            }.getOrDefault(false)
        }

        private val FORBIDDEN_LEGACY_TLS_PROTOCOLS = setOf("SSLv2Hello", "SSLv3", "TLSv1", "TLSv1.1")

        /**
         * Selects hardened TLS protocols for an [SSLSocket]:
         *  - Always strips SSLv3 / TLSv1 / TLSv1.1.
         *  - Always enables TLSv1.3 whenever supported by the provider.
         *  - On API >= 29, requires TLSv1.3 strictly (fails closed otherwise).
         *  - On API 21-28, prefers TLSv1.3 when present and falls back cleanly to TLSv1.2;
         *    fails closed if neither TLSv1.3 nor TLSv1.2 is supported.
         */
        @JvmStatic
        fun selectEnabledTlsProtocols(
            supportedProtocols: Array<String>?,
            sdkInt: Int = Build.VERSION.SDK_INT,
        ): Array<String> {
            val supported = supportedProtocols
                ?.filter { it.isNotBlank() && it !in FORBIDDEN_LEGACY_TLS_PROTOCOLS }
                ?.toSet()
                .orEmpty()
            val hasTls13 = "TLSv1.3" in supported
            val hasTls12 = "TLSv1.2" in supported
            return when {
                sdkInt >= 29 -> {
                    if (!hasTls13) {
                        throw SSLHandshakeException("AdsOS requires TLSv1.3 on Android API $sdkInt+")
                    }
                    arrayOf("TLSv1.3")
                }
                hasTls13 && hasTls12 -> arrayOf("TLSv1.3", "TLSv1.2")
                hasTls13 -> arrayOf("TLSv1.3")
                hasTls12 -> arrayOf("TLSv1.2")
                else -> throw SSLHandshakeException("AdsOS requires TLSv1.3 or TLSv1.2 (supported=$supported)")
            }
        }

        internal fun buildCachedSslSocketFactory(
            sdkIntProvider: () -> Int = { Build.VERSION.SDK_INT },
            preferTls13Context: Boolean = true,
        ): SSLSocketFactory {
            val sslCtx = if (preferTls13Context) {
                try {
                    SSLContext.getInstance("TLSv1.3")
                } catch (_: NoSuchAlgorithmException) {
                    SSLContext.getInstance("TLS")
                }
            } else {
                SSLContext.getInstance("TLS")
            }
            sslCtx.init(null, null, null)
            return TlsHardenedSocketFactory(sslCtx.socketFactory, sdkIntProvider)
        }

        fun requireSecurePlatformUrl(rawUrl: String): String {
            val trimmed = rawUrl.trim()
            if (!isSecurePlatformUrl(trimmed)) {
                throw IllegalArgumentException("AdsOS platform endpoint requires https:// (loopback http:// allowed only for localhost tests): $rawUrl")
            }
            return trimmed
        }
    }

    data class TrackerProof(
        val rid: String,
        val exp: String,
        val sig: String,
    )

    data class ZoneControls(
        val themeMode: String = "",
        val bgColor: String? = null,
        val textColor: String? = null,
        val accentColor: String? = null,
        val borderRadiusPx: Int? = null,
        val fontFamily: String? = null,
        val autoRefreshSec: Int? = null,
        val lazyLoadMarginPx: Int? = null,
        val maxAdsPerPage: Int? = null,
        val closeable: Boolean? = null,
        val closeDelaySec: Int? = null,
        val videoStartMuted: Boolean? = null,
        val responsiveScale: Boolean? = null,
        val appNativeRequireViewport1px: Boolean? = null,
        val vastExternalCpmTrigger: String? = null,
        val gamAdUnit: String? = null,
    )

    data class RewardPolicy(
        val rewardItem: String = "Reward",
        val rewardAmount: Int = 1,
        val verifyMode: String? = null,
    )

    data class ProductItem(
        val skuId: String = "",
        val title: String = "",
        val imageUrl: String? = null,
        val price: String? = null,
        val originalPrice: String? = null,
        val discountText: String? = null,
        val landingUrl: String? = null,
        val availability: String? = null,
    )

    data class Decision(
        val requestId: String,
        val auctionId: String,
        val campaignId: String,
        val creativeId: String,
        val billingModel: String,
        val format: String,
        val width: Int,
        val height: Int,
        val kind: String,
        val html: String?,
        val imageUrl: String?,
        val videoUrl: String?,
        val bundleUrl: String?,
        val impressionUrl: String,
        val viewabilityUrl: String,
        val clickUrl: String,
        val landingUrl: String,
        val deepLinkUrl: String?,
        val clickId: String? = null,
        val resolvedLandingUrl: String? = null,
        val resolvedDeepLinkUrl: String? = null,
        val clickRedirectUrl: String? = null,
        val clickNavigationMode: String? = null,
        val viewAnchorToken: String? = null,
        val compliance: ComplianceDecision? = null,
        val passback: Boolean = false,
        val passbackHtml: String? = null,
        val title: String? = null,
        val body: String? = null,
        val cta: String? = null,
        val sponsor: String? = null,
        val iconUrl: String? = null,
        val style: AdsosStyleTokens? = null,
        val zoneControls: ZoneControls? = null,
        val rewardPolicy: RewardPolicy? = null,
        val promoCode: String? = null,
        val products: List<ProductItem> = emptyList(),
        val hideAfterClickSec: Int = 0,
    )

    data class DualTrackClickResolution(
        val mode: String, // "redirect" | "direct_async"
        val url: String,
        val shouldPostAsyncClick: Boolean,
        val clickId: String = "",
    )

    data class ViewAnchorState(
        val viewAnchorSig: String = "",
        val firstViewableAt: String = "",
    )

    data class BatchTrackResult(
        val status: Int,
        val viewAnchorSig: String = "",
        val firstViewableAt: String = "",
    )

    data class CmpReceiptResult(
        val status: Int,
        val receiptId: String = "",
        val receiptToken: String = "",
    )

    sealed class AdResult {
        data class Filled(val decision: Decision) : AdResult()
        data class Passback(
            val passbackHtml: String,
            val width: Int = 300,
            val height: Int = 250,
            val reason: String = "no_fill",
        ) : AdResult()
        object NoFill : AdResult()
    }

    private fun resolveEffectiveBrand(overrideBrand: String?): String =
        (overrideBrand ?: brandId).trim()

    fun requestAd(input: AdInput): AdResult {
        val now = nowMsProvider()
        val requestId = "${requestIdPrefix}_${now.toString(36)}_${UUID.randomUUID().toString().take(8)}"
        val effectiveBrand = resolveEffectiveBrand(input.brandId)
        val effectiveAppId = (input.appId?.takeIf { it.isNotBlank() } ?: input.attestation?.appId?.takeIf { it.isNotBlank() } ?: appId).trim()
        val resolvedMobileSignals = input.mobileSignals ?: runCatching { deviceIntegrityCollector?.invoke() }.getOrNull()
        val body = JSONObject().apply {
            put("requestId", requestId)
            if (effectiveBrand.isNotEmpty()) {
                put("brand_id", effectiveBrand)
            }
            if (effectiveAppId.isNotEmpty()) {
                put("app_id", effectiveAppId)
            }
            put("siteId", input.siteId)
            put("zoneId", input.zoneId)
            input.publisherId?.let { put("publisherId", it) }
            input.userKey?.let { put("userKey", it) }
            input.sessionId?.let { put("sessionId", it) }
            input.presentation?.let { put("presentation", it) }
            put("device", JSONObject().apply {
                put("type", input.deviceType)
                put("os", "android")
                input.language?.let { put("language", it) }
                input.width?.let { put("width", it) }
                input.height?.let { put("height", it) }
                input.attestation?.let { att ->
                    put("attestation", JSONObject().apply {
                        put("kind", att.kind)
                        put("token", att.token)
                        att.timestamp?.let { put("timestamp", it) }
                        att.appId?.let { put("app_id", it) }
                    })
                }
            })
            resolvedMobileSignals?.let { sig ->
                put("mobile_signals", sig.toJson())
            }
            put("geo", JSONObject().apply {
                input.geoCountry?.let { put("country", it) }
            })
            put("consent", JSONObject().apply {
                put("region", input.consent.region)
                input.consent.tcf?.let { put("tcf", it) }
                input.consent.gpp?.let { put("gpp", it) }
                input.consent.gppSid?.let { put("gppSid", it) }
                input.consent.ccpa?.let { put("ccpa", it) }
                if (input.consent.gpc) put("gpc", true)
                input.consent.consentModeV2?.let { cm -> put("consentModeV2", JSONObject(cm)) }
                input.consent.piplConsent?.let { put("piplConsent", it) }
                input.consent.piplCrossBorderConsent?.let { put("piplCrossBorderConsent", it) }
                if (input.consent.coppaChildDirected) put("coppaChildDirected", true)
                input.consent.visitorAge?.let { put("visitorAge", it) }
                if (!input.consent.purposeConsents.isNullOrEmpty()) {
                    put("purposeConsents", JSONArray(input.consent.purposeConsents))
                }
                put("withdrawn", input.consent.withdrawn)
                put("denied", input.consent.denied)
            })
            if (!input.keywords.isNullOrEmpty()) {
                put("keywords", JSONArray(input.keywords))
            }
        }

        val httpRes = postProtectedJson(
            path = "/v1/ad/request",
            body = body,
            zoneId = input.zoneId,
            overrideBrandId = effectiveBrand,
            appIdOverride = effectiveAppId,
        )
        val status = httpRes.status
        if (status == 204) {
            return AdResult.NoFill
        }
        val text = httpRes.bodyText
        if (status != 200) {
            throw IllegalStateException("ad request failed: HTTP $status")
        }
        val root = JSONObject(text)
        val d = root.optJSONObject("decision")
        val topPassback = root.optBoolean("passback", false)
        val decPassback = d?.optBoolean("passback", false) == true
        val rawPassbackHtml = root.optString("passback_html").ifEmpty {
            d?.optString("passbackHtml").orEmpty().ifEmpty { d?.optString("passback_html").orEmpty() }
        }
        if (topPassback || decPassback || (rawPassbackHtml.isNotEmpty() && !root.optBoolean("fill", true))) {
            val safePb = sanitizePassbackHtml(rawPassbackHtml)
            return AdResult.Passback(
                passbackHtml = safePb,
                width = d?.optInt("width", input.width ?: 300) ?: (input.width ?: 300),
                height = d?.optInt("height", input.height ?: 250) ?: (input.height ?: 250),
                reason = root.optString("reason", d?.optString("reason", "no_fill") ?: "no_fill"),
            )
        }
        if (d == null) {
            throw IllegalStateException("malformed decision")
        }
        val trk = d.getJSONObject("trackers")
        val compObj = d.optJSONObject("compliance")
        val compliance = compObj?.let { parseCompliance(it) }
        val styleObj = d.optJSONObject("style")
        val styleTokens = styleObj?.let { AdsosStyleTokens.parse(it) }
        val zcObj = d.optJSONObject("zoneControls") ?: d.optJSONObject("zone_controls")
        val zoneControls = zcObj?.let { parseZoneControls(it) }
        val rpObj = d.optJSONObject("rewardPolicy") ?: d.optJSONObject("reward_policy")
        val rewardPolicy = rpObj?.let { parseRewardPolicy(it) }
        val promoCode = d.optString("promoCode").ifEmpty { d.optString("promo_code") }.trim().takeIf { it.isNotEmpty() }
        val products = parseProducts(d.optJSONArray("products"))
        val hideAfterClickSec = when {
            d.has("hideAfterClickSec") -> d.optInt("hideAfterClickSec", 0)
            d.has("hide_after_click_sec") -> d.optInt("hide_after_click_sec", 0)
            else -> 0
        }.coerceAtLeast(0)
        val seed = d.optString("viewAnchorToken").ifEmpty { d.optString("view_anchor_token") }.takeIf { it.isNotEmpty() }
        return AdResult.Filled(
            Decision(
                requestId = d.optString("requestId", requestId),
                auctionId = d.optString("auctionId"),
                campaignId = d.getString("campaignId"),
                creativeId = d.getString("creativeId"),
                billingModel = d.optString("billingModel"),
                format = d.optString("format"),
                width = d.optInt("width"),
                height = d.optInt("height"),
                kind = d.optString("kind"),
                html = d.optString("html").takeIf { it.isNotEmpty() },
                imageUrl = d.optString("imageUrl").takeIf { it.isNotEmpty() },
                videoUrl = d.optString("videoUrl").takeIf { it.isNotEmpty() },
                bundleUrl = d.optString("bundleUrl").takeIf { it.isNotEmpty() },
                impressionUrl = absolute(trk.getString("impression")),
                viewabilityUrl = absolute(trk.getString("viewability")),
                clickUrl = absolute(trk.getString("click")),
                landingUrl = d.optString("landingUrl"),
                deepLinkUrl = d.optString("deepLinkUrl").takeIf { it.isNotEmpty() },
                clickId = d.optString("clickId").ifEmpty { d.optString("click_id") }.takeIf { it.isNotEmpty() },
                resolvedLandingUrl = d.optString("resolvedLandingUrl").ifEmpty { d.optString("resolved_landing_url") }.takeIf { it.isNotEmpty() },
                resolvedDeepLinkUrl = d.optString("resolvedDeepLinkUrl").ifEmpty { d.optString("resolved_deep_link_url") }.takeIf { it.isNotEmpty() },
                clickRedirectUrl = d.optString("clickRedirectUrl").ifEmpty { d.optString("click_redirect_url") }.takeIf { it.isNotEmpty() }?.let { absolute(it) },
                clickNavigationMode = d.optString("clickNavigationMode").ifEmpty { d.optString("click_navigation_mode") }.takeIf { it.isNotEmpty() },
                viewAnchorToken = seed,
                compliance = compliance,
                title = d.optString("title").takeIf { it.isNotEmpty() },
                body = d.optString("body").takeIf { it.isNotEmpty() },
                cta = d.optString("cta").takeIf { it.isNotEmpty() },
                sponsor = d.optString("sponsor").takeIf { it.isNotEmpty() },
                iconUrl = d.optString("iconUrl").ifEmpty { d.optString("icon_url") }.takeIf { it.isNotEmpty() },
                style = styleTokens,
                zoneControls = zoneControls,
                rewardPolicy = rewardPolicy,
                promoCode = promoCode,
                products = products,
                hideAfterClickSec = hideAfterClickSec,
            ),
        )
    }

    fun parseZoneControls(obj: JSONObject): ZoneControls {
        fun optStr(vararg keys: String): String? {
            for (k in keys) {
                if (obj.has(k) && !obj.isNull(k)) {
                    val v = obj.optString(k, "").trim()
                    if (v.isNotEmpty()) return v
                }
            }
            return null
        }
        fun optIntVal(vararg keys: String): Int? {
            for (k in keys) {
                if (obj.has(k) && !obj.isNull(k)) return obj.optInt(k)
            }
            return null
        }
        fun optBoolVal(vararg keys: String): Boolean? {
            for (k in keys) {
                if (obj.has(k) && !obj.isNull(k)) return obj.optBoolean(k)
            }
            return null
        }
        return ZoneControls(
            themeMode = optStr("themeMode", "theme_mode").orEmpty(),
            bgColor = optStr("bgColor", "bg_color"),
            textColor = optStr("textColor", "text_color"),
            accentColor = optStr("accentColor", "accent_color"),
            borderRadiusPx = optIntVal("borderRadiusPx", "border_radius_px"),
            fontFamily = optStr("fontFamily", "font_family"),
            autoRefreshSec = optIntVal("autoRefreshSec", "auto_refresh_sec"),
            lazyLoadMarginPx = optIntVal("lazyLoadMarginPx", "lazy_load_margin_px"),
            maxAdsPerPage = optIntVal("maxAdsPerPage", "max_ads_per_page"),
            closeable = optBoolVal("closeable"),
            closeDelaySec = optIntVal("closeDelaySec", "close_delay_sec")?.coerceIn(0, 5),
            videoStartMuted = optBoolVal("videoStartMuted", "video_start_muted"),
            responsiveScale = optBoolVal("responsiveScale", "responsive_scale"),
            appNativeRequireViewport1px = optBoolVal(
                "appNativeRequireViewport1px",
                "app_native_require_viewport_1px_before_imp",
                "app_native_require_viewport_1px",
            ),
            vastExternalCpmTrigger = optStr("vastExternalCpmTrigger", "vast_external_cpm_trigger"),
            gamAdUnit = optStr("gamAdUnit", "gam_ad_unit"),
        )
    }

    fun parseRewardPolicy(obj: JSONObject): RewardPolicy? {
        val item = obj.optString("rewardItem").ifEmpty { obj.optString("reward_item") }.trim()
        val amount = when {
            obj.has("rewardAmount") -> obj.optInt("rewardAmount", 0)
            obj.has("reward_amount") -> obj.optInt("reward_amount", 0)
            else -> 0
        }
        if (item.isEmpty() && amount <= 0) return null
        return RewardPolicy(
            rewardItem = item.ifEmpty { "Reward" },
            rewardAmount = if (amount > 0) amount else 1,
            verifyMode = obj.optString("verifyMode").ifEmpty { obj.optString("verify_mode") }.trim().takeIf { it.isNotEmpty() },
        )
    }

    fun parseProducts(arr: JSONArray?): List<ProductItem> {
        if (arr == null || arr.length() == 0) return emptyList()
        val out = ArrayList<ProductItem>(arr.length())
        for (i in 0 until arr.length()) {
            val item = arr.optJSONObject(i) ?: continue
            val skuId = item.optString("skuId").ifEmpty { item.optString("sku_id") }.trim()
            val title = item.optString("title").trim()
            if (skuId.isEmpty() && title.isEmpty()) continue
            out.add(
                ProductItem(
                    skuId = skuId,
                    title = title,
                    imageUrl = item.optString("imageUrl").ifEmpty { item.optString("image_url") }.trim().takeIf { it.isNotEmpty() },
                    price = item.optString("price").trim().takeIf { it.isNotEmpty() },
                    originalPrice = item.optString("originalPrice").ifEmpty { item.optString("original_price") }.trim().takeIf { it.isNotEmpty() },
                    discountText = item.optString("discountText").ifEmpty { item.optString("discount_text") }.trim().takeIf { it.isNotEmpty() },
                    landingUrl = item.optString("landingUrl").ifEmpty { item.optString("landing_url") }.trim().takeIf { it.isNotEmpty() },
                    availability = item.optString("availability").trim().takeIf { it.isNotEmpty() },
                ),
            )
        }
        return out
    }

    private fun jsonStringList(arr: JSONArray?): List<String> {
        if (arr == null) return emptyList()
        val out = ArrayList<String>(arr.length())
        for (i in 0 until arr.length()) {
            val s = arr.optString(i, "")
            if (s.isNotEmpty()) out.add(s)
        }
        return out
    }

    fun parseCompliance(obj: JSONObject): ComplianceDecision = ComplianceDecision(
        matchedPacks = jsonStringList(obj.optJSONArray("matched_packs")),
        matchedPackVersions = jsonStringList(obj.optJSONArray("matched_pack_versions")),
        partyCountries = jsonStringList(obj.optJSONArray("party_countries")),
        privacyMode = obj.optString("privacy_mode", "contextual_only"),
        adLabelRequired = obj.optBoolean("ad_label_required", false),
        adLabelText = obj.optString("ad_label_text", ""),
        oneClickCloseRequired = obj.optBoolean("one_click_close_required", false),
        whyThisAdRequired = obj.optBoolean("why_this_ad_required", false),
        whyThisAdUrl = obj.optString("why_this_ad_url", ""),
        aiGenerated = obj.optBoolean("ai_generated", false),
        aiDisclosureText = obj.optString("ai_disclosure_text", ""),
        algorithmFilingId = obj.optString("algorithm_filing_id", ""),
        doNotSellLink = obj.optBoolean("do_not_sell_link", false),
        dataResidencyRegion = obj.optString("data_residency_region", ""),
        crossBorderConsentRequired = obj.optBoolean("cross_border_consent_required", false),
        allowHttpLandingUrls = obj.optBoolean("allow_http_landing_urls", false),
    )

    fun resolveComplianceUiStrings(decision: Decision, locale: String = "en"): Map<String, String> {
        val pack = COMPLIANCE_I18N_LABELS[locale] ?: COMPLIANCE_I18N_LABELS["en"]!!
        val c = decision.compliance
        return mapOf(
            "adLabel" to (c?.adLabelText?.takeIf { it.isNotEmpty() } ?: pack["adLabel"] ?: "Sponsored"),
            "whyThisAd" to (pack["whyThisAd"] ?: "Why this ad"),
            "whyThisAdUrl" to (c?.whyThisAdUrl ?: ""),
            "doNotSell" to (pack["doNotSell"] ?: "Do Not Sell My Info"),
            "aiLabel" to (c?.aiDisclosureText?.takeIf { it.isNotEmpty() } ?: pack["aiLabel"] ?: "AI-generated"),
            "reportOrMute" to (pack["reportOrMute"] ?: "Report / Mute"),
            "feedbackSubmitted" to (pack["feedbackSubmitted"] ?: "Feedback submitted"),
            "closeAd" to (pack["closeAd"] ?: "Close"),
        )
    }

    data class VmapAdBreak(
        val breakId: String,
        val timeOffset: String,
        val breakType: String,
        val adTagUri: String,
    )

    fun buildVmapUrl(
        siteId: String,
        zoneId: String,
        consent: Consent = Consent(),
        overrideBrandId: String? = null,
    ): String {
        val sb = StringBuilder("$base/v1/vmap?site=$siteId&zone=$zoneId&consent_region=${consent.region}")
        val effectiveBrand = resolveEffectiveBrand(overrideBrandId)
        if (effectiveBrand.isNotEmpty()) sb.append("&brand_id=").append(Uri.encode(effectiveBrand))
        consent.tcf?.let { sb.append("&tcf=").append(Uri.encode(it)) }
        consent.gpp?.let { sb.append("&gpp=").append(Uri.encode(it)) }
        if (consent.withdrawn) sb.append("&consent_withdrawn=1")
        if (consent.denied) sb.append("&consent_denied=1")
        return sb.toString()
    }

    fun parseVmapAdBreaks(vmapXml: String): List<VmapAdBreak> {
        val out = ArrayList<VmapAdBreak>()
        val breakRe = Regex("<(?:vmap:)?AdBreak\\b([^>]*)>([\\s\\S]*?)</(?:vmap:)?AdBreak>", RegexOption.IGNORE_CASE)
        val attrRe = { attrs: String, name: String ->
            Regex("""$name\s*=\s*"([^"]*)"""", RegexOption.IGNORE_CASE).find(attrs)?.groupValues?.get(1) ?: ""
        }
        val tagRe = Regex("<(?:vmap:)?AdTagURI\\b[^>]*>(?:\\s*<!\\[CDATA\\[([\\s\\S]*?)\\]\\]>\\s*|([\\s\\S]*?))</(?:vmap:)?AdTagURI>", RegexOption.IGNORE_CASE)
        for (m in breakRe.findAll(vmapXml)) {
            val attrs = m.groupValues[1]
            val body = m.groupValues[2]
            val uriMatch = tagRe.find(body) ?: continue
            val uri = (uriMatch.groupValues[1].ifEmpty { uriMatch.groupValues[2] }).trim()
            if (uri.isNotEmpty()) {
                out.add(
                    VmapAdBreak(
                        breakId = attrRe(attrs, "breakId").ifEmpty { "break_${out.size + 1}" },
                        timeOffset = attrRe(attrs, "timeOffset").ifEmpty { "start" },
                        breakType = attrRe(attrs, "breakType").ifEmpty { "linear" },
                        adTagUri = uri,
                    ),
                )
            }
        }
        return out
    }

    fun buildVastUrl(
        siteId: String,
        zoneId: String,
        placement: String = "in_stream",
        consent: Consent = Consent(),
        overrideBrandId: String? = null,
    ): String {
        val sb = StringBuilder("$base/v1/vast?site=$siteId&zone=$zoneId&placement=$placement&consent_region=${consent.region}")
        val effectiveBrand = resolveEffectiveBrand(overrideBrandId)
        if (effectiveBrand.isNotEmpty()) sb.append("&brand_id=").append(Uri.encode(effectiveBrand))
        consent.tcf?.let { sb.append("&tcf=").append(Uri.encode(it)) }
        consent.gpp?.let { sb.append("&gpp=").append(Uri.encode(it)) }
        if (consent.withdrawn) sb.append("&consent_withdrawn=1")
        if (consent.denied) sb.append("&consent_denied=1")
        return sb.toString()
    }

    fun parseProof(trackerUrl: String): TrackerProof {
        val uri = Uri.parse(trackerUrl)
        return TrackerProof(
            rid = uri.getQueryParameter("rid") ?: "",
            exp = uri.getQueryParameter("exp") ?: "",
            sig = uri.getQueryParameter("sig") ?: "",
        )
    }

    fun postEventsBatchWithResult(events: List<JSONObject>, overrideBrandId: String? = null): BatchTrackResult {
        val payload = JSONObject().apply { put("events", JSONArray(events)) }
        val httpRes = postProtectedJson(
            path = "/v1/events/batch",
            body = payload,
            overrideBrandId = overrideBrandId,
        )
        val code = httpRes.status
        val text = httpRes.bodyText
        var sig = ""
        var firstAt = ""
        runCatching {
            val root = JSONObject(text)
            val first = root.optJSONArray("results")?.optJSONObject(0)
            sig = first?.optString("view_anchor_sig", "") ?: root.optString("view_anchor_sig", "")
            firstAt = first?.optString("first_viewable_at", "") ?: root.optString("first_viewable_at", "")
        }
        return BatchTrackResult(status = code, viewAnchorSig = sig, firstViewableAt = firstAt)
    }

    fun postEventsBatch(events: List<JSONObject>, overrideBrandId: String? = null): Int =
        postEventsBatchWithResult(events, overrideBrandId).status

    fun trackImpression(decision: Decision, rendered: Boolean = true): Int =
        trackImpressionWithAnchor(decision, rendered).status

    fun trackImpressionWithAnchor(decision: Decision, rendered: Boolean = true): BatchTrackResult {
        if (decision.passback) return BatchTrackResult(204)
        val proof = parseProof(decision.impressionUrl)
        return postEventsBatchWithResult(
            listOf(
                JSONObject().apply {
                    put("request_id", proof.rid)
                    put("event_type", "impression")
                    put("exp", proof.exp)
                    put("sig", proof.sig)
                    put("rendered", rendered)
                },
            ),
        )
    }

    fun trackViewability(
        decision: Decision,
        visibleRatioBps: Int,
        continuousVisibleMs: Long,
        pageVisible: Boolean = true,
        viewAnchorSig: String? = null,
        firstViewableAt: String? = null,
    ): Int = trackViewabilityWithAnchor(
        decision, visibleRatioBps, continuousVisibleMs, pageVisible, viewAnchorSig, firstViewableAt
    ).status

    fun trackViewabilityWithAnchor(
        decision: Decision,
        visibleRatioBps: Int,
        continuousVisibleMs: Long,
        pageVisible: Boolean = true,
        viewAnchorSig: String? = null,
        firstViewableAt: String? = null,
    ): BatchTrackResult {
        if (decision.passback) return BatchTrackResult(204)
        val proof = parseProof(decision.viewabilityUrl)
        val anchorSig = viewAnchorSig?.takeIf { it.isNotEmpty() } ?: decision.viewAnchorToken.orEmpty()
        return postEventsBatchWithResult(
            listOf(
                JSONObject().apply {
                    put("request_id", proof.rid)
                    put("event_type", "viewability")
                    put("exp", proof.exp)
                    put("sig", proof.sig)
                    put("visible_ratio_bps", visibleRatioBps)
                    put("continuous_visible_ms", continuousVisibleMs)
                    put("page_visible", pageVisible)
                    put("occluded", false)
                    if (anchorSig.isNotEmpty()) put("view_anchor_sig", anchorSig)
                    if (!firstViewableAt.isNullOrEmpty()) put("first_viewable_at", firstViewableAt)
                },
            ),
        )
    }

    fun trackClick(
        decision: Decision,
        timeToClickMs: Long = 0L,
        visibleRatioBps: Int = 10000,
        pageVisible: Boolean = true,
    ): Int {
        if (decision.passback) return 204
        val proof = parseProof(decision.clickUrl)
        return postEventsBatch(
            listOf(
                JSONObject().apply {
                    put("request_id", proof.rid)
                    if (!decision.clickId.isNullOrEmpty()) put("event_id", decision.clickId)
                    put("event_type", "click")
                    put("exp", proof.exp)
                    put("sig", proof.sig)
                    put("time_to_click_ms", timeToClickMs)
                    put("visible_ratio_bps", visibleRatioBps)
                    put("page_visible", pageVisible)
                },
            ),
        )
    }

    data class RewardClaimResult(
        val status: Int,
        val rewardClaimed: Boolean,
        val rewardStatus: String = "",
        val rewardId: String = "",
    )

    fun trackRewardComplete(
        decision: Decision,
        completionPctBps: Int = 10000,
        eventType: String? = null,
    ): RewardClaimResult {
        if (decision.passback) return RewardClaimResult(204, false, "passback", "")
        val trackerUrl = decision.viewabilityUrl.ifEmpty { decision.impressionUrl }
        val proof = parseProof(trackerUrl)
        val reqKey = decision.requestId.ifEmpty { proof.rid }.trim()
        if (reqKey.isNotEmpty() && claimedRewardRequests.contains(reqKey)) {
            return RewardClaimResult(200, false, "replay", "")
        }
        val evType = eventType ?: if (!decision.videoUrl.isNullOrBlank()) "vast_complete" else "reward_complete"
        val payload = JSONObject().put(
            "events",
            JSONArray().put(
                JSONObject().apply {
                    put("request_id", proof.rid)
                    put("event_type", evType)
                    put("exp", proof.exp)
                    put("sig", proof.sig)
                    put("completion_pct_bps", completionPctBps)
                    put("visible_ratio_bps", 10000)
                    put("page_visible", true)
                },
            ),
        )
        val httpRes = postProtectedJson(
            path = "/v1/events/batch",
            body = payload,
            overrideBrandId = null,
        )
        val code = httpRes.status
        val text = httpRes.bodyText
        val httpOk = code in 200..299
        var explicitClaim: Boolean? = null
        var rewardStatus = ""
        var rewardId = ""
        var bodyFail = false
        var isBillingReplay = false
        runCatching {
            val root = JSONObject(text)
            val first = root.optJSONArray("results")?.optJSONObject(0) ?: root
            if (first.has("reward_claimed")) explicitClaim = first.optBoolean("reward_claimed")
            else if (root.has("reward_claimed")) explicitClaim = root.optBoolean("reward_claimed")
            rewardStatus = (first.optString("reward_status", "").ifEmpty { root.optString("reward_status", "") }).lowercase()
            rewardId = first.optString("reward_id", "").ifEmpty { root.optString("reward_id", "") }
            bodyFail = (first.has("ok") && !first.optBoolean("ok", true)) || (root.has("ok") && !root.optBoolean("ok", true))
            isBillingReplay = first.optBoolean("replay", false)
            val reasons = first.optJSONArray("reasons")
            if (reasons != null) {
                for (i in 0 until reasons.length()) {
                    if (reasons.optString(i).equals("duplicate_completion", ignoreCase = true)) {
                        isBillingReplay = true
                    }
                }
            }
        }
        val isRewardReplay = rewardStatus == "replay"
        val rejected = !httpOk || explicitClaim == false || rewardStatus == "rejected" || rewardStatus == "denied" || rewardStatus == "invalid" || rewardStatus == "failed" || bodyFail
        val strictVerify = decision.rewardPolicy?.verifyMode?.equals("server_strict", ignoreCase = true) == true
        val freshRewardClaim = explicitClaim == true || rewardStatus == "claimed"
        val claimed = !rejected && !isRewardReplay && (freshRewardClaim || (!isBillingReplay && !strictVerify && explicitClaim == null && httpOk))
        if (claimed && reqKey.isNotEmpty()) {
            claimedRewardRequests.add(reqKey)
        }
        val effectiveStatus = rewardStatus.ifEmpty { if (isRewardReplay || (isBillingReplay && !freshRewardClaim)) "replay" else "" }
        return RewardClaimResult(code, claimed, effectiveStatus, rewardId)
    }

    fun reportAdFeedback(
        decision: Decision?,
        reasonCode: String = "misleading",
        action: String = "report",
        comment: String = "",
        pageUrl: String = "",
        userKey: String = "",
        siteId: String = "",
        zoneId: String = "",
        publisherId: String = "",
        overrideBrandId: String? = null,
    ): Int {
        val effectiveBrand = resolveEffectiveBrand(overrideBrandId)
        val payload = JSONObject().apply {
            if (effectiveBrand.isNotEmpty()) put("brand_id", effectiveBrand)
            put("request_id", decision?.requestId ?: "")
            put("campaign_id", decision?.campaignId ?: "")
            put("creative_id", decision?.creativeId ?: "")
            put("site_id", siteId)
            put("zone_id", zoneId)
            put("publisher_id", publisherId)
            put("reason_code", reasonCode)
            put("action", action)
            if (comment.isNotEmpty()) put("comment", comment)
            if (pageUrl.isNotEmpty()) put("page_url", pageUrl)
            if (userKey.isNotEmpty()) put("user_key", userKey)
        }
        val conn = openSecureConnection("$base/v1/public/ad-feedback")
        conn.requestMethod = "POST"
        conn.doOutput = true
        conn.connectTimeout = 5_000
        conn.readTimeout = 10_000
        conn.setRequestProperty("Content-Type", "application/json")
        if (effectiveBrand.isNotEmpty()) {
            conn.setRequestProperty("X-AdsOS-Brand-ID", effectiveBrand)
        }
        conn.outputStream.use { it.write(payload.toString().toByteArray(Charsets.UTF_8)) }
        val code = conn.responseCode
        conn.disconnect()
        return code
    }

    fun submitCmpReceipt(
        siteId: String,
        consentMode: String,
        region: String = "NONE",
        gdprApplies: Boolean = false,
        tcfString: String = "",
        usPrivacy: String = "",
        gppString: String = "",
        userKey: String = "",
        zoneId: String = "",
        cmpVendor: String = "",
        receiptId: String = "",
        receiptToken: String = "",
        overrideBrandId: String? = null,
    ): CmpReceiptResult {
        val effectiveBrand = resolveEffectiveBrand(overrideBrandId)
        val payload = JSONObject().apply {
            if (effectiveBrand.isNotEmpty()) put("brand_id", effectiveBrand)
            if (receiptId.isNotEmpty()) put("receipt_id", receiptId)
            if (receiptToken.isNotEmpty()) put("receipt_token", receiptToken)
            put("site_id", siteId)
            if (zoneId.isNotEmpty()) put("zone_id", zoneId)
            if (userKey.isNotEmpty()) put("user_key", userKey)
            if (cmpVendor.isNotEmpty()) put("cmp_vendor", cmpVendor)
            put("consent_mode", consentMode)
            put("region", region)
            put("gdpr_applies", gdprApplies)
            if (tcfString.isNotEmpty()) put("tcf_string", tcfString)
            if (usPrivacy.isNotEmpty()) put("us_privacy", usPrivacy)
            if (gppString.isNotEmpty()) put("gpp_string", gppString)
        }
        val conn = openSecureConnection("$base/v1/public/cmp/receipt")
        conn.requestMethod = "POST"
        conn.doOutput = true
        conn.connectTimeout = 5_000
        conn.readTimeout = 10_000
        conn.setRequestProperty("Content-Type", "application/json")
        if (effectiveBrand.isNotEmpty()) {
            conn.setRequestProperty("X-AdsOS-Brand-ID", effectiveBrand)
        }
        conn.outputStream.use { it.write(payload.toString().toByteArray(Charsets.UTF_8)) }
        val code = conn.responseCode
        val text = (if (code in 200..299) conn.inputStream else conn.errorStream)
            ?.bufferedReader(Charsets.UTF_8)?.use { it.readText() } ?: ""
        conn.disconnect()
        var rId = receiptId
        var rTok = receiptToken
        if (text.isNotBlank()) {
            runCatching {
                val obj = JSONObject(text)
                val rid = obj.optString("receipt_id").ifEmpty { obj.optString("receiptId") }
                val rtok = obj.optString("receipt_token").ifEmpty { obj.optString("receiptToken") }
                if (rid.isNotEmpty()) rId = rid
                if (rtok.isNotEmpty()) rTok = rtok
            }
        }
        return CmpReceiptResult(
            status = code,
            receiptId = rId,
            receiptToken = rTok,
        )
    }

    fun releaseOnNoRender(decision: Decision, reason: String = "no_render"): Int {
        if (decision.passback) return 204
        val proof = parseProof(decision.impressionUrl)
        val payload = JSONObject().apply {
            put("request_id", proof.rid)
            put("exp", proof.exp)
            put("sig", proof.sig)
            put("reason", reason)
        }
        return postProtectedJson(
            path = "/v1/reservations/release",
            body = payload,
            overrideBrandId = null,
        ).status
    }

    private fun injectClickIdQuery(rawUrl: String, clickId: String?): String {
        val cid = clickId?.trim().orEmpty()
        if (rawUrl.isBlank() || cid.isEmpty()) return rawUrl
        if (rawUrl.contains("cid=")) return rawUrl
        val sep = if (rawUrl.contains("?")) "&" else "?"
        return "$rawUrl${sep}cid=${Uri.encode(cid)}"
    }

    fun resolveDualTrackClick(decision: Decision): DualTrackClickResolution? {
        val mode = decision.clickNavigationMode?.trim()?.lowercase().orEmpty()
        val cid = decision.clickId.orEmpty()
        val deepLink = (decision.resolvedDeepLinkUrl ?: decision.deepLinkUrl)?.trim().orEmpty()
        val landing = (decision.resolvedLandingUrl ?: decision.landingUrl).trim()
        val redirectUrl = decision.clickRedirectUrl?.trim().orEmpty()
        val allowHttpLanding = decision.compliance?.allowHttpLandingUrls == true
        val isHttpLanding = landing.startsWith("https://", ignoreCase = true) ||
            (allowHttpLanding && landing.startsWith("http://", ignoreCase = true))

        if (mode == "redirect" || (mode.isEmpty() && deepLink.isEmpty() && redirectUrl.isNotEmpty() && isHttpLanding)) {
            if (isSecurePlatformUrl(redirectUrl)) {
                return DualTrackClickResolution(mode = "redirect", url = redirectUrl, shouldPostAsyncClick = false, clickId = cid)
            }
        }
        val safeTarget = resolveSafeLanding(decision) ?: return null
        return DualTrackClickResolution(
            mode = "direct_async",
            url = injectClickIdQuery(safeTarget, cid),
            shouldPostAsyncClick = true,
            clickId = cid,
        )
    }

    fun resolveSafeLanding(decision: Decision): String? {
        val allowHttpLanding = decision.compliance?.allowHttpLandingUrls == true
        fun isAllowedLanding(raw: String): Boolean {
            val s = raw.trim()
            if (s.isEmpty()) return false
            val low = s.lowercase()
            if (low.startsWith("javascript:") || low.startsWith("data:") || low.startsWith("vbscript:") || low.startsWith("//") || low.startsWith("file:")) {
                return false
            }
            if (low.startsWith("https://")) return true
            if (low.startsWith("http://")) return allowHttpLanding
            return true // non-web app deep link scheme (e.g. myapp://)
        }
        val target = decision.resolvedDeepLinkUrl ?: decision.deepLinkUrl ?: decision.resolvedLandingUrl ?: decision.landingUrl
        if (isAllowedLanding(target)) return target.trim()
        val fb = (decision.resolvedLandingUrl ?: decision.landingUrl).trim()
        return fb.takeIf { it.startsWith("https://", ignoreCase = true) || (allowHttpLanding && it.startsWith("http://", ignoreCase = true)) }
    }

    fun attestAndBuildDeviceAttestation(
        publisherId: String,
        appId: String,
        tokenProvider: (nonceId: String) -> String,
        deviceVerdicts: List<String> = listOf("MEETS_DEVICE_INTEGRITY"),
    ): DeviceAttestation {
        val nonceId = requestAttestationChallenge(publisherId, appId, "android")
        val proof = tokenProvider(nonceId)
        verifyPlayIntegrity(publisherId, appId, nonceId, proof, deviceVerdicts)
        return DeviceAttestation(
            kind = "play_integrity",
            token = proof,
            timestamp = System.currentTimeMillis() / 1000L,
            appId = appId,
        )
    }

    fun attestWithPlayIntegrity(
        publisherId: String,
        appId: String,
        zoneId: String = "",
        coordinator: AdsosPlayIntegrity.Coordinator? = playIntegrityCoordinator,
        deviceVerdicts: List<String> = listOf("MEETS_DEVICE_INTEGRITY"),
    ): DeviceAttestation {
        val coord = requireNotNull(coordinator) { "AdsosPlayIntegrity.Coordinator must be configured" }
        val nonceId = requestAttestationChallenge(publisherId, appId, "android")
        val tsMs = nowMsProvider() + clockOffsetMs
        val (tokenRes, att) = coord.obtainAttestation(
            brandId = resolveEffectiveBrand(null),
            appId = appId,
            zoneId = zoneId,
            nonce = nonceId,
            tsMs = tsMs,
        )
        val piTok = tokenRes.token
        verifyPlayIntegrity(
            publisherId = publisherId,
            appId = appId,
            nonceId = nonceId,
            token = piTok,
            deviceVerdicts = deviceVerdicts,
            requestHash = tokenRes.requestHash,
            attestationKind = tokenRes.kind,
        )
        return att
    }

    fun requestAttestationChallenge(publisherId: String, appId: String, platform: String = "android"): String {
        val payload = JSONObject().apply {
            put("platform", platform)
            put("publisher_id", publisherId)
            put("app_id", appId)
        }
        val res = postProtectedJson(
            path = "/v1/attestation/challenge",
            body = payload,
            overrideBrandId = null,
            appIdOverride = appId,
        )
        return runCatching { JSONObject(res.bodyText).optString("nonce_id", "") }.getOrDefault("")
    }

    fun verifyPlayIntegrity(
        publisherId: String,
        appId: String,
        nonceId: String,
        token: String,
        deviceVerdicts: List<String> = listOf("MEETS_DEVICE_INTEGRITY"),
        requestHash: String = "",
        attestationKind: String = AdsosPlayIntegrity.KIND_PLAY_INTEGRITY,
    ): Int {
        val payload = JSONObject().apply {
            put("platform", "android")
            put("publisher_id", publisherId)
            put("app_id", appId)
            put("nonce_id", nonceId)
            put("token", token)
            put("device_verdicts", JSONArray(deviceVerdicts))
            if (requestHash.isNotBlank()) put("request_hash", requestHash)
            if (attestationKind.isNotBlank()) put("attestation_kind", attestationKind)
        }
        return postProtectedJson(
            path = "/v1/attestation/verify",
            body = payload,
            overrideBrandId = null,
            appIdOverride = appId,
        ).status
    }

    fun sendGameHeartbeat(decision: Decision, playIntegrityVerified: Boolean = true, packageMatch: Boolean = true): Int {
        val proof = parseProof(decision.viewabilityUrl)
        return postEventsBatch(
            listOf(
                JSONObject().apply {
                    put("request_id", proof.rid)
                    put("event_type", "viewability")
                    put("exp", proof.exp)
                    put("sig", proof.sig)
                    put("publisher_type", "in_game")
                    put("visible_ratio_bps", 10000)
                    put("continuous_visible_ms", 1000)
                    put("page_visible", true)
                    put(
                        "type_signals",
                        JSONObject().apply {
                            put(
                                "play_integrity",
                                JSONObject().apply {
                                    put("verified", playIntegrityVerified)
                                    put("app_recognition", "PLAY_RECOGNIZED")
                                    put("device_verdicts", JSONArray(listOf("MEETS_DEVICE_INTEGRITY")))
                                    put("package_match", packageMatch)
                                },
                            )
                        },
                    )
                },
            ),
        )
    }

    fun absolute(path: String): String {
        val trimmed = path.trim()
        if (trimmed.startsWith("https://", ignoreCase = true) || trimmed.startsWith("http://", ignoreCase = true)) {
            return requireSecurePlatformUrl(trimmed)
        }
        return base + trimmed
    }
}
