package io.adsos.sdk

import org.json.JSONObject
import java.math.BigInteger
import java.security.AlgorithmParameters
import java.security.KeyFactory
import java.security.KeyPair
import java.security.KeyPairGenerator
import java.security.MessageDigest
import java.security.NoSuchAlgorithmException
import java.security.PrivateKey
import java.security.PublicKey
import java.security.SecureRandom
import java.security.Signature
import java.security.interfaces.ECPublicKey
import java.security.spec.ECGenParameterSpec
import java.security.spec.ECParameterSpec
import java.security.spec.ECPoint
import java.security.spec.ECPrivateKeySpec
import java.security.spec.ECPublicKeySpec
import java.security.spec.X509EncodedKeySpec
import javax.crypto.Cipher
import javax.crypto.KeyAgreement
import javax.crypto.Mac
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

/**
 * Pure JCA implementation of the AdsOS 4.1 `adsos-enc-v1` App SDK payload encryption protocol:
 *  - ECDH on NIST P-256 (`secp256r1`, uncompressed 65-byte SEC1 public key `0x04 || X || Y`)
 *  - RFC 5869 HKDF-SHA256 with direction-separated request/response keys & 12-byte GCM IVs
 *  - AES-256-GCM with canonical pipe-delimited AAD binding
 *  - Ed25519 key-manifest signature verification (JCA Ed25519 + pure RFC 8032 BigInteger fallback for API 21-32)
 */
object AdsosCryptoEnvelope {
    const val PROTOCOL_VERSION = 1
    const val MEDIA_TYPE = "application/vnd.adsos.enc.v1+json"
    const val ALG_P256 = "P256-HKDF-SHA256-AES256GCM"
    const val HEADER_SERVER_TIME_MS = "X-AdsOS-Server-Time-Ms"

    private const val NONCE_BYTES = 16
    private const val AES_KEY_BYTES = 32
    private const val GCM_IV_BYTES = 12
    private const val GCM_TAG_BYTES = 16
    private const val GCM_TAG_BITS = 128
    private const val DERIVED_MATERIAL_BYTES = AES_KEY_BYTES + GCM_IV_BYTES

    // RFC 8410 X.509 SPKI DER header for raw 32-byte Ed25519 public keys.
    private val ED25519_SPKI_PREFIX = hexToBytes("302a300506032b6570032100")

    private val P256_SPEC: ECParameterSpec by lazy {
        val params = AlgorithmParameters.getInstance("EC")
        params.init(ECGenParameterSpec("secp256r1"))
        params.getParameterSpec(ECParameterSpec::class.java)
    }

    private val SECURE_RANDOM = SecureRandom()

    data class AppCryptoKey(
        val kid: String,
        val alg: String,
        val pub: String,
        val expiresAt: String = "",
    )

    data class AppCryptoConfig(
        val version: Int = PROTOCOL_VERSION,
        val activeKid: String = "",
        val keys: List<AppCryptoKey> = emptyList(),
        val manifestSigAlg: String = "",
        val manifestSigKid: String = "",
        val manifestSig: String = "",
        val spkiPinsSha256: List<String> = emptyList(),
        val mode: String = "off",
    ) {
        fun activeKey(): AppCryptoKey? =
            keys.firstOrNull { it.kid == activeKid && it.alg == ALG_P256 && it.pub.isNotBlank() }
                ?: keys.firstOrNull { it.alg == ALG_P256 && it.pub.isNotBlank() }

        fun isEnabled(): Boolean =
            mode.lowercase() != "off" && activeKey() != null

        companion object {
            fun fromJson(obj: JSONObject?): AppCryptoConfig? {
                if (obj == null) return null
                val keysArr = obj.optJSONArray("keys")
                val parsedKeys = mutableListOf<AppCryptoKey>()
                if (keysArr != null) {
                    for (i in 0 until keysArr.length()) {
                        val item = keysArr.optJSONObject(i) ?: continue
                        val kid = item.optString("kid", "").trim()
                        val alg = item.optString("alg", "").trim()
                        val pub = item.optString("pub", "").trim()
                        val exp = item.optString("expires_at", "").trim()
                        if (kid.isNotEmpty() && pub.isNotEmpty()) {
                            parsedKeys.add(AppCryptoKey(kid = kid, alg = alg, pub = pub, expiresAt = exp))
                        }
                    }
                }
                val pinsArr = obj.optJSONArray("spki_pins_sha256")
                val pins = mutableListOf<String>()
                if (pinsArr != null) {
                    for (i in 0 until pinsArr.length()) {
                        val pin = pinsArr.optString(i, "").trim()
                        if (pin.isNotEmpty()) pins.add(pin)
                    }
                }
                return AppCryptoConfig(
                    version = obj.optInt("version", PROTOCOL_VERSION),
                    activeKid = obj.optString("active_kid", "").trim(),
                    keys = parsedKeys,
                    manifestSigAlg = obj.optString("manifest_sig_alg", "").trim(),
                    manifestSigKid = obj.optString("manifest_sig_kid", "").trim(),
                    manifestSig = obj.optString("manifest_sig", "").trim(),
                    spkiPinsSha256 = pins,
                    mode = obj.optString("mode", "off").trim().lowercase(),
                )
            }
        }
    }

