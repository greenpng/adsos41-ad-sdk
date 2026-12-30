package io.adsos.sdk

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.io.BufferedInputStream
import java.io.ByteArrayOutputStream
import java.io.InputStream
import java.net.InetAddress
import java.net.ServerSocket
import java.net.SocketException
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.atomic.AtomicInteger
import kotlin.concurrent.thread

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class AdsosCryptoAndIntegrityTest {

    // Deterministic synthetic interop golden vector from task/contracts/wave15-multitraffic-app-crypto-v1.json
    private val vecServerDHex = "bc897f89807531bf015b2a121b65724f31d833b7918083987912486313ff05d4"
    private val vecServerPubHex = "0423930d5551ee1d9ebe27f4656ef7c5d6e37c6e36ac4622023b35878b18996aec742aab32f27b3dadc696c598d412d25270b626cf961d5719dca836b869891c24"
    private val vecServerPubB64u = "BCOTDVVR7h2evif0ZW73xdbjfG42rEYiAjs1h4sYmWrsdCqrMvJ7Pa3GlsWY1BLSUnC2Js-WHVcZ3Kg2uGmJHCQ"

    private val vecClientDHex = "894bd35d4aefced576480ef151420dd8f120a89186966166cdf790ab934a8855"
    private val vecClientPubHex = "04e95d1fe12c6ece85bb71dd42c4b8698564995b7439e5f7b51342c957bbbc14e934aec9d0871ad7140df898a64be5608c4b005faf9b54775b34e9a7575568c6d5"
    private val vecClientPubB64u = "BOldH-Esbs6Fu3HdQsS4aYVkmVt0OeX3tRNCyVe7vBTpNK7J0Ica1xQN-JimS-VgjEsAX6-bVHdbNOmnV1VoxtU"

    private val vecNonceHex = "00112233445566778899aabbccddeeff"
    private val vecNonceB64u = "ABEiM0RVZneImaq7zN3u_w"

    private val vecRootPubB64u = "0KPV9MguM83_CjWQJV2vPDtjlzIgzhd9Bid1pMtW5Z0"
    private val vecManifestSigHex = "833112bc0141887072a3edd4b9efb247793636583990d6e70801bb819f4cab6d7a55a16004a5917479e6b2a52a4af60faea0e85f4d8e04a1b32f17ce11d31c0e"

    @Test
    fun adsosEncV1P256MatchesExactGoldenVectorAndRoundTrips() {
        val serverPubRaw = AdsosCryptoEnvelope.hexToBytes(vecServerPubHex)
        val serverDRaw = AdsosCryptoEnvelope.hexToBytes(vecServerDHex)
        val clientDRaw = AdsosCryptoEnvelope.hexToBytes(vecClientDHex)
        val clientPubRaw = AdsosCryptoEnvelope.hexToBytes(vecClientPubHex)
        val nonceRaw = AdsosCryptoEnvelope.hexToBytes(vecNonceHex)

        assertEquals(vecServerPubB64u, AdsosCryptoEnvelope.base64UrlEncode(serverPubRaw))
        assertEquals(vecClientPubB64u, AdsosCryptoEnvelope.base64UrlEncode(clientPubRaw))
        assertEquals(vecNonceB64u, AdsosCryptoEnvelope.base64UrlEncode(nonceRaw))

        val meta = AdsosCryptoEnvelope.RequestEnvelopeMeta(
            kid = "ak_2026_12_vec1",
            alg = AdsosCryptoEnvelope.ALG_P256,
            brandId = "br_vec_alpha",
            appId = "com.example.adsos.vec",
            zoneId = "zn_app_vec_01",
            sdkVer = "android/4.2.0",
            tsMs = 1798608000000L,
            nonceB64u = vecNonceB64u,
            httpMethod = "POST",
            httpPath = "/v1/ad/request",
        )

        val expectedReqAad = "adsos-enc-v1|req|ak_2026_12_vec1|P256-HKDF-SHA256-AES256GCM|br_vec_alpha|com.example.adsos.vec|zn_app_vec_01|1798608000000|ABEiM0RVZneImaq7zN3u_w|android/4.2.0|POST|/v1/ad/request"
        assertEquals(expectedReqAad, String(AdsosCryptoEnvelope.buildRequestAad(meta), Charsets.UTF_8))

        val reqPlaintext = """{"brand_id":"br_vec_alpha","app_id":"com.example.adsos.vec","zone_id":"zn_app_vec_01","publisher_type":"mobile_app","format":"300x250","request_id":"req_vec_app_001"}"""
        val expectedReqCt = "0GvV_0e0wPEo15fpJLng7IcPTQh2p_iV7N2-10KVC5pdQOdiH84AvG5JAfhNbBQCjaCKXIPefTTH3mxCmnhCBgPX8U1mErzi4Ql75Oc09f_Bj0x7W_Ptp1Aa1bnqqYHltrPDtzHN1CmXLt4INIyQhIZYQK5Np4wOMaEhjf54QBXifsW9OBw2-eupX7xgsGHcP_ZT6efT0dDjdoNC6dMsayi9FnCZYqVL_4wGl6_rQaA1FfV6aQ8"

        val sealed = AdsosCryptoEnvelope.sealRequestDeterministic(
            plaintextUtf8 = reqPlaintext,
            serverPubRaw = serverPubRaw,
            clientEphemeralPrivateD = clientDRaw,
            clientEphemeralPubRaw = clientPubRaw,
            nonceRaw = nonceRaw,
            meta = meta,
        )

        // Verify every intermediate KDF value against golden vector
        assertEquals("e601ebd11a1bd3ad6498aa0e2e77e76dea5974af40f113aa95a56b904eabf46c", AdsosCryptoEnvelope.bytesToHex(sealed.derived.sharedZ))
        assertEquals("0fcc775fb21376bce135c454d7caa36daf9ce114fe865ec524a48cf91c1acaa0", AdsosCryptoEnvelope.bytesToHex(sealed.derived.salt))
        assertEquals("1a6d01ab05efe716076625bcff441492c072f458b2d99126751bcf99aa1c8af5", AdsosCryptoEnvelope.bytesToHex(sealed.derived.prk))
        assertEquals("3c09ed06777ecce2375ea71e7cddb70ab9223f9eda28895f11ca0810e15fda86", AdsosCryptoEnvelope.bytesToHex(sealed.derived.reqKey))
        assertEquals("fac780490aedf0b60fedba95", AdsosCryptoEnvelope.bytesToHex(sealed.derived.reqIv))
        assertEquals("ed274b7f07adba3a74b1109b288240890d41863f25af37a547d47796a4f072fd", AdsosCryptoEnvelope.bytesToHex(sealed.derived.respKey))
        assertEquals("93ad5f17988a3a393645cbc9", AdsosCryptoEnvelope.bytesToHex(sealed.derived.respIv))

        // Verify exact wire request envelope ciphertext + tag
        assertEquals(1, sealed.envelopeJson.getInt("v"))
        assertEquals(vecClientPubB64u, sealed.envelopeJson.getString("epk"))
        assertEquals(expectedReqCt, sealed.envelopeJson.getString("ct"))

        // Server-side open must recover exact plaintext
        val (openedReq, serverDerived) = AdsosCryptoEnvelope.openRequestForTest(
            envelopeJson = sealed.envelopeJson,
            serverPrivateD = serverDRaw,
            serverPubRaw = serverPubRaw,
            httpMethod = "POST",
            httpPath = "/v1/ad/request",
        )
        assertEquals(reqPlaintext, openedReq)

        // Response seal & open must match golden response vector byte-for-byte
        val respPlaintext = """{"request_id":"req_vec_app_001","fill":true,"creative_id":"cr_vec_001","format":"300x250"}"""
        val expectedRespCt = "njRsg_42yUxOC10YEsEgLHY2sU6JgiUgk8Zn0ZhqrwsUY7_xu-pc8nQlit_DHSq4eipldCtZOvLt4mT42e_9EK5MmTJSz9L87HOnSOFQuvvncbPcD77PJ0GyUQSRrWfmL-G4uHcyUa-fpw"
        val expectedRespAad = "adsos-enc-v1|resp|ak_2026_12_vec1|br_vec_alpha|com.example.adsos.vec|ABEiM0RVZneImaq7zN3u_w|200"
        assertEquals(
            expectedRespAad,
            String(AdsosCryptoEnvelope.buildResponseAad("ak_2026_12_vec1", "br_vec_alpha", "com.example.adsos.vec", vecNonceB64u, 200), Charsets.UTF_8),
        )

        val respEnv = AdsosCryptoEnvelope.sealResponseForTest(
            plaintextUtf8 = respPlaintext,
            derived = serverDerived,
            kid = "ak_2026_12_vec1",
            brandId = "br_vec_alpha",
            appId = "com.example.adsos.vec",
            nonceB64u = vecNonceB64u,
            httpStatus = 200,
        )
        assertEquals(expectedRespCt, respEnv.getString("ct"))

        val openedResp = AdsosCryptoEnvelope.openResponse(respEnv, sealed.session, 200)
        assertEquals(respPlaintext, openedResp)

        // Wrong HTTP status (AAD mismatch) must fail decryption
        var aadRejected = false
        try {
            AdsosCryptoEnvelope.openResponse(respEnv, sealed.session, 201)
        } catch (_: Throwable) {
            aadRejected = true
        }
        assertTrue(aadRejected)
        sealed.session.zeroize()
    }

    @Test
    fun ed25519KeyManifestVerifiesGoldenVectorAndRejectsTampering() {
        val cfg = AdsosCryptoEnvelope.AppCryptoConfig(
            version = 1,
            activeKid = "ak_2026_12_vec1",
            keys = listOf(
                AdsosCryptoEnvelope.AppCryptoKey(
                    kid = "ak_2026_12_vec1",
                    alg = AdsosCryptoEnvelope.ALG_P256,
                    pub = vecServerPubB64u,
                    expiresAt = "2027-01-30T00:00:00Z",
                ),
            ),
            manifestSigAlg = "ed25519",
            manifestSigKid = "mk_root_vec1",
            manifestSig = vecManifestSigHex,
            mode = "optional",
        )
        val expectedCanonical = "adsos-enc-manifest-v1\n1\nak_2026_12_vec1\noptional\nak_2026_12_vec1|P256-HKDF-SHA256-AES256GCM|$vecServerPubB64u|2027-01-30T00:00:00Z"
        assertEquals(expectedCanonical, AdsosCryptoEnvelope.buildCanonicalManifestString(cfg))

        val rootPubRaw = AdsosCryptoEnvelope.base64UrlDecode(vecRootPubB64u)
        assertTrue(AdsosCryptoEnvelope.verifyKeyManifest(cfg, rootPubRaw))
        assertTrue(
            AdsosCryptoEnvelope.verifyEd25519Pure(
                rootPubRaw,
                expectedCanonical.toByteArray(Charsets.UTF_8),
                AdsosCryptoEnvelope.hexToBytes(vecManifestSigHex),
            ),
        )

        // Tampered mode must fail verification
        val tampered = cfg.copy(mode = "strict")
        assertFalse(AdsosCryptoEnvelope.verifyKeyManifest(tampered, rootPubRaw))
    }

    @Test
    fun deviceIntegrityDetectsEmulatorsRootHooksWithoutFalsePositives() {
        // 1. Clean physical ARM device -> zero false positives, zero PII
        val cleanSnap = AdsosDeviceIntegrity.DeviceEnvironmentSnapshot(
            fingerprint = "google/husky/husky:14/AP2A.240805.005/12025142:user/release-keys",
            model = "Pixel 8 Pro",
            product = "husky",
            hardware = "husky",
            board = "husky",
            manufacturer = "Google",
            brand = "google",
            device = "husky",
            tags = "release-keys",
            supportedAbis = listOf("arm64-v8a", "armeabi-v7a"),
            existingPaths = emptySet(),
            glRenderer = "Mali-G715",
            glVendor = "ARM",
            cpuInfoText = "Processor : AArch64 Processor rev 1",
            sensorCount = 14,
            accelerometerSamples = listOf(
                floatArrayOf(0.11f, 9.81f, -0.02f),
                floatArrayOf(0.13f, 9.79f, -0.01f),
                floatArrayOf(0.09f, 9.82f, -0.03f),
            ),
            batteryLevel = 76,
            batteryPluggedAc = false,
            batteryTempTenthsC = 312,
            batteryVoltageMv = 4120,
            thermalZoneCount = 8,
            appBundleId = "com.example.cleanapp",
        )
        val clean = AdsosDeviceIntegrity.evaluate(cleanSnap)
        assertFalse(clean.isEmulator)
        assertFalse(clean.isRooted)
        assertFalse(clean.hookDetected)
        assertFalse(clean.glRendererSuspicious)
        assertFalse(clean.abiMismatch)
        assertFalse(clean.sensorStaticNoise)
        assertFalse(clean.thermalBatteryStatic)
        assertEquals(0, clean.emulatorScoreBps)
        assertEquals("com.example.cleanapp", clean.toJson().getString("app_bundle_id"))

        // 2. QEMU / BlueStacks / SwiftShader / ABI mismatch / static sensor / battery anomaly
        val emuSnap = AdsosDeviceIntegrity.DeviceEnvironmentSnapshot(
            fingerprint = "google/sdk_gphone_x86_64/generic_x86_64:13/TE1A/1:userdebug/test-keys",
            model = "Pixel 7",
            hardware = "ranchu",
            brand = "google",
            manufacturer = "Google",
            tags = "test-keys",
            supportedAbis = listOf("x86_64", "x86"),
            existingPaths = setOf("/dev/qemu_pipe", "/system/xbin/su", "/sbin/.magisk"),
            glRenderer = "Android Emulator OpenGL ES Translator (SwiftShader)",
            glVendor = "Google",
            sensorCount = 3,
            accelerometerSamples = listOf(
                floatArrayOf(0f, 9.81f, 0f),
                floatArrayOf(0f, 9.81f, 0f),
                floatArrayOf(0f, 9.81f, 0f),
            ),
            batteryLevel = 100,
            batteryPluggedAc = true,
            batteryTempTenthsC = 0,
            batteryVoltageMv = 0,
            thermalZoneCount = 0,
            procMapsLines = listOf("7f8a000000-7f8a100000 r-xp 00000000 00:00 0 /data/local/tmp/frida-agent-64.so"),
            procTaskComms = listOf("gum-js-loop"),
            stackClassNames = listOf("de.robv.android.xposed.XposedBridge"),
        )
        val emu = AdsosDeviceIntegrity.evaluate(emuSnap)
        assertTrue(emu.isEmulator)
        assertTrue(emu.isRooted)
        assertTrue(emu.hookDetected)
        assertTrue(emu.glRendererSuspicious)
        assertTrue(emu.abiMismatch)
        assertTrue(emu.sensorStaticNoise)
        assertTrue(emu.thermalBatteryStatic)
        assertTrue(emu.emulatorScoreBps >= 8000)
        assertTrue(emu.emulatorSignals.contains("qemu_or_vm_device_file"))
        assertTrue(emu.emulatorSignals.contains("gl_renderer_software_or_vm"))
    }

    @Test
    fun playIntegrityRequestHashAndKeyAttestationFallbackWork() {
        val h1 = AdsosPlayIntegrity.computeRequestHash("br_1", "com.demo.app", "zn_1", "nonce_abc", 1798608000000L)
        val h2 = AdsosPlayIntegrity.computeRequestHash("br_1", "com.demo.app", "zn_1", "nonce_abc", 1798608000000L)
        assertEquals(h1, h2)
        assertFalse(h1.contains("="))

        val failingPrimary = object : AdsosPlayIntegrity.IntegrityTokenProvider {
            override fun requestToken(requestHash: String, challengeNonce: String): AdsosPlayIntegrity.TokenResult {
                throw IllegalStateException("GMS unavailable")
            }
        }
        val keyAttestFallback = object : AdsosPlayIntegrity.IntegrityTokenProvider {
            override fun requestToken(requestHash: String, challengeNonce: String): AdsosPlayIntegrity.TokenResult {
                return AdsosPlayIntegrity.TokenResult(
                    kind = AdsosPlayIntegrity.KIND_ANDROID_KEY_ATTESTATION,
                    token = "example_certLeaf.certInt.certRoot",
                    requestHash = requestHash,
                    attestationTier = "key_attest",
                )
            }
        }
        val coord = AdsosPlayIntegrity.Coordinator(failingPrimary, keyAttestFallback)
        val (tokRes, att) = coord.obtainAttestation("br_1", "com.demo.app", "zn_1", "nonce_abc", 1798608000000L)
        assertEquals(AdsosPlayIntegrity.KIND_ANDROID_KEY_ATTESTATION, tokRes.kind)
        assertEquals(h1, tokRes.requestHash)
        assertEquals("example_certLeaf.certInt.certRoot", att.token)
        assertEquals("com.demo.app", att.appId)
    }

    @Test
    fun adsosClientEncryptedAdRequestWithClockSkewRetryAndPlaintextFallback() {
        val serverDRaw = AdsosCryptoEnvelope.hexToBytes(vecServerDHex)
        val serverPubRaw = AdsosCryptoEnvelope.hexToBytes(vecServerPubHex)
        val adCalls = AtomicInteger(0)
        val capturedContentTypes = CopyOnWriteArrayList<String>()
        val capturedPlaintexts = CopyOnWriteArrayList<JSONObject>()
        val serverNowMs = 1798608000000L

        val srv = ServerSocket(0, 16, InetAddress.getByName("127.0.0.1"))
        val worker = thread(isDaemon = true) {
            while (!srv.isClosed) {
                val sock = try { srv.accept() } catch (_: SocketException) { break }
                try {
                    sock.soTimeout = 5000
                    val inp = BufferedInputStream(sock.getInputStream())
                    val reqLine = readLineAscii(inp) ?: ""
                    val parts = reqLine.split(" ")
                    val method = parts.getOrNull(0) ?: "GET"
                    val rawPath = parts.getOrNull(1) ?: "/"
                    val path = rawPath.substringBefore("?")
                    val headers = mutableMapOf<String, String>()
                    var contentLen = 0
                    while (true) {
                        val line = readLineAscii(inp) ?: break
                        if (line.isEmpty()) break
                        val idx = line.indexOf(':')
                        if (idx > 0) {
                            val k = line.substring(0, idx).trim().lowercase()
                            val v = line.substring(idx + 1).trim()
                            headers[k] = v
                            if (k == "content-length") contentLen = v.toIntOrNull() ?: 0
                        }
                    }
                    val bodyBytes = ByteArray(contentLen)
                    var read = 0
                    while (read < contentLen) {
                        val n = inp.read(bodyBytes, read, contentLen - read)
                        if (n <= 0) break
                        read += n
                    }
                    val bodyStr = String(bodyBytes, 0, read, Charsets.UTF_8)
                    val ct = headers["content-type"].orEmpty()
                    capturedContentTypes.add("$path:$ct")

                    var status = 200
                    var respCt = "application/json"
                    var extraHeaders = ""
                    var respBody = """{"ok":true}"""

                    if (path == "/v1/sdk/config") {
                        respBody = JSONObject().apply {
                            put("ok", true)
                            put(
                                "app_crypto",
                                JSONObject().apply {
                                    put("version", 1)
                                    put("active_kid", "ak_2026_12_vec1")
                                    put(
                                        "keys",
                                        org.json.JSONArray().put(
                                            JSONObject().apply {
                                                put("kid", "ak_2026_12_vec1")
                                                put("alg", AdsosCryptoEnvelope.ALG_P256)
                                                put("pub", vecServerPubB64u)
                                                put("expires_at", "2027-01-30T00:00:00Z")
                                            },
                                        ),
                                    )
                                    put("manifest_sig_alg", "ed25519")
                                    put("manifest_sig_kid", "mk_root_vec1")
                                    put("manifest_sig", vecManifestSigHex)
                                    put("mode", "optional")
                                },
                            )
                        }.toString()
                    } else if (path == "/v1/ad/request" && ct.contains(AdsosCryptoEnvelope.MEDIA_TYPE, ignoreCase = true)) {
                        val env = JSONObject(bodyStr)
                        val callNum = adCalls.incrementAndGet()
                        if (callNum == 1) {
                            status = 401
                            extraHeaders = "${AdsosCryptoEnvelope.HEADER_SERVER_TIME_MS}: $serverNowMs\r\n"
                            respBody = """{"ok":false,"error":"app_crypto_clock_skew"}"""
                        } else {
                            val (ptStr, derived) = AdsosCryptoEnvelope.openRequestForTest(env, serverDRaw, serverPubRaw, method, path)
                            val inner = JSONObject(ptStr)
                            capturedPlaintexts.add(inner)
                            val rid = inner.getString("requestId")
                            val decisionJson = JSONObject().apply {
                                put("ok", true)
                                put(
                                    "decision",
                                    JSONObject().apply {
                                        put("requestId", rid)
                                        put("auctionId", "auc_enc")
                                        put("campaignId", "cmp_enc")
                                        put("creativeId", "cre_enc")
                                        put("billingModel", "CPM")
                                        put("format", "300x250")
                                        put("width", 300)
                                        put("height", 250)
                                        put("kind", "html")
                                        put("html", "<div>Encrypted Ad</div>")
                                        put("landingUrl", "https://advertiser.example/enc")
                                        put(
                                            "trackers",
                                            JSONObject().apply {
                                                put("impression", "/v1/imp?rid=$rid&exp=1999999999&sig=si")
                                                put("viewability", "/v1/view?rid=$rid&exp=1999999999&sig=sv")
                                                put("click", "/v1/click?rid=$rid&exp=1999999999&sig=sc")
                                            },
                                        )
                                    },
                                )
                            }.toString()
                            val respEnv = AdsosCryptoEnvelope.sealResponseForTest(
                                plaintextUtf8 = decisionJson,
                                derived = derived,
                                kid = env.getString("kid"),
                                brandId = env.getString("brand_id"),
                                appId = env.getString("app_id"),
                                nonceB64u = env.getString("nonce"),
                                httpStatus = 200,
                            )
                            respCt = AdsosCryptoEnvelope.MEDIA_TYPE
                            respBody = respEnv.toString()
                        }
                    }

                    val respBytes = respBody.toByteArray(Charsets.UTF_8)
                    val hdr = "HTTP/1.1 $status OK\r\nContent-Type: $respCt\r\n${extraHeaders}Content-Length: ${respBytes.size}\r\nConnection: close\r\n\r\n"
                    val out = sock.getOutputStream()
                    out.write(hdr.toByteArray(Charsets.US_ASCII))
                    out.write(respBytes)
                    out.flush()
                } finally {
                    runCatching { sock.close() }
                }
            }
        }

        try {
            val skewedClock = serverNowMs - 600_000L
            val client = AdsosClient(
                endpoint = "http://127.0.0.1:${srv.localPort}",
                brandId = "br_vec_alpha",
                appId = "com.example.adsos.vec",
                pinnedManifestRootPubB64u = vecRootPubB64u,
                nowMsProvider = { skewedClock },
            )
            val cfg = client.fetchSdkConfig(siteId = "s1", zoneId = "zn_app_vec_01")
            assertNotNull(cfg)
            assertNotNull(client.getAppCryptoConfig())

            val mobileSig = AdsosDeviceIntegrity.MobileSignals(
                isEmulator = false,
                isRooted = false,
                hookDetected = false,
                sensorCount = 10,
                appBundleId = "com.example.adsos.vec",
            )
            val res = client.requestAd(
                AdsosClient.AdInput(
                    siteId = "s1",
                    zoneId = "zn_app_vec_01",
                    mobileSignals = mobileSig,
                ),
            )
            assertTrue(res is AdsosClient.AdResult.Filled)
            val dec = (res as AdsosClient.AdResult.Filled).decision
            assertEquals("cmp_enc", dec.campaignId)
            assertEquals(2, adCalls.get())
            assertEquals(600_000L, client.getClockOffsetMs())
            assertTrue(capturedContentTypes.any { it.contains(AdsosCryptoEnvelope.MEDIA_TYPE) })
            assertEquals(1, capturedPlaintexts.size)
            assertEquals(10, capturedPlaintexts[0].getJSONObject("mobile_signals").getInt("sensor_count"))
        } finally {
            runCatching { srv.close() }
            worker.join(1000)
        }
    }

    private fun readLineAscii(inp: InputStream): String? {
        val buf = ByteArrayOutputStream()
        while (true) {
            val b = inp.read()
            if (b == -1) return if (buf.size() == 0) null else buf.toString(Charsets.US_ASCII.name())
            if (b == '\n'.code) break
            if (b != '\r'.code) buf.write(b)
        }
        return buf.toString(Charsets.US_ASCII.name())
    }
}
