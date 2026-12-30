package io.adsos.sdk

import android.content.Context
import android.os.Build
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.MessageDigest
import java.security.spec.ECGenParameterSpec
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference

/**
 * Google Play Integrity API (Standard Requests) + Android Key Attestation fallback adapter.
 * Zero compile-time Play Services requirement: integrates cleanly with
 * `com.google.android.play:integrity` at runtime when bundled by the host app, while
 * exposing an injectable provider interface for deterministic JVM/Robolectric unit tests.
 */
object AdsosPlayIntegrity {
    const val KIND_PLAY_INTEGRITY = "play_integrity"
    const val KIND_ANDROID_KEY_ATTESTATION = "android_key_attestation"

    data class TokenResult(
        val kind: String,
        val token: String,
        val requestHash: String = "",
        val certChainDerB64: List<String> = emptyList(),
        val attestationTier: String = "unknown",
    )

    interface IntegrityTokenProvider {
        fun prepare(cloudProjectNumber: Long) {}
        fun requestToken(requestHash: String, challengeNonce: String = ""): TokenResult
    }

    /**
     * Computes canonical Play Integrity `requestHash`:
     *   base64url_nopad(SHA256(brand_id || "|" || app_id || "|" || zone_id || "|" || nonce || "|" || ts_ms))
     */
    @JvmStatic
    fun computeRequestHash(
        brandId: String,
        appId: String,
        zoneId: String,
        nonce: String,
        tsMs: Long,
    ): String {
        val canonical = "${brandId.trim()}|${appId.trim()}|${zoneId.trim()}|${nonce.trim()}|$tsMs"
        val digest = MessageDigest.getInstance("SHA-256").digest(canonical.toByteArray(Charsets.UTF_8))
        return AdsosCryptoEnvelope.base64UrlEncode(digest)
    }

    /**
     * Reflection-based Standard Play Integrity API provider for Android API 21+ apps
     * that include `com.google.android.play:integrity` on their runtime classpath.
     */
    class StandardPlayIntegrityProvider(
        private val context: Context,
        private val cloudProjectNumber: Long,
        private val timeoutMs: Long = 5_000L,
    ) : IntegrityTokenProvider {
        @Volatile
        private var cachedTokenProvider: Any? = null

        override fun prepare(cloudProjectNumber: Long) {
            ensureTokenProvider(cloudProjectNumber)
        }

        private fun ensureTokenProvider(projectNum: Long): Any {
            cachedTokenProvider?.let { return it }
            val factoryClass = Class.forName("com.google.android.play.core.integrity.IntegrityManagerFactory")
            val createStandard = factoryClass.getMethod("createStandard", Context::class.java)
            val standardManager = createStandard.invoke(null, context.applicationContext)
                ?: throw IllegalStateException("IntegrityManagerFactory.createStandard returned null")

            val prepReqClass = Class.forName("com.google.android.play.core.integrity.StandardIntegrityManager\$PrepareIntegrityTokenRequest")
            val prepBuilder = prepReqClass.getMethod("builder").invoke(null)
            prepBuilder.javaClass.getMethod("setCloudProjectNumber", Long::class.javaPrimitiveType)
                .invoke(prepBuilder, projectNum)
            val prepReq = prepBuilder.javaClass.getMethod("build").invoke(prepBuilder)

            val task = standardManager.javaClass
                .getMethod("prepareIntegrityToken", prepReqClass)
                .invoke(standardManager, prepReq)
                ?: throw IllegalStateException("prepareIntegrityToken returned null task")

            val provider = awaitGmsTask(task, timeoutMs)
                ?: throw IllegalStateException("Play Integrity token provider unavailable")
            cachedTokenProvider = provider
            return provider
        }

        override fun requestToken(requestHash: String, challengeNonce: String): TokenResult {
            val provider = ensureTokenProvider(cloudProjectNumber)
            val reqClass = Class.forName("com.google.android.play.core.integrity.StandardIntegrityManager\$StandardIntegrityTokenRequest")
            val reqBuilder = reqClass.getMethod("builder").invoke(null)
            reqBuilder.javaClass.getMethod("setRequestHash", String::class.java)
                .invoke(reqBuilder, requestHash)
            val tokenReq = reqBuilder.javaClass.getMethod("build").invoke(reqBuilder)

            val task = provider.javaClass
                .getMethod("request", reqClass)
                .invoke(provider, tokenReq)
                ?: throw IllegalStateException("StandardIntegrityTokenProvider.request returned null task")

            val tokenResponse = awaitGmsTask(task, timeoutMs)
                ?: throw IllegalStateException("Play Integrity token response unavailable")
            val piTok = tokenResponse.javaClass.getMethod("token").invoke(tokenResponse) as? String
                ?: throw IllegalStateException("Play Integrity token string missing")
            return TokenResult(
                kind = KIND_PLAY_INTEGRITY,
                token = piTok,
                requestHash = requestHash,
                attestationTier = "device",
            )
        }

        private fun awaitGmsTask(task: Any, waitMs: Long): Any? {
            val latch = CountDownLatch(1)
            val resultRef = AtomicReference<Any?>(null)
            val errorRef = AtomicReference<Throwable?>(null)

            val onSuccessIface = Class.forName("com.google.android.gms.tasks.OnSuccessListener")
            val onFailureIface = Class.forName("com.google.android.gms.tasks.OnFailureListener")

            val successProxy = java.lang.reflect.Proxy.newProxyInstance(
                onSuccessIface.classLoader,
                arrayOf(onSuccessIface),
            ) { _, method, args ->
                if (method.name == "onSuccess") {
                    resultRef.set(args?.getOrNull(0))
                    latch.countDown()
                }
                null
            }
            val failureProxy = java.lang.reflect.Proxy.newProxyInstance(
                onFailureIface.classLoader,
                arrayOf(onFailureIface),
            ) { _, method, args ->
                if (method.name == "onFailure") {
                    errorRef.set(args?.getOrNull(0) as? Throwable)
                    latch.countDown()
                }
                null
            }

            task.javaClass.getMethod("addOnSuccessListener", onSuccessIface).invoke(task, successProxy)
            task.javaClass.getMethod("addOnFailureListener", onFailureIface).invoke(task, failureProxy)

            if (!latch.await(waitMs, TimeUnit.MILLISECONDS)) {
                throw IllegalStateException("Play Integrity request timed out after ${waitMs}ms")
            }
            errorRef.get()?.let { throw IllegalStateException("Play Integrity failed: ${it.message}", it) }
            return resultRef.get()
        }
    }