    data class RequestEnvelopeMeta(
        val kid: String,
        val alg: String = ALG_P256,
        val brandId: String,
        val appId: String,
        val zoneId: String,
        val sdkVer: String,
        val tsMs: Long,
        val nonceB64u: String,
        val httpMethod: String,
        val httpPath: String,
    )

    data class DerivedMaterial(
        val sharedZ: ByteArray,
        val salt: ByteArray,
        val prk: ByteArray,
        val reqKey: ByteArray,
        val reqIv: ByteArray,
        val respKey: ByteArray,
        val respIv: ByteArray,
    )

    class CryptoSession internal constructor(
        val kid: String,
        val brandId: String,
        val appId: String,
        val nonceB64u: String,
        internal val respKey: ByteArray,
        internal val respIv: ByteArray,
    ) {
        fun zeroize() {
            respKey.fill(0)
            respIv.fill(0)
        }
    }

    data class SealedRequest(
        val envelopeJson: JSONObject,
        val session: CryptoSession,
        val derived: DerivedMaterial,
    )

    // --- Canonical formatting ---

    @JvmStatic
    fun buildRequestAad(meta: RequestEnvelopeMeta): ByteArray {
        val canonical = listOf(
            "adsos-enc-v1",
            "req",
            meta.kid,
            meta.alg,
            meta.brandId,
            meta.appId,
            meta.zoneId,
            meta.tsMs.toString(),
            meta.nonceB64u,
            meta.sdkVer,
            meta.httpMethod.uppercase(),
            meta.httpPath,
        ).joinToString("|")
        return canonical.toByteArray(Charsets.UTF_8)
    }

    @JvmStatic
    fun buildResponseAad(
        kid: String,
        brandId: String,
        appId: String,
        nonceB64u: String,
        httpStatus: Int,
    ): ByteArray {
        val canonical = listOf(
            "adsos-enc-v1",
            "resp",
            kid,
            brandId,
            appId,
            nonceB64u,
            httpStatus.toString(),
        ).joinToString("|")
        return canonical.toByteArray(Charsets.UTF_8)
    }

    @JvmStatic
    fun buildCanonicalManifestString(config: AppCryptoConfig): String {
        val sortedKeys = config.keys.sortedBy { it.kid }
        val lines = mutableListOf(
            "adsos-enc-manifest-v1",
            config.version.toString(),
            config.activeKid,
            config.mode,
        )
        for (k in sortedKeys) {
            lines.add("${k.kid}|${k.alg}|${k.pub}|${k.expiresAt}")
        }
        return lines.joinToString("\n")
    }

    // --- Key manifest Ed25519 verification ---

    @JvmStatic
    fun verifyKeyManifest(config: AppCryptoConfig, pinnedRootPubRaw: ByteArray): Boolean {
        if (pinnedRootPubRaw.size != 32) return false
        if (!config.manifestSigAlg.equals("ed25519", ignoreCase = true)) return false
        val sigBytes = runCatching { hexToBytes(config.manifestSig) }.getOrNull() ?: return false
        if (sigBytes.size != 64) return false
        val message = buildCanonicalManifestString(config).toByteArray(Charsets.UTF_8)
        return verifyEd25519(pinnedRootPubRaw, message, sigBytes)
    }

