package io.adsos.sdk

import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.opengl.EGL14
import android.opengl.EGLConfig
import android.opengl.EGLContext
import android.opengl.EGLDisplay
import android.opengl.EGLSurface
import android.opengl.GLES20
import android.os.BatteryManager
import android.os.Build
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlin.math.min

/**
 * Privacy-safe Android device integrity collector producing structured `mobile_signals`
 * (booleans, enums, and bounded tag buckets — zero PII, zero hardware identifiers).
 */
object AdsosDeviceIntegrity {
    const val MAX_EMULATOR_SIGNALS = 8
    const val EMULATOR_SCORE_THRESHOLD_BPS = 3000

    data class MobileSignals(
        val isEmulator: Boolean = false,
        val isRooted: Boolean = false,
        val hookDetected: Boolean = false,
        val sensorCount: Int = 0,
        val missingSensors: Boolean = false,
        val emulatorScoreBps: Int = 0,
        val emulatorSignals: List<String> = emptyList(),
        val glRendererSuspicious: Boolean = false,
        val abiMismatch: Boolean = false,
        val sensorStaticNoise: Boolean = false,
        val thermalBatteryStatic: Boolean = false,
        val appCryptoVerified: Boolean? = null,
        val appCryptoMode: String? = null,
        val appCryptoKeyId: String? = null,
        val attestationTier: String? = null,
        val appAccessRisk: String? = null,
        val appBundleId: String? = null,
        val platform: String = "android",
    ) {
        fun toJson(): JSONObject = JSONObject().apply {
            put("is_emulator", isEmulator)
            put("is_rooted", isRooted)
            put("hook_detected", hookDetected)
            put("sensor_count", sensorCount.coerceAtLeast(0))
            put("missing_sensors", missingSensors)
            put("emulator_score_bps", emulatorScoreBps.coerceIn(0, 10000))
            if (emulatorSignals.isNotEmpty()) {
                put("emulator_signals", JSONArray(emulatorSignals.take(MAX_EMULATOR_SIGNALS)))
            }
            put("gl_renderer_suspicious", glRendererSuspicious)
            put("abi_mismatch", abiMismatch)
            put("sensor_static_noise", sensorStaticNoise)
            put("thermal_battery_static", thermalBatteryStatic)
            appCryptoVerified?.let { put("app_crypto_verified", it) }
            appCryptoMode?.takeIf { it.isNotBlank() }?.let { put("app_crypto_mode", it) }
            appCryptoKeyId?.takeIf { it.isNotBlank() }?.let { put("app_crypto_key_id", it) }
            attestationTier?.takeIf { it.isNotBlank() }?.let { put("attestation_tier", it) }
            appAccessRisk?.takeIf { it.isNotBlank() }?.let { put("app_access_risk", it) }
            appBundleId?.takeIf { it.isNotBlank() }?.let { put("app_bundle_id", it) }
            put("platform", platform.ifBlank { "android" })
        }
    }

    /**
     * Injectable snapshot of low-level environment signals so both real Android devices
     * and JVM/Robolectric unit tests execute the exact same classification logic.
     */
    data class DeviceEnvironmentSnapshot(
        val fingerprint: String = "",
        val model: String = "",
        val product: String = "",
        val hardware: String = "",
        val board: String = "",
        val manufacturer: String = "",
        val brand: String = "",
        val device: String = "",
        val tags: String = "",
        val supportedAbis: List<String> = emptyList(),
        val existingPaths: Set<String> = emptySet(),
        val glRenderer: String = "",
        val glVendor: String = "",
        val cpuInfoText: String = "",
        val sensorCount: Int = 0,
        val accelerometerSamples: List<FloatArray> = emptyList(),
        val gyroscopeSamples: List<FloatArray> = emptyList(),
        val batteryLevel: Int? = null,
        val batteryPluggedAc: Boolean = false,
        val batteryTempTenthsC: Int? = null,
        val batteryVoltageMv: Int? = null,
        val thermalZoneCount: Int? = null,
        val procMapsLines: List<String> = emptyList(),
        val procTaskComms: List<String> = emptyList(),
        val stackClassNames: List<String> = emptyList(),
        val appBundleId: String? = null,
    )

    private val EMULATOR_FINGERPRINT_MARKERS = listOf(
        "generic", "unknown", "google/sdk_gphone", "vbox86", "test-keys",
        "bluestacks", "nox", "ldplayer", "ttvm_hdragon", "andy", "genymotion", "memu", "mumu",
    )