    /**
     * Android Key Attestation fallback (API 24+, OID 1.3.6.1.4.1.11129.2.1.17) for
     * non-GMS devices (domestic OEMs, Fire OS, etc.).
     */
    class AndroidKeyAttestationProvider(
        private val keyAlias: String = "adsos_key_attest_v1",
    ) : IntegrityTokenProvider {
        override fun requestToken(requestHash: String, challengeNonce: String): TokenResult {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.N) {
                throw UnsupportedOperationException("Android Key Attestation requires API 24+")
            }
            val challengeBytes = (challengeNonce.ifBlank { requestHash }).toByteArray(Charsets.UTF_8)
            val ks = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
            if (ks.containsAlias(keyAlias)) {
                runCatching { ks.deleteEntry(keyAlias) }
            }
            val kpg = KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, "AndroidKeyStore")
            val spec = KeyGenParameterSpec.Builder(
                keyAlias,
                KeyProperties.PURPOSE_SIGN,
            )
                .setAlgorithmParameterSpec(ECGenParameterSpec("secp256r1"))
                .setDigests(KeyProperties.DIGEST_SHA256)
                .setAttestationChallenge(challengeBytes)
                .build()
            kpg.initialize(spec)
            kpg.generateKeyPair()

            val chain = ks.getCertificateChain(keyAlias)
                ?: throw IllegalStateException("Key Attestation certificate chain unavailable")
            val encodedChain = chain.map { AdsosCryptoEnvelope.base64UrlEncode(it.encoded) }
            val tok = encodedChain.joinToString(".")
            return TokenResult(
                kind = KIND_ANDROID_KEY_ATTESTATION,
                token = tok,
                requestHash = requestHash,
                certChainDerB64 = encodedChain,
                attestationTier = "key_attest",
            )
        }
    }

    /**
     * Coordinates Play Integrity primary token acquisition with optional Android Key Attestation fallback.
     */
    class Coordinator(
        private val primaryProvider: IntegrityTokenProvider,
        private val fallbackProvider: IntegrityTokenProvider? = null,
    ) {
        fun prepare(cloudProjectNumber: Long) {
            runCatching { primaryProvider.prepare(cloudProjectNumber) }
        }

        fun obtainAttestation(
            brandId: String,
            appId: String,
            zoneId: String,
            nonce: String,
            tsMs: Long = System.currentTimeMillis(),
        ): Pair<TokenResult, AdsosClient.DeviceAttestation> {
            val reqHash = computeRequestHash(brandId, appId, zoneId, nonce, tsMs)
            val tokenRes = try {
                primaryProvider.requestToken(reqHash, nonce)
            } catch (primaryErr: Throwable) {
                if (fallbackProvider != null) {
                    fallbackProvider.requestToken(reqHash, nonce)
                } else {
                    throw primaryErr
                }
            }
            val tok = tokenRes.token
            val att = AdsosClient.DeviceAttestation(
                kind = tokenRes.kind,
                token = tok,
                timestamp = tsMs / 1000L,
                appId = appId,
            )
            return tokenRes to att
        }
    }
}