    @JvmStatic
    fun verifyEd25519(publicKeyRaw32: ByteArray, message: ByteArray, signature64: ByteArray): Boolean {
        if (publicKeyRaw32.size != 32 || signature64.size != 64) return false
        val jcaResult = try {
            val spki = ByteArray(ED25519_SPKI_PREFIX.size + 32)
            System.arraycopy(ED25519_SPKI_PREFIX, 0, spki, 0, ED25519_SPKI_PREFIX.size)
            System.arraycopy(publicKeyRaw32, 0, spki, ED25519_SPKI_PREFIX.size, 32)
            val kf = KeyFactory.getInstance("Ed25519")
            val pubKey = kf.generatePublic(X509EncodedKeySpec(spki))
            val verifier = Signature.getInstance("Ed25519")
            verifier.initVerify(pubKey)
            verifier.update(message)
            verifier.verify(signature64)
        } catch (_: NoSuchAlgorithmException) {
            null
        } catch (_: Throwable) {
            null
        }
        if (jcaResult != null) return jcaResult
        return verifyEd25519Pure(publicKeyRaw32, message, signature64)
    }

    // --- P-256 ECDH + HKDF-SHA256 + AES-256-GCM ---

    @JvmStatic
    fun deriveMaterial(
        epkClientRaw: ByteArray,
        spkServerRaw: ByteArray,
        sharedZ: ByteArray,
        nonceRaw: ByteArray,
        kid: String,
        appId: String,
    ): DerivedMaterial {
        val normZ = normalizeFixedBytes(sharedZ, 32)
        val sha = MessageDigest.getInstance("SHA-256")
        sha.update(epkClientRaw)
        sha.update(spkServerRaw)
        sha.update(nonceRaw)
        val salt = sha.digest()

        val prk = hmacSha256(salt, normZ)
        val reqInfo = "adsos4:app-enc:v1:req|$kid|$appId".toByteArray(Charsets.UTF_8)
        val respInfo = "adsos4:app-enc:v1:resp|$kid|$appId".toByteArray(Charsets.UTF_8)

        val reqMat = hkdfExpandSha256(prk, reqInfo, DERIVED_MATERIAL_BYTES)
        val respMat = hkdfExpandSha256(prk, respInfo, DERIVED_MATERIAL_BYTES)

        return DerivedMaterial(
            sharedZ = normZ,
            salt = salt,
            prk = prk,
            reqKey = reqMat.copyOfRange(0, AES_KEY_BYTES),
            reqIv = reqMat.copyOfRange(AES_KEY_BYTES, DERIVED_MATERIAL_BYTES),
            respKey = respMat.copyOfRange(0, AES_KEY_BYTES),
            respIv = respMat.copyOfRange(AES_KEY_BYTES, DERIVED_MATERIAL_BYTES),
        )
    }

    @JvmStatic
    fun sealRequest(
        plaintextUtf8: String,
        serverPubB64u: String,
        kid: String,
        brandId: String,
        appId: String,
        zoneId: String,
        sdkVer: String,
        httpMethod: String,
        httpPath: String,
        tsMs: Long = System.currentTimeMillis(),
    ): SealedRequest {
        val nonceRaw = ByteArray(NONCE_BYTES).also { SECURE_RANDOM.nextBytes(it) }
        val kpg = KeyPairGenerator.getInstance("EC")
        kpg.initialize(ECGenParameterSpec("secp256r1"), SECURE_RANDOM)
        val ephemeralKp: KeyPair = kpg.generateKeyPair()
        val epkRaw = encodeP256PublicKeyUncompressed(ephemeralKp.public as ECPublicKey)
        val serverPubRaw = base64UrlDecode(serverPubB64u)
        val meta = RequestEnvelopeMeta(
            kid = kid,
            alg = ALG_P256,
            brandId = brandId,
            appId = appId,
            zoneId = zoneId,
            sdkVer = sdkVer,
            tsMs = tsMs,
            nonceB64u = base64UrlEncode(nonceRaw),
            httpMethod = httpMethod.uppercase(),
            httpPath = httpPath,
        )
        return sealRequestWithKey(
            plaintextUtf8 = plaintextUtf8,
            serverPubRaw = serverPubRaw,
            clientEphemeralPrivate = ephemeralKp.private,
            clientEphemeralPubRaw = epkRaw,
            nonceRaw = nonceRaw,
            meta = meta,
        )
    }