    private val EMULATOR_BUILD_MARKERS = listOf(
        "goldfish", "ranchu", "vbox86", "sdk_gphone", "android sdk built for",
        "emulator", "genymotion", "bluestacks", "nox", "memu", "ldplayer", "mumu", "bstk", "qemu",
    )

    val EMULATOR_DEVICE_PATHS = listOf(
        "/dev/qemu_pipe",
        "/dev/socket/qemud",
        "/dev/goldfish_pipe",
        "/system/lib/libc_malloc_debug_qemu.so",
        "/sys/qemu_trace",
        "/system/bin/qemu-props",
        "/dev/vboxguest",
        "/dev/vboxuser",
        "/data/youwave_id",
        "/system/bin/bstfolderd",
        "/system/bin/nox-prop",
        "/system/bin/ldinit",
        "/system/bin/microvirt-prop",
    )

    private val SUSPICIOUS_GL_MARKERS = listOf(
        "swiftshader", "android emulator", "google swiftshader", "bluestacks",
        "llvmpipe", "virgl", "mesa", "vmware", "virtualbox", "subzero",
    )

    private val ARM_ONLY_HANDSET_BRANDS = listOf(
        "pixel", "samsung", "xiaomi", "redmi", "poco", "oppo", "oneplus",
        "vivo", "iqoo", "huawei", "honor", "realme", "motorola", "sony",
    )

    val ROOT_PATHS = listOf(
        "/system/xbin/su",
        "/system/bin/su",
        "/sbin/su",
        "/su/bin/su",
        "/data/local/su",
        "/data/local/xbin/su",
        "/sbin/.magisk",
        "/data/adb/magisk",
        "/data/adb/ksu",
        "/system/app/Superuser.apk",
    )

    private val HOOK_MAP_MARKERS = listOf(
        "frida-agent", "frida-gadget", "libfrida", "libxposed", "liblspd",
        "substrate", "libepic", "sandhook", "libwhale",
    )

    private val HOOK_THREAD_COMMS = setOf(
        "gmain", "gum-js-loop", "pool-frida", "linjector", "gdbus",
    )

    private val HOOK_CLASS_MARKERS = listOf(
        "de.robv.android.xposed.xposedbridge",
        "io.github.lsposed",
        "com.saurik.substrate",
        "com.elderdrivers.riru",
    )

    @Volatile
    private var cachedGlInfo: Pair<String, String>? = null

