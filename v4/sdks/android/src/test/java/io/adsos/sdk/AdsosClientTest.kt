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
                "/v1/events/batch", "/v1/reservations/release", "/v1/public/ad-feedback", "/v1/public/cmp/receipt" -> 200 to """{"ok":true}"""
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
            val cmpStatus = client.submitCmpReceipt(siteId = "site_1", consentMode = "tcf_v2", region = "GDPR", gdprApplies = true)
            assertEquals(200, cmpStatus)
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
}