    /**
     * Deterministic seal entry point for RFC / golden-vector interop tests.
     */
    @JvmStatic
    fun sealRequestDeterministic(
        plaintextUtf8: String,
        serverPubRaw: ByteArray,
        clientEphemeralPrivateD: ByteArray,
        clientEphemeralPubRaw: ByteArray,
        nonceRaw: ByteArray,
        meta: RequestEnvelopeMeta,
    ): SealedRequest {
        val priv = decodeP256PrivateKey(clientEphemeralPrivateD)
        return sealRequestWithKey(
            plaintextUtf8 = plaintextUtf8,
            serverPubRaw = serverPubRaw,
            clientEphemeralPrivate = priv,
            clientEphemeralPubRaw = clientEphemeralPubRaw,
            nonceRaw = nonceRaw,
            meta = meta,
        )
    }

    private fun sealRequestWithKey(
        plaintextUtf8: String,
        serverPubRaw: ByteArray,
        clientEphemeralPrivate: PrivateKey,
        clientEphemeralPubRaw: ByteArray,
        nonceRaw: ByteArray,
        meta: RequestEnvelopeMeta,
    ): SealedRequest {
        require(serverPubRaw.size == 65 && serverPubRaw[0] == 0x04.toByte()) {
            "Expected 65-byte uncompressed P-256 server public key"
        }
        require(clientEphemeralPubRaw.size == 65 && clientEphemeralPubRaw[0] == 0x04.toByte()) {
            "Expected 65-byte uncompressed P-256 client ephemeral public key"
        }
        require(nonceRaw.size == NONCE_BYTES) { "Expected 16-byte nonce" }

        val serverPubKey = decodeP256PublicKeyUncompressed(serverPubRaw)
        val sharedZ = computeEcdhP256(clientEphemeralPrivate, serverPubKey)
        val derived = deriveMaterial(
            epkClientRaw = clientEphemeralPubRaw,
            spkServerRaw = serverPubRaw,
            sharedZ = sharedZ,
            nonceRaw = nonceRaw,
            kid = meta.kid,
            appId = meta.appId,
        )
        val aad = buildRequestAad(meta)
        val ctWithTag = aesGcmEncrypt(derived.reqKey, derived.reqIv, plaintextUtf8.toByteArray(Charsets.UTF_8), aad)
        val envelope = JSONObject().apply {
            put("v", PROTOCOL_VERSION)
            put("alg", meta.alg)
            put("kid", meta.kid)
            put("brand_id", meta.brandId)
            put("app_id", meta.appId)
            put("zone_id", meta.zoneId)
            put("sdk_ver", meta.sdkVer)
            put("ts_ms", meta.tsMs)
            put("nonce", meta.nonceB64u)
            put("epk", base64UrlEncode(clientEphemeralPubRaw))
            put("ct", base64UrlEncode(ctWithTag))
        }
        val session = CryptoSession(
            kid = meta.kid,
            brandId = meta.brandId,
            appId = meta.appId,
            nonceB64u = meta.nonceB64u,
            respKey = derived.respKey.copyOf(),
            respIv = derived.respIv.copyOf(),
        )
        return SealedRequest(envelopeJson = envelope, session = session, derived = derived)
    }

    @JvmStatic
    fun openResponse(
        envelopeJson: JSONObject,
        session: CryptoSession,
        httpStatus: Int,
    ): String {
        val v = envelopeJson.optInt("v", 0)
        require(v == PROTOCOL_VERSION) { "Unsupported adsos-enc version: $v" }
        val kid = envelopeJson.optString("kid", "")
        require(kid == session.kid) { "Response kid mismatch" }
        val nonce = envelopeJson.optString("nonce", "")
        require(nonce == session.nonceB64u) { "Response nonce mismatch" }
        val ctWithTag = base64UrlDecode(envelopeJson.getString("ct"))
        require(ctWithTag.size >= GCM_TAG_BYTES) { "Response ciphertext truncated" }
        val aad = buildResponseAad(session.kid, session.brandId, session.appId, session.nonceB64u, httpStatus)
        val pt = aesGcmDecrypt(session.respKey, session.respIv, ctWithTag, aad)
        return String(pt, Charsets.UTF_8)
    }