    fun evaluate(snapshot: DeviceEnvironmentSnapshot): MobileSignals {
        var scoreBps = 0
        val tags = LinkedHashSet<String>()

        // 1. Build.* emulator markers (QEMU/Goldfish/Ranchu/BlueStacks/Nox/LDPlayer/Genymotion/MEmu)
        val fpLow = snapshot.fingerprint.lowercase()
        val combinedBuild = listOf(
            snapshot.model,
            snapshot.product,
            snapshot.hardware,
            snapshot.board,
            snapshot.manufacturer,
            snapshot.brand,
            snapshot.device,
        ).joinToString(" ").lowercase()

        val fpMatched = EMULATOR_FINGERPRINT_MARKERS.any { fpLow.contains(it) }
        val buildMatched = EMULATOR_BUILD_MARKERS.any { combinedBuild.contains(it) }
        if (fpMatched || buildMatched) {
            scoreBps += 2500
            tags.add("build_props_emulator")
        }

        // 2. QEMU / virtual device paths
        if (EMULATOR_DEVICE_PATHS.any { it in snapshot.existingPaths }) {
            scoreBps += 3500
            tags.add("qemu_or_vm_device_file")
        }

        // 3. OpenGL ES renderer / vendor probe
        val glCombined = "${snapshot.glRenderer} ${snapshot.glVendor}".lowercase()
        val glSuspicious = glCombined.isNotBlank() && SUSPICIOUS_GL_MARKERS.any { glCombined.contains(it) }
        if (glSuspicious) {
            scoreBps += 3000
            tags.add("gl_renderer_software_or_vm")
        }

        // 4. ABI / CPU architecture mismatch
        val abisLow = snapshot.supportedAbis.map { it.lowercase() }
        val hasX86Abi = abisLow.any { it == "x86" || it == "x86_64" }
        val brandModelLow = "${snapshot.brand} ${snapshot.manufacturer} ${snapshot.model}".lowercase()
        val claimsArmHandset = ARM_ONLY_HANDSET_BRANDS.any { brandModelLow.contains(it) }
        val cpuLow = snapshot.cpuInfoText.lowercase()
        val cpuHypervisor = cpuLow.contains("hypervisor") || cpuLow.contains("qemu") || cpuLow.contains("goldfish")
        val abiMismatch = (hasX86Abi && claimsArmHandset) || cpuHypervisor
        if (abiMismatch) {
            scoreBps += 2500
            tags.add("abi_arch_mismatch")
        }

        // 5. Sensor availability & static-zero variance (avoiding false positives on budget phones without gyro)
        val missingSensors = snapshot.sensorCount <= 0
        if (missingSensors) {
            scoreBps += 2000
            tags.add("sensors_missing")
        }
        val accelStatic = hasStaticZeroVariance(snapshot.accelerometerSamples)
        val gyroStatic = hasStaticZeroVariance(snapshot.gyroscopeSamples)
        val sensorStaticNoise = accelStatic || gyroStatic
        if (sensorStaticNoise) {
            scoreBps += 2000
            tags.add("sensor_static_zero_variance")
        }

        // 6. Battery / thermal anomalies
        val batteryFakeStatic = snapshot.batteryLevel == 100 &&
            snapshot.batteryPluggedAc &&
            (snapshot.batteryTempTenthsC == 0 || snapshot.batteryVoltageMv == 0)
        val thermalAbsent = snapshot.thermalZoneCount != null &&
            snapshot.thermalZoneCount == 0 &&
            (snapshot.batteryTempTenthsC == null || snapshot.batteryTempTenthsC == 0)
        val thermalBatteryStatic = batteryFakeStatic || thermalAbsent
        if (thermalBatteryStatic) {
            scoreBps += 1500
            tags.add("battery_thermal_static")
        }

        val cappedScore = min(10000, scoreBps)
        val isEmulator = cappedScore >= EMULATOR_SCORE_THRESHOLD_BPS

        // 7. Root / Magisk / su checks
        val hasRootPath = ROOT_PATHS.any { it in snapshot.existingPaths }
        val hasTestKeys = snapshot.tags.lowercase().contains("test-keys")
        val isRooted = hasRootPath || hasTestKeys

        // 8. Frida / Xposed / LSPosed / Substrate hook checks
        val mapHit = snapshot.procMapsLines.any { line ->
            val low = line.lowercase()
            HOOK_MAP_MARKERS.any { low.contains(it) }
        }
        val commHit = snapshot.procTaskComms.any { it.trim().lowercase() in HOOK_THREAD_COMMS }
        val classHit = snapshot.stackClassNames.any { cls ->
            val low = cls.lowercase()
            HOOK_CLASS_MARKERS.any { low.contains(it) }
        }
        val hookDetected = mapHit || commHit || classHit

        return MobileSignals(
            isEmulator = isEmulator,
            isRooted = isRooted,
            hookDetected = hookDetected,
            sensorCount = snapshot.sensorCount.coerceAtLeast(0),
            missingSensors = missingSensors,
            emulatorScoreBps = cappedScore,
            emulatorSignals = tags.toList().take(MAX_EMULATOR_SIGNALS),
            glRendererSuspicious = glSuspicious,
            abiMismatch = abiMismatch,
            sensorStaticNoise = sensorStaticNoise,
            thermalBatteryStatic = thermalBatteryStatic,
            appBundleId = snapshot.appBundleId?.takeIf { it.isNotBlank() },
            platform = "android",
        )
    }

    internal fun hasStaticZeroVariance(samples: List<FloatArray>): Boolean {
        if (samples.size < 3) return false
        val first = samples.firstOrNull() ?: return false
        if (first.isEmpty()) return false
        val dims = first.size
        for (i in 1 until samples.size) {
            val cur = samples[i]
            if (cur.size < dims) return false
            for (d in 0 until dims) {
                if (cur[d] != first[d]) return false
            }
        }
        return true
    }

