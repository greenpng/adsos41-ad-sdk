package io.adsos.sdk

import android.view.View
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import java.io.BufferedInputStream
import java.io.ByteArrayOutputStream
import java.io.InputStream
import java.net.InetAddress
import java.net.ServerSocket
import java.net.SocketException
import java.util.concurrent.CopyOnWriteArrayList
import kotlin.concurrent.thread

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class AdsosClientTest {
    private data class RecordedCall(val method: String, val path: String, val body: String)

    private class MiniHttpServer(
        private val handler: (String, String, String) -> Pair<Int, String>,
    ) {
        private val serverSocket = ServerSocket(0, 16, InetAddress.getByName("127.0.0.1"))
        val port: Int get() = serverSocket.localPort
        val calls = CopyOnWriteArrayList<RecordedCall>()

        private val worker = thread(isDaemon = true) {
            while (!serverSocket.isClosed) {
                val sock = try {
                    serverSocket.accept()
                } catch (_: SocketException) {
                    break
                }
                try {
                    sock.soTimeout = 5000
                    val inp = BufferedInputStream(sock.getInputStream())
                    val reqLine = readAsciiLine(inp) ?: ""
                    val parts = reqLine.split(" ")
                    val method = parts.getOrNull(0) ?: "GET"
                    val rawTarget = parts.getOrNull(1) ?: "/"
                    val path = rawTarget.substringBefore("?")
                    var contentLength = 0
                    while (true) {
                        val line = readAsciiLine(inp) ?: break
                        if (line.isEmpty()) break
                        val idx = line.indexOf(':')
                        if (idx > 0 && line.substring(0, idx).trim().equals("Content-Length", ignoreCase = true)) {
                            contentLength = line.substring(idx + 1).trim().toIntOrNull() ?: 0
                        }
                    }
                    val bodyBytes = ByteArray(contentLength)
                    var read = 0
                    while (read < contentLength) {
                        val n = inp.read(bodyBytes, read, contentLength - read)
                        if (n <= 0) break
                        read += n
                    }
                    val bodyStr = String(bodyBytes, 0, read, Charsets.UTF_8)
                    calls.add(RecordedCall(method, path, bodyStr))

                    val (code, resp) = handler(method, path, bodyStr)
                    val out = sock.getOutputStream()
                    if (code == 204) {
                        out.write("HTTP/1.1 204 No Content\r\nConnection: close\r\n\r\n".toByteArray(Charsets.US_ASCII))
                    } else {
                        val respBytes = resp.toByteArray(Charsets.UTF_8)
                        val hdr = "HTTP/1.1 $code OK\r\nContent-Type: application/json\r\nContent-Length: ${respBytes.size}\r\nConnection: close\r\n\r\n"
                        out.write(hdr.toByteArray(Charsets.US_ASCII))
                        out.write(respBytes)
                    }
                    out.flush()
                } finally {
                    runCatching { sock.close() }
                }
            }
        }

        private fun readAsciiLine(inp: InputStream): String? {
            val buf = ByteArrayOutputStream()
            while (true) {
                val b = inp.read()
                if (b == -1) return if (buf.size() == 0) null else buf.toString(Charsets.US_ASCII.name())
                if (b == '\n'.code) break
                if (b != '\r'.code) buf.write(b)
            }
            return buf.toString(Charsets.US_ASCII.name())
        }

        fun close() {
            runCatching { serverSocket.close() }
            worker.join(1000)
        }
    }

    private fun startMockServer(
        onAdRequest: (JSONObject) -> Pair<Int, String> = { req ->
            val rid = req.optString("requestId", "and_test")
            200 to JSONObject().apply {
                put("ok", true)
                put(
                    "decision",
                    JSONObject().apply {
                        put("requestId", rid)
                        put("auctionId", "auc_1")
                        put("campaignId", "cmp_1")
                        put("creativeId", "cre_1")
                        put("billingModel", "CPM")
                        put("format", "banner")
                        put("width", 320)
                        put("height", 50)
                        put("kind", "html")
                        put("html", "<div>Ad</div>")
                        put("landingUrl", "https://advertiser.example/landing")
                        put(
                            "trackers",
                            JSONObject().apply {
                                put("impression", "/v1/imp?rid=$rid&exp=1999999999&sig=sigimp")
                                put("viewability", "/v1/view?rid=$rid&exp=1999999999&sig=sigview")
                                put("click", "/v1/click?rid=$rid&exp=1999999999&sig=sigclk")
                            },
                        )
                    },
                )
            }.toString()
        },
    ): MiniHttpServer {
        return MiniHttpServer { _, path, bodyStr ->
            when (path) {
                "/v1/ad/request" -> onAdRequest(JSONObject(bodyStr))
                "/v1/public/cmp/receipt" -> 200 to """{"ok":true,"receipt_id":"cmp_rcpt_01","receipt_token":"cmptok_dummy_01"}"""
                "/v1/events/batch", "/v1/reservations/release", "/v1/public/ad-feedback" -> 200 to """{"ok":true}"""
                else -> 404 to """{"error":"not_found"}"""
            }
        }
    }

    @Test
    fun requestAdTracksImpressionViewabilityAndRelease() {
        val server = startMockServer()
        try {
            val endpoint = "http://127.0.0.1:${server.port}"
            val client = AdsosClient(endpoint)

            val res = client.requestAd(
                AdsosClient.AdInput(
                    siteId = "site_1",
                    zoneId = "zone_1",
                    publisherId = "pub_1",
                    width = 320,
                    height = 50,
                    geoCountry = "US",
                    consent = AdsosClient.Consent(
                        region = "GPP",
                        gpp = "DBABLA~BVVV",
                        gppSid = "2,7",
                        gpc = true,
                        purposeConsents = listOf("1", "2"),
                    ),
                    keywords = listOf("tech"),
                ),
            )
            assertTrue(res is AdsosClient.AdResult.Filled)
            val decision = (res as AdsosClient.AdResult.Filled).decision
            assertEquals("cmp_1", decision.campaignId)
            assertEquals("$endpoint/v1/imp?rid=${decision.requestId}&exp=1999999999&sig=sigimp", decision.impressionUrl)

            val reqJson = JSONObject(server.calls[0].body)
            assertEquals("android", reqJson.getJSONObject("device").getString("os"))
            assertEquals("GPP", reqJson.getJSONObject("consent").getString("region"))
            assertEquals("2,7", reqJson.getJSONObject("consent").getString("gppSid"))
            assertTrue(reqJson.getJSONObject("consent").getBoolean("gpc"))

            val impStatus = client.trackImpression(decision, rendered = true)
            assertEquals(200, impStatus)
            val impEvent = JSONObject(server.calls[1].body).getJSONArray("events").getJSONObject(0)
            assertEquals("impression", impEvent.getString("event_type"))
            assertEquals(decision.requestId, impEvent.getString("request_id"))
            assertEquals("sigimp", impEvent.getString("sig"))
            assertTrue(impEvent.getBoolean("rendered"))

            val viewStatus = client.trackViewability(decision, visibleRatioBps = 7500, continuousVisibleMs = 1100L, pageVisible = true)
            assertEquals(200, viewStatus)
            val viewEvent = JSONObject(server.calls[2].body).getJSONArray("events").getJSONObject(0)
            assertEquals("viewability", viewEvent.getString("event_type"))
            assertEquals(7500, viewEvent.getInt("visible_ratio_bps"))
            assertEquals(1100L, viewEvent.getLong("continuous_visible_ms"))
            assertTrue(viewEvent.getBoolean("page_visible"))
            assertFalse(viewEvent.getBoolean("occluded"))

            val relStatus = client.releaseOnNoRender(decision, reason = "asset_load_error")
            assertEquals(200, relStatus)
            val relJson = JSONObject(server.calls[3].body)
            assertEquals("/v1/reservations/release", server.calls[3].path)
            assertEquals(decision.requestId, relJson.getString("request_id"))
            assertEquals("asset_load_error", relJson.getString("reason"))

            assertFalse(reqJson.has("brand_id"))
            val clkStatus = client.trackClick(decision, timeToClickMs = 380L, visibleRatioBps = 8000, pageVisible = true)
            assertEquals(200, clkStatus)
            val fbStatus = client.reportAdFeedback(decision, reasonCode = "misleading", action = "report")
            assertEquals(200, fbStatus)
            val cmpRes = client.submitCmpReceipt(siteId = "site_1", consentMode = "tcf_v2", region = "GDPR", gdprApplies = true)
            assertEquals(200, cmpRes.status)
            assertEquals("cmp_rcpt_01", cmpRes.receiptId)
            assertEquals("cmptok_dummy_01", cmpRes.receiptToken)
        } finally {
            server.close()
        }
    }

    @Test
    fun requestAdHandlesNoFillAndErrors() {
        val noFillServer = startMockServer { 204 to "" }
        try {
            val client = AdsosClient("http://127.0.0.1:${noFillServer.port}")
            val res = client.requestAd(AdsosClient.AdInput(siteId = "s", zoneId = "z"))
            assertTrue(res is AdsosClient.AdResult.NoFill)
        } finally {
            noFillServer.close()
        }

        val errServer = startMockServer { 500 to """{"error":"internal"}""" }
        try {
            val client = AdsosClient("http://127.0.0.1:${errServer.port}")
            var threw = false
            try {
                client.requestAd(AdsosClient.AdInput(siteId = "s", zoneId = "z"))
            } catch (_: IllegalStateException) {
                threw = true
            }
            assertTrue(threw)
        } finally {
            errServer.close()
        }
    }

    @Test
    fun buildVastUrlParseProofAndResolveSafeLanding() {
        val client = AdsosClient("https://ads.example.com/")
        val vast = client.buildVastUrl(
            siteId = "s1",
            zoneId = "z1",
            placement = "rewarded",
            consent = AdsosClient.Consent(region = "GDPR", tcf = "CPxx", withdrawn = true, denied = true),
        )
        assertTrue(vast.startsWith("https://ads.example.com/v1/vast?"))
        assertTrue(vast.contains("placement=rewarded"))
        assertTrue(vast.contains("tcf=CPxx"))
        assertTrue(vast.contains("consent_withdrawn=1"))
        assertTrue(vast.contains("consent_denied=1"))

        val proof = client.parseProof("https://ads.example.com/v1/imp?rid=r123&exp=999&sig=abc")
        assertEquals("r123", proof.rid)
        assertEquals("999", proof.exp)
        assertEquals("abc", proof.sig)

        val unsafeDeep = AdsosClient.Decision(
            requestId = "r1", auctionId = "a1", campaignId = "c1", creativeId = "cr1",
            billingModel = "CPM", format = "banner", width = 320, height = 50, kind = "html",
            html = null, imageUrl = null, videoUrl = null, bundleUrl = null,
            impressionUrl = "", viewabilityUrl = "", clickUrl = "",
            landingUrl = "https://safe.example/page", deepLinkUrl = "javascript:alert(1)",
        )
        assertEquals("https://safe.example/page", client.resolveSafeLanding(unsafeDeep))

        val bothUnsafe = unsafeDeep.copy(landingUrl = "data:text/html,xss", deepLinkUrl = "vbscript:msgbox(1)")
        assertNull(client.resolveSafeLanding(bothUnsafe))

        val validDeep = unsafeDeep.copy(deepLinkUrl = "myapp://promo/123")
        assertEquals("myapp://promo/123", client.resolveSafeLanding(validDeep))
    }

    @Test
    fun bannerViewLifecycleAndVisibilityRatio() {
        val app = RuntimeEnvironment.getApplication()
        val banner = AdsosBannerView(app)
        banner.configure("https://ads.example.com")
        assertEquals(0, banner.computeVisibleRatioBps())

        banner.onBackground()
        assertFalse(banner.isForeground())
        banner.onForeground()
        assertTrue(banner.isForeground())

        banner.layout(0, 0, 320, 50)
        assertEquals(View.VISIBLE, banner.visibility)
        assertNotNull(banner)
        banner.onDestroy()
    }

    @Test
    fun mraidBridgeGatingScriptGenerationAndHttpsValidation() {
        val staticImage = AdsosClient.Decision(
            requestId = "r_img", auctionId = "a1", campaignId = "c1", creativeId = "cr1",
            billingModel = "CPM", format = "banner", width = 320, height = 50, kind = "image",
            html = null, imageUrl = "https://cdn.example/banner.png", videoUrl = null, bundleUrl = null,
            impressionUrl = "", viewabilityUrl = "", clickUrl = "", landingUrl = "https://adv.example/landing",
            deepLinkUrl = null,
        )
        val staticHtml = staticImage.copy(kind = "html", html = "<div>Static Banner</div>")
        val staticText = staticImage.copy(kind = "text", html = "<p>Text</p>")
        val html5Rich = staticImage.copy(kind = "html5", html = "<div id='ad'>Rich</div>")
        val mraidInterstitial = staticImage.copy(kind = "mraid", format = "interstitial", width = 320, height = 480, html = "<div>MRAID</div>")

        // Static creatives are ALWAYS scriptless even when allowRichMediaMraid = true.
        for (staticDec in listOf(staticImage, staticHtml, staticText)) {
            assertFalse(AdsosMraidBridge.shouldEnableMraid(staticDec, allowRichMediaMraid = true))
            val doc = AdsosMraidBridge.buildCreativeDocument(staticDec, allowRichMediaMraid = true)
            assertFalse(doc.mraidEnabled)
            assertEquals(AdsosMraidBridge.STATIC_CSP, doc.csp)
            assertFalse(doc.html.contains("window.mraid"))
            assertFalse(doc.html.contains("<script>"))
        }

        // Rich-media html5/mraid creatives inject sandboxed MRAID 3.0 bridge when opted in.
        assertTrue(AdsosMraidBridge.shouldEnableMraid(html5Rich, allowRichMediaMraid = true))
        assertFalse(AdsosMraidBridge.shouldEnableMraid(html5Rich, allowRichMediaMraid = false))
        val richDoc = AdsosMraidBridge.buildCreativeDocument(
            decision = html5Rich,
            allowRichMediaMraid = true,
            env = AdsosMraidBridge.MraidEnv(appId = "io.adsos.demo", coppa = true),
            metrics = AdsosMraidBridge.MraidMetrics(width = 320, height = 50, defaultX = 12, defaultY = 24, screenWidth = 412, screenHeight = 915, maxWidth = 412, maxHeight = 860, appOrientation = "portrait"),
        )
        assertTrue(richDoc.mraidEnabled)
        assertEquals(AdsosMraidBridge.MRAID_CSP, richDoc.csp)
        assertTrue(richDoc.csp.contains("script-src 'unsafe-inline' https:"))
        assertTrue(richDoc.csp.contains("connect-src https:"))
        assertFalse(richDoc.csp.contains("http:"))
        assertTrue(richDoc.html.contains("MRAID_ENV"))
        assertTrue(richDoc.html.contains("io.adsos.demo"))
        assertTrue(richDoc.html.contains("return '3.0'"))
        assertTrue(richDoc.html.contains("getVersion"))
        assertTrue(richDoc.html.contains("getState"))
        assertTrue(richDoc.html.contains("getPlacementType"))
        assertTrue(richDoc.html.contains("isViewable"))
        assertTrue(richDoc.html.contains("addEventListener"))
        assertTrue(richDoc.html.contains("removeEventListener"))
        assertTrue(richDoc.html.contains("useCustomClose"))
        assertTrue(richDoc.html.contains("exposureChange"))
        assertTrue(richDoc.html.contains("audioVolumeChange"))
        assertTrue(richDoc.html.contains("unload:"))
        assertTrue(richDoc.html.contains("getCurrentAppOrientation"))
        assertTrue(richDoc.html.contains("getResizeProperties"))
        assertTrue(richDoc.html.contains("setResizeProperties"))
        assertTrue(richDoc.html.contains("getDefaultPosition"))
        assertTrue(richDoc.html.contains("getOrientationProperties"))
        assertTrue(richDoc.html.contains("setOrientationProperties"))
        assertTrue(richDoc.html.contains("screenW = 412"))
        assertTrue(richDoc.html.contains("maxH = 860"))
        assertTrue(richDoc.html.contains("placementType = 'inline'"))

        val interDoc = AdsosMraidBridge.buildCreativeDocument(mraidInterstitial, allowRichMediaMraid = true)
        assertTrue(interDoc.mraidEnabled)
        assertTrue(interDoc.html.contains("placementType = 'interstitial'"))

        // Strict HTTPS validation rejects non-HTTPS, credentials, whitespace, and script schemes.
        assertTrue(AdsosMraidBridge.isValidHttpsUrl("https://advertiser.example.com/offer?cid=123"))
        assertFalse(AdsosMraidBridge.isValidHttpsUrl("http://advertiser.example.com/offer"))
        assertFalse(AdsosMraidBridge.isValidHttpsUrl("javascript:alert(1)"))
        assertFalse(AdsosMraidBridge.isValidHttpsUrl("data:text/html,<script>alert(1)</script>"))
        assertFalse(AdsosMraidBridge.isValidHttpsUrl("file:///etc/passwd"))
        assertFalse(AdsosMraidBridge.isValidHttpsUrl("//advertiser.example.com/offer"))
        assertFalse(AdsosMraidBridge.isValidHttpsUrl("https://user:pass@advertiser.example.com/"))
        assertFalse(AdsosMraidBridge.isValidHttpsUrl("https://advertiser.example.com/bad url"))
        assertFalse(AdsosMraidBridge.isValidHttpsUrl(""))
        assertFalse(AdsosMraidBridge.isValidHttpsUrl(null))

        // G09: Non-loopback http:// platform endpoint rejected; https:// and loopback allowed.
        assertTrue(AdsosClient.isSecurePlatformUrl("https://ads.example.com"))
        assertTrue(AdsosClient.isSecurePlatformUrl("http://127.0.0.1:8080"))
        assertTrue(AdsosClient.isSecurePlatformUrl("http://localhost:8080"))
        assertFalse(AdsosClient.isSecurePlatformUrl("http://ads.example.com"))
        var threwInsecure = false
        try {
            AdsosClient("http://ads.example.com")
        } catch (_: IllegalArgumentException) {
            threwInsecure = true
        }
        assertTrue(threwInsecure)

        // Banner view MRAID 3.0 resize/unload/orientation callbacks.
        val app = RuntimeEnvironment.getApplication()
        val banner = AdsosBannerView(app)
        banner.configure("https://ads.example.com")
        val opened = mutableListOf<String>()
        val states = mutableListOf<String>()
        var expandedUrl: String? = null
        var resizedProps: AdsosMraidBridge.ResizeProperties? = null
        var unloadedCount = 0
        var closedCount = 0
        banner.onOpenLanding = { opened.add(it) }
        banner.onMraidStateChange = { states.add(it) }
        banner.onMraidExpand = { expandedUrl = it }
        banner.onMraidResize = { resizedProps = it }
        banner.onMraidUnload = { unloadedCount++ }
        banner.onClose = { closedCount++ }

        assertFalse(banner.handleMraidOpenUrl("http://insecure.example/x"))
        assertFalse(banner.handleMraidOpenUrl("javascript:alert(1)"))
        assertTrue(opened.isEmpty())
        assertTrue(banner.handleMraidOpenUrl("https://secure.example/landing?k=1"))
        assertEquals(listOf("https://secure.example/landing?k=1"), opened)

        assertTrue(banner.handleMraidResize(300, 250, 10, 20, true))
        assertEquals("resized", banner.mraidState)
        assertEquals(300, resizedProps?.width)
        val closeRegion = banner.getMraidResizeCloseRegion()
        assertNotNull(closeRegion)
        assertTrue((closeRegion?.layoutParams?.width ?: 0) >= 50)
        assertTrue((closeRegion?.layoutParams?.height ?: 0) >= 50)
        assertTrue((banner.layoutParams?.width ?: 0) >= 300)
        assertTrue((banner.layoutParams?.height ?: 0) >= 250)
        closeRegion?.performClick() // 50x50 tap-to-close collapses resized -> default
        assertEquals("default", banner.mraidState)
        assertNull(banner.getMraidResizeCloseRegion())

        // TLS 1.3 / API 21-28 fallback & cached SSLSocketFactory reuse verification
        val clientA = AdsosClient("https://ads.example.com")
        val sf1 = clientA.sslSocketFactory
        val sf2 = clientA.sslSocketFactory
        assertTrue(sf1 === sf2)
        val fallbackFactory = AdsosClient.buildCachedSslSocketFactory(sdkIntProvider = { 26 }, preferTls13Context = false)
        assertNotNull(fallbackFactory)
        assertEquals(
            listOf("TLSv1.3"),
            AdsosClient.selectEnabledTlsProtocols(arrayOf("SSLv3", "TLSv1", "TLSv1.1", "TLSv1.2", "TLSv1.3"), sdkInt = 30).toList(),
        )
        assertEquals(
            listOf("TLSv1.3", "TLSv1.2"),
            AdsosClient.selectEnabledTlsProtocols(arrayOf("SSLv3", "TLSv1", "TLSv1.1", "TLSv1.2", "TLSv1.3"), sdkInt = 26).toList(),
        )
        assertEquals(
            listOf("TLSv1.2"),
            AdsosClient.selectEnabledTlsProtocols(arrayOf("SSLv3", "TLSv1", "TLSv1.1", "TLSv1.2"), sdkInt = 26).toList(),
        )
        var failedClosedApi30 = false
        try {
            AdsosClient.selectEnabledTlsProtocols(arrayOf("TLSv1.1", "TLSv1.2"), sdkInt = 30)
        } catch (_: javax.net.ssl.SSLHandshakeException) {
            failedClosedApi30 = true
        }
        assertTrue(failedClosedApi30)
        var failedClosedLegacyOnly = false
        try {
            AdsosClient.selectEnabledTlsProtocols(arrayOf("SSLv3", "TLSv1", "TLSv1.1"), sdkInt = 24)
        } catch (_: javax.net.ssl.SSLHandshakeException) {
            failedClosedLegacyOnly = true
        }
        assertTrue(failedClosedLegacyOnly)

        // html5_bundle URL resolution & fail-closed blank-body prevention
        val validBundleEntry = AdsosMraidBridge.resolveBundleEntryUrl(
            "https://cdn.example.com/bundle/0123456789abcdef0123456789abcdef/",
            "https://ads.example.com/v1/click?rid=r1&exp=999&sig=s1&redirect=1",
        )
        assertNotNull(validBundleEntry)
        assertTrue(validBundleEntry!!.startsWith("https://cdn.example.com/bundle/0123456789abcdef0123456789abcdef/index.html?clickTag="))
        assertTrue(validBundleEntry.contains("#adsos_click="))
        assertNull(AdsosMraidBridge.resolveBundleEntryUrl("http://insecure-cdn.example.com/bundle/abc/", null))
        assertNull(AdsosMraidBridge.resolveBundleEntryUrl("javascript:alert(1)", null))

        val missingBundleDec = staticImage.copy(kind = "html5_bundle", html = null, imageUrl = null, bundleUrl = null)
        banner.renderIntoWebView(missingBundleDec)
        assertTrue(banner.hasRenderFailed())
        assertFalse(banner.hasRenderedImpression())

        banner.handleMraidOrientationProperties(false, "landscape")
        assertFalse(banner.mraidOrientationProperties.allowOrientationChange)
        assertEquals("landscape", banner.mraidOrientationProperties.forceOrientation)

        assertFalse(banner.handleMraidExpand("http://bad.example/exp"))
        assertTrue(banner.handleMraidExpand("https://secure.example/expanded"))
        assertEquals("expanded", banner.mraidState)
        assertEquals("https://secure.example/expanded", expandedUrl)
        banner.handleMraidUseCustomClose(true)
        assertTrue(banner.useCustomClose)
        banner.handleMraidClose() // collapses expanded -> default
        assertEquals("default", banner.mraidState)
        assertEquals(0, closedCount)
        banner.handleMraidUnload() // unload -> hidden + onMraidUnload + onClose
        assertEquals("hidden", banner.mraidState)
        assertEquals(1, unloadedCount)
        assertEquals(1, closedCount)
        assertTrue(states.containsAll(listOf("resized", "expanded", "default", "hidden")))
        banner.onDestroy()
    }
}