    /**
     * Server-side request open & response seal helpers (used by JVM interop / golden-vector tests).
     */
    @JvmStatic
    fun openRequestForTest(
        envelopeJson: JSONObject,
        serverPrivateD: ByteArray,
        serverPubRaw: ByteArray,
        httpMethod: String,
        httpPath: String,
    ): Pair<String, DerivedMaterial> {
        val v = envelopeJson.optInt("v", 0)
        require(v == PROTOCOL_VERSION) { "Unsupported version: $v" }
        val meta = RequestEnvelopeMeta(
            kid = envelopeJson.getString("kid"),
            alg = envelopeJson.getString("alg"),
            brandId = envelopeJson.getString("brand_id"),
            appId = envelopeJson.getString("app_id"),
            zoneId = envelopeJson.getString("zone_id"),
            sdkVer = envelopeJson.getString("sdk_ver"),
            tsMs = envelopeJson.getLong("ts_ms"),
            nonceB64u = envelopeJson.getString("nonce"),
            httpMethod = httpMethod.uppercase(),
            httpPath = httpPath,
        )
        val epkRaw = base64UrlDecode(envelopeJson.getString("epk"))
        val nonceRaw = base64UrlDecode(meta.nonceB64u)
        val ctWithTag = base64UrlDecode(envelopeJson.getString("ct"))

        val serverPriv = decodeP256PrivateKey(serverPrivateD)
        val clientPub = decodeP256PublicKeyUncompressed(epkRaw)
        val sharedZ = computeEcdhP256(serverPriv, clientPub)
        val derived = deriveMaterial(epkRaw, serverPubRaw, sharedZ, nonceRaw, meta.kid, meta.appId)
        val aad = buildRequestAad(meta)
        val pt = aesGcmDecrypt(derived.reqKey, derived.reqIv, ctWithTag, aad)
        return String(pt, Charsets.UTF_8) to derived
    }

    @JvmStatic
    fun sealResponseForTest(
        plaintextUtf8: String,
        derived: DerivedMaterial,
        kid: String,
        brandId: String,
        appId: String,
        nonceB64u: String,
        httpStatus: Int,
    ): JSONObject {
        val aad = buildResponseAad(kid, brandId, appId, nonceB64u, httpStatus)
        val ctWithTag = aesGcmEncrypt(derived.respKey, derived.respIv, plaintextUtf8.toByteArray(Charsets.UTF_8), aad)
        return JSONObject().apply {
            put("v", PROTOCOL_VERSION)
            put("kid", kid)
            put("nonce", nonceB64u)
            put("ct", base64UrlEncode(ctWithTag))
        }
    }

    // --- JCA primitives ---

    private fun computeEcdhP256(privateKey: PrivateKey, publicKey: PublicKey): ByteArray {
        val ka = KeyAgreement.getInstance("ECDH")
        ka.init(privateKey)
        ka.doPhase(publicKey, true)
        return normalizeFixedBytes(ka.generateSecret(), 32)
    }

    private fun decodeP256PublicKeyUncompressed(raw65: ByteArray): ECPublicKey {
        require(raw65.size == 65 && raw65[0] == 0x04.toByte()) { "Invalid uncompressed P-256 point" }
        val x = BigInteger(1, raw65.copyOfRange(1, 33))
        val y = BigInteger(1, raw65.copyOfRange(33, 65))
        val kf = KeyFactory.getInstance("EC")
        return kf.generatePublic(ECPublicKeySpec(ECPoint(x, y), P256_SPEC)) as ECPublicKey
    }

    private fun decodeP256PrivateKey(dRaw32: ByteArray): PrivateKey {
        val kf = KeyFactory.getInstance("EC")
        return kf.generatePrivate(ECPrivateKeySpec(BigInteger(1, dRaw32), P256_SPEC))
    }