    /**
     * Collects structured device integrity signals from the live Android runtime.
     * Safe to invoke off the main thread; degrades gracefully if any OS probe is restricted.
     */
    fun collect(context: Context? = null, sampleSensorsMs: Long = 0L): MobileSignals {
        val existing = LinkedHashSet<String>()
        for (path in EMULATOR_DEVICE_PATHS + ROOT_PATHS) {
            if (runCatching { File(path).exists() }.getOrDefault(false)) {
                existing.add(path)
            }
        }

        val (glRenderer, glVendor) = queryGlRendererCached()
        val cpuInfo = runCatching {
            val f = File("/proc/cpuinfo")
            if (f.canRead()) f.readText().take(4096) else ""
        }.getOrDefault("")

        val sensorManager = runCatching {
            context?.getSystemService(Context.SENSOR_SERVICE) as? SensorManager
        }.getOrNull()
        val sensorCount = runCatching {
            sensorManager?.getSensorList(Sensor.TYPE_ALL)?.size ?: 0
        }.getOrDefault(0)
        val accelSamples = if (sensorManager != null && sampleSensorsMs > 0L) {
            sampleSensor(sensorManager, Sensor.TYPE_ACCELEROMETER, 5, sampleSensorsMs)
        } else {
            emptyList()
        }
        val gyroSamples = if (sensorManager != null && sampleSensorsMs > 0L) {
            sampleSensor(sensorManager, Sensor.TYPE_GYROSCOPE, 5, sampleSensorsMs)
        } else {
            emptyList()
        }

        var batteryLevel: Int? = null
        var batteryPluggedAc = false
        var batteryTemp: Int? = null
        var batteryVoltage: Int? = null
        runCatching {
            val intent: Intent? = context?.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
            if (intent != null) {
                val lvl = intent.getIntExtra(BatteryManager.EXTRA_LEVEL, -1)
                val scale = intent.getIntExtra(BatteryManager.EXTRA_SCALE, 100)
                if (lvl >= 0 && scale > 0) {
                    batteryLevel = (lvl * 100) / scale
                }
                val plugged = intent.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0)
                batteryPluggedAc = plugged == BatteryManager.BATTERY_PLUGGED_AC
                val temp = intent.getIntExtra(BatteryManager.EXTRA_TEMPERATURE, Int.MIN_VALUE)
                if (temp != Int.MIN_VALUE) batteryTemp = temp
                val volt = intent.getIntExtra(BatteryManager.EXTRA_VOLTAGE, Int.MIN_VALUE)
                if (volt != Int.MIN_VALUE) batteryVoltage = volt
            }
        }

        val thermalCount = runCatching {
            val dir = File("/sys/class/thermal")
            if (dir.isDirectory) {
                dir.listFiles { f -> f.name.startsWith("thermal_zone") }?.size ?: 0
            } else {
                null
            }
        }.getOrNull()

        val procMaps = runCatching {
            val f = File("/proc/self/maps")
            if (f.canRead()) f.readLines().take(2048) else emptyList()
        }.getOrDefault(emptyList())

        val taskComms = runCatching {
            val taskDir = File("/proc/self/task")
            if (taskDir.isDirectory) {
                taskDir.listFiles()?.take(128)?.mapNotNull { t ->
                    runCatching { File(t, "comm").readText().trim() }.getOrNull()
                }.orEmpty()
            } else {
                emptyList()
            }
        }.getOrDefault(emptyList())

        val stackClasses = runCatching {
            Throwable().stackTrace.map { it.className }
        }.getOrDefault(emptyList())