    private fun encodeP256PublicKeyUncompressed(pub: ECPublicKey): ByteArray {
        val x = toUnsignedFixedBytes(pub.w.affineX, 32)
        val y = toUnsignedFixedBytes(pub.w.affineY, 32)
        val out = ByteArray(65)
        out[0] = 0x04
        System.arraycopy(x, 0, out, 1, 32)
        System.arraycopy(y, 0, out, 33, 32)
        return out
    }

    private fun hmacSha256(key: ByteArray, data: ByteArray): ByteArray {
        val mac = Mac.getInstance("HmacSHA256")
        mac.init(SecretKeySpec(key, "HmacSHA256"))
        return mac.doFinal(data)
    }

    private fun hkdfExpandSha256(prk: ByteArray, info: ByteArray, length: Int): ByteArray {
        val out = ByteArray(length)
        var t = ByteArray(0)
        var offset = 0
        var counter = 1
        while (offset < length) {
            val mac = Mac.getInstance("HmacSHA256")
            mac.init(SecretKeySpec(prk, "HmacSHA256"))
            mac.update(t)
            mac.update(info)
            mac.update(counter.toByte())
            t = mac.doFinal()
            val take = minOf(t.size, length - offset)
            System.arraycopy(t, 0, out, offset, take)
            offset += take
            counter++
        }
        return out
    }