        val supportedAbis = runCatching {
            @Suppress("DEPRECATION")
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                Build.SUPPORTED_ABIS?.toList().orEmpty()
            } else {
                listOfNotNull(Build.CPU_ABI, Build.CPU_ABI2)
            }
        }.getOrDefault(emptyList())

        val snap = DeviceEnvironmentSnapshot(
            fingerprint = Build.FINGERPRINT.orEmpty(),
            model = Build.MODEL.orEmpty(),
            product = Build.PRODUCT.orEmpty(),
            hardware = Build.HARDWARE.orEmpty(),
            board = Build.BOARD.orEmpty(),
            manufacturer = Build.MANUFACTURER.orEmpty(),
            brand = Build.BRAND.orEmpty(),
            device = Build.DEVICE.orEmpty(),
            tags = Build.TAGS.orEmpty(),
            supportedAbis = supportedAbis,
            existingPaths = existing,
            glRenderer = glRenderer,
            glVendor = glVendor,
            cpuInfoText = cpuInfo,
            sensorCount = sensorCount,
            accelerometerSamples = accelSamples,
            gyroscopeSamples = gyroSamples,
            batteryLevel = batteryLevel,
            batteryPluggedAc = batteryPluggedAc,
            batteryTempTenthsC = batteryTemp,
            batteryVoltageMv = batteryVoltage,
            thermalZoneCount = thermalCount,
            procMapsLines = procMaps,
            procTaskComms = taskComms,
            stackClassNames = stackClasses,
            appBundleId = runCatching { context?.packageName }.getOrNull(),
        )
        return evaluate(snap)
    }

    private fun queryGlRendererCached(): Pair<String, String> {
        cachedGlInfo?.let { return it }
        val queried = runCatching {
            val display: EGLDisplay = EGL14.eglGetDisplay(EGL14.EGL_DEFAULT_DISPLAY)
            if (display == EGL14.EGL_NO_DISPLAY) return@runCatching "" to ""
            val version = IntArray(2)
            if (!EGL14.eglInitialize(display, version, 0, version, 1)) return@runCatching "" to ""
            try {
                val configAttribs = intArrayOf(
                    EGL14.EGL_RENDERABLE_TYPE, EGL14.EGL_OPENGL_ES2_BIT,
                    EGL14.EGL_SURFACE_TYPE, EGL14.EGL_PBUFFER_BIT,
                    EGL14.EGL_NONE,
                )
                val configs = arrayOfNulls<EGLConfig>(1)
                val numConfigs = IntArray(1)
                if (!EGL14.eglChooseConfig(display, configAttribs, 0, configs, 0, 1, numConfigs, 0) || numConfigs[0] <= 0) {
                    return@runCatching "" to ""
                }
                val cfg = configs[0] ?: return@runCatching "" to ""
                val ctxAttribs = intArrayOf(EGL14.EGL_CONTEXT_CLIENT_VERSION, 2, EGL14.EGL_NONE)
                val ctx: EGLContext = EGL14.eglCreateContext(display, cfg, EGL14.EGL_NO_CONTEXT, ctxAttribs, 0)
                val surfAttribs = intArrayOf(EGL14.EGL_WIDTH, 1, EGL14.EGL_HEIGHT, 1, EGL14.EGL_NONE)
                val surf: EGLSurface = EGL14.eglCreatePbufferSurface(display, cfg, surfAttribs, 0)
                try {
                    if (ctx == EGL14.EGL_NO_CONTEXT || surf == EGL14.EGL_NO_SURFACE) return@runCatching "" to ""
                    if (!EGL14.eglMakeCurrent(display, surf, surf, ctx)) return@runCatching "" to ""
                    val renderer = GLES20.glGetString(GLES20.GL_RENDERER).orEmpty()
                    val vendor = GLES20.glGetString(GLES20.GL_VENDOR).orEmpty()
                    renderer to vendor
                } finally {
                    EGL14.eglMakeCurrent(display, EGL14.EGL_NO_SURFACE, EGL14.EGL_NO_SURFACE, EGL14.EGL_NO_CONTEXT)
                    if (surf != EGL14.EGL_NO_SURFACE) EGL14.eglDestroySurface(display, surf)
                    if (ctx != EGL14.EGL_NO_CONTEXT) EGL14.eglDestroyContext(display, ctx)
                }
            } finally {
                EGL14.eglTerminate(display)
            }
        }.getOrDefault("" to "")
        if (queried.first.isNotEmpty() || queried.second.isNotEmpty()) {
            cachedGlInfo = queried
        }
        return queried
    }

    private fun sampleSensor(
        sensorManager: SensorManager,
        sensorType: Int,
        maxSamples: Int,
        timeoutMs: Long,
    ): List<FloatArray> {
        val sensor = sensorManager.getDefaultSensor(sensorType) ?: return emptyList()
        val samples = java.util.Collections.synchronizedList(mutableListOf<FloatArray>())
        val latch = CountDownLatch(maxSamples)
        val listener = object : SensorEventListener {
            override fun onSensorChanged(event: SensorEvent?) {
                val vals = event?.values ?: return
                if (samples.size < maxSamples) {
                    samples.add(vals.copyOf())
                    latch.countDown()
                }
            }
            override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) {}
        }
        return runCatching {
            sensorManager.registerListener(listener, sensor, SensorManager.SENSOR_DELAY_GAME)
            try {
                latch.await(timeoutMs.coerceIn(50L, 500L), TimeUnit.MILLISECONDS)
            } finally {
                sensorManager.unregisterListener(listener)
            }
            samples.toList()
        }.getOrDefault(emptyList())
    }
}