    private fun aesGcmEncrypt(key: ByteArray, iv: ByteArray, plaintext: ByteArray, aad: ByteArray): ByteArray {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(GCM_TAG_BITS, iv))
        cipher.updateAAD(aad)
        return cipher.doFinal(plaintext)
    }

    private fun aesGcmDecrypt(key: ByteArray, iv: ByteArray, ctWithTag: ByteArray, aad: ByteArray): ByteArray {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(GCM_TAG_BITS, iv))
        cipher.updateAAD(aad)
        return cipher.doFinal(ctWithTag)
    }

    // --- Pure RFC 8032 Ed25519 verification fallback (Android API 21-32 safe) ---

    private val ED_P = BigInteger.ONE.shiftLeft(255).subtract(BigInteger.valueOf(19))
    private val ED_L = BigInteger.ONE.shiftLeft(252).add(BigInteger("27742317777372353535851937790883648493"))
    private val ED_D = BigInteger.valueOf(-121665)
        .multiply(BigInteger.valueOf(121666).modInverse(ED_P))
        .mod(ED_P)
    private val ED_SQRT_M1 = BigInteger.valueOf(2).modPow(ED_P.subtract(BigInteger.ONE).shiftRight(2), ED_P)
    private val ED_BY = BigInteger.valueOf(4).multiply(BigInteger.valueOf(5).modInverse(ED_P)).mod(ED_P)
    private val ED_BX: BigInteger by lazy {
        val y2 = ED_BY.multiply(ED_BY).mod(ED_P)
        val u = y2.subtract(BigInteger.ONE).mod(ED_P)
        val v = ED_D.multiply(y2).add(BigInteger.ONE).mod(ED_P)
        var x = recoverEdX(u, v)!!
        if (x.testBit(0)) x = ED_P.subtract(x)
        x
    }

    private data class EdExtPoint(val x: BigInteger, val y: BigInteger, val z: BigInteger, val t: BigInteger)

    private fun recoverEdX(u: BigInteger, v: BigInteger): BigInteger? {
        val v3 = v.modPow(BigInteger.valueOf(3), ED_P)
        val v7 = v3.multiply(v3).mod(ED_P).multiply(v).mod(ED_P)
        val exp = ED_P.subtract(BigInteger.valueOf(5)).shiftRight(3)
        var x = u.multiply(v3).mod(ED_P).multiply(u.multiply(v7).mod(ED_P).modPow(exp, ED_P)).mod(ED_P)
        val check = v.multiply(x).mod(ED_P).multiply(x).mod(ED_P)
        val uMod = u.mod(ED_P)
        if (check != uMod) {
            if (check == ED_P.subtract(uMod).mod(ED_P)) {
                x = x.multiply(ED_SQRT_M1).mod(ED_P)
            } else {
                return null
            }
        }
        return x
    }

    private fun decodeEdPoint(raw32: ByteArray): EdExtPoint? {
        if (raw32.size != 32) return null
        val signBit = (raw32[31].toInt() ushr 7) and 1
        val copy = raw32.copyOf()
        copy[31] = (copy[31].toInt() and 0x7f).toByte()
        val y = littleEndianToBigInt(copy)
        if (y >= ED_P) return null
        val y2 = y.multiply(y).mod(ED_P)
        val u = y2.subtract(BigInteger.ONE).mod(ED_P)
        val v = ED_D.multiply(y2).add(BigInteger.ONE).mod(ED_P)
        var x = recoverEdX(u, v) ?: return null
        if (x == BigInteger.ZERO && signBit == 1) return null
        if ((if (x.testBit(0)) 1 else 0) != signBit) {
            x = ED_P.subtract(x).mod(ED_P)
        }
        return EdExtPoint(x, y, BigInteger.ONE, x.multiply(y).mod(ED_P))
    }

    private fun edAdd(p1: EdExtPoint, p2: EdExtPoint): EdExtPoint {
        val a = p1.y.subtract(p1.x).multiply(p2.y.subtract(p2.x)).mod(ED_P)
        val b = p1.y.add(p1.x).multiply(p2.y.add(p2.x)).mod(ED_P)
        val c = BigInteger.valueOf(2).multiply(p1.t).multiply(p2.t).multiply(ED_D).mod(ED_P)
        val d = BigInteger.valueOf(2).multiply(p1.z).multiply(p2.z).mod(ED_P)
        val e = b.subtract(a).mod(ED_P)
        val f = d.subtract(c).mod(ED_P)
        val g = d.add(c).mod(ED_P)
        val h = b.add(a).mod(ED_P)
        return EdExtPoint(
            x = e.multiply(f).mod(ED_P),
            y = g.multiply(h).mod(ED_P),
            z = f.multiply(g).mod(ED_P),
            t = e.multiply(h).mod(ED_P),
        )
    }

    private fun edScalarMul(point: EdExtPoint, scalar: BigInteger): EdExtPoint {
        var q = EdExtPoint(BigInteger.ZERO, BigInteger.ONE, BigInteger.ONE, BigInteger.ZERO)
        var p = point
        var k = scalar
        while (k > BigInteger.ZERO) {
            if (k.testBit(0)) q = edAdd(q, p)
            p = edAdd(p, p)
            k = k.shiftRight(1)
        }
        return q
    }

    private fun edEqual(a: EdExtPoint, b: EdExtPoint): Boolean {
        val xEq = a.x.multiply(b.z).subtract(b.x.multiply(a.z)).mod(ED_P) == BigInteger.ZERO
        val yEq = a.y.multiply(b.z).subtract(b.y.multiply(a.z)).mod(ED_P) == BigInteger.ZERO
        return xEq && yEq
    }

    internal fun verifyEd25519Pure(publicKeyRaw32: ByteArray, message: ByteArray, signature64: ByteArray): Boolean {
        if (publicKeyRaw32.size != 32 || signature64.size != 64) return false
        val aPoint = decodeEdPoint(publicKeyRaw32) ?: return false
        val rBytes = signature64.copyOfRange(0, 32)
        val sBytes = signature64.copyOfRange(32, 64)
        val rPoint = decodeEdPoint(rBytes) ?: return false
        val s = littleEndianToBigInt(sBytes)
        if (s >= ED_L) return false
        val sha512 = MessageDigest.getInstance("SHA-512")
        sha512.update(rBytes)
        sha512.update(publicKeyRaw32)
        sha512.update(message)
        val k = littleEndianToBigInt(sha512.digest()).mod(ED_L)
        val baseB = EdExtPoint(ED_BX, ED_BY, BigInteger.ONE, ED_BX.multiply(ED_BY).mod(ED_P))
        val lhs = edScalarMul(baseB, s)
        val rhs = edAdd(rPoint, edScalarMul(aPoint, k))
        return edEqual(lhs, rhs)
    }

    private fun littleEndianToBigInt(bytes: ByteArray): BigInteger {
        val reversed = ByteArray(bytes.size)
        for (i in bytes.indices) reversed[bytes.size - 1 - i] = bytes[i]
        return BigInteger(1, reversed)
    }

    // --- Pure RFC 4648 Section 5 base64url (no padding) & hex utilities ---

    private const val B64U_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_"
    private val B64U_DECODE_TABLE = IntArray(128) { -1 }.apply {
        for (i in B64U_ALPHABET.indices) this[B64U_ALPHABET[i].code] = i
        this['+'.code] = 62
        this['/'.code] = 63
    }

    @JvmStatic
    fun base64UrlEncode(input: ByteArray): String {
        if (input.isEmpty()) return ""
        val sb = StringBuilder(((input.size + 2) / 3) * 4)
        var i = 0
        while (i < input.size) {
            val b0 = input[i].toInt() and 0xFF
            val has1 = i + 1 < input.size
            val has2 = i + 2 < input.size
            val b1 = if (has1) input[i + 1].toInt() and 0xFF else 0
            val b2 = if (has2) input[i + 2].toInt() and 0xFF else 0
            sb.append(B64U_ALPHABET[b0 ushr 2])
            sb.append(B64U_ALPHABET[((b0 and 0x03) shl 4) or (b1 ushr 4)])
            if (has1) sb.append(B64U_ALPHABET[((b1 and 0x0F) shl 2) or (b2 ushr 6)])
            if (has2) sb.append(B64U_ALPHABET[b2 and 0x3F])
            i += 3
        }
        return sb.toString()
    }

    @JvmStatic
    fun base64UrlDecode(encoded: String): ByteArray {
        val clean = encoded.trim().trimEnd('=')
        if (clean.isEmpty()) return ByteArray(0)
        val out = ByteArray((clean.length * 3) / 4)
        var outIdx = 0
        var i = 0
        while (i < clean.length) {
            val c0 = decodeB64Char(clean[i])
            val c1 = if (i + 1 < clean.length) decodeB64Char(clean[i + 1]) else throw IllegalArgumentException("Invalid base64url length")
            val has2 = i + 2 < clean.length
            val has3 = i + 3 < clean.length
            val c2 = if (has2) decodeB64Char(clean[i + 2]) else 0
            val c3 = if (has3) decodeB64Char(clean[i + 3]) else 0
            out[outIdx++] = ((c0 shl 2) or (c1 ushr 4)).toByte()
            if (has2) out[outIdx++] = (((c1 and 0x0F) shl 4) or (c2 ushr 2)).toByte()
            if (has3) out[outIdx++] = (((c2 and 0x03) shl 6) or c3).toByte()
            i += 4
        }
        return if (outIdx == out.size) out else out.copyOf(outIdx)
    }

    private fun decodeB64Char(ch: Char): Int {
        val code = ch.code
        val v = if (code in 0..127) B64U_DECODE_TABLE[code] else -1
        if (v < 0) throw IllegalArgumentException("Invalid base64url character: $ch")
        return v
    }

    @JvmStatic
    fun hexToBytes(hex: String): ByteArray {
        val clean = hex.trim()
        require(clean.length % 2 == 0) { "Odd hex length" }
        val out = ByteArray(clean.length / 2)
        for (i in out.indices) {
            val hi = Character.digit(clean[i * 2], 16)
            val lo = Character.digit(clean[i * 2 + 1], 16)
            require(hi >= 0 && lo >= 0) { "Invalid hex character" }
            out[i] = ((hi shl 4) or lo).toByte()
        }
        return out
    }

    @JvmStatic
    fun bytesToHex(bytes: ByteArray): String {
        val chars = "0123456789abcdef"
        val sb = StringBuilder(bytes.size * 2)
        for (b in bytes) {
            val v = b.toInt() and 0xFF
            sb.append(chars[v ushr 4])
            sb.append(chars[v and 0x0F])
        }
        return sb.toString()
    }

    private fun normalizeFixedBytes(raw: ByteArray, size: Int): ByteArray {
        if (raw.size == size) return raw
        if (raw.size > size) return raw.copyOfRange(raw.size - size, raw.size)
        val out = ByteArray(size)
        System.arraycopy(raw, 0, out, size - raw.size, raw.size)
        return out
    }

    private fun toUnsignedFixedBytes(v: BigInteger, size: Int): ByteArray {
        val raw = v.toByteArray()
        val stripped = if (raw.size > size && raw[0] == 0.toByte()) raw.copyOfRange(1, raw.size) else raw
        return normalizeFixedBytes(stripped, size)
    }
}
