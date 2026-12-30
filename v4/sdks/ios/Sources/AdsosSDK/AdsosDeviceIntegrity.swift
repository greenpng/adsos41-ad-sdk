import Foundation
#if canImport(Darwin)
import Darwin
#endif
#if canImport(MachO)
import MachO
#endif
#if canImport(CoreMotion)
import CoreMotion
#endif
#if canImport(DeviceCheck)
import DeviceCheck
#endif

/// Privacy-safe iOS device integrity collector producing structured `mobile_signals`
/// (booleans, enums, and bounded tag buckets — zero PII, zero hardware identifiers).
public enum AdsosDeviceIntegrity {
    public static let maxEmulatorSignals = 8
    public static let emulatorScoreThresholdBps = 3000

    public enum MotionEntropyBucket: String, Codable, Equatable {
        case staticZero = "static_zero"
        case low = "low"
        case normal = "normal"
        case unavailable = "unavailable"
    }

    public struct MobileSignals: Codable, Equatable {
        public var is_emulator: Bool
        public var is_rooted: Bool
        public var hook_detected: Bool
        public var sensor_count: Int
        public var missing_sensors: Bool
        public var is_simulator: Bool
        public var is_virtualized: Bool
        public var emulator_score_bps: Int
        public var emulator_signals: [String]?
        public var sensor_static_noise: Bool
        public var app_crypto_verified: Bool?
        public var app_crypto_mode: String?
        public var app_crypto_key_id: String?
        public var attestation_tier: String?
        public var app_access_risk: String?
        public var app_bundle_id: String?
        public var platform: String

        public init(
            is_emulator: Bool = false,
            is_rooted: Bool = false,
            hook_detected: Bool = false,
            sensor_count: Int = 0,
            missing_sensors: Bool = false,
            is_simulator: Bool = false,
            is_virtualized: Bool = false,
            emulator_score_bps: Int = 0,
            emulator_signals: [String]? = nil,
            sensor_static_noise: Bool = false,
            app_crypto_verified: Bool? = nil,
            app_crypto_mode: String? = nil,
            app_crypto_key_id: String? = nil,
            attestation_tier: String? = nil,
            app_access_risk: String? = nil,
            app_bundle_id: String? = nil,
            platform: String = "ios"
        ) {
            self.is_emulator = is_emulator
            self.is_rooted = is_rooted
            self.hook_detected = hook_detected
            self.sensor_count = max(0, sensor_count)
            self.missing_sensors = missing_sensors
            self.is_simulator = is_simulator
            self.is_virtualized = is_virtualized
            self.emulator_score_bps = min(10000, max(0, emulator_score_bps))
            self.emulator_signals = emulator_signals.map { Array($0.prefix(maxEmulatorSignals)) }
            self.sensor_static_noise = sensor_static_noise
            self.app_crypto_verified = app_crypto_verified
            self.app_crypto_mode = app_crypto_mode
            self.app_crypto_key_id = app_crypto_key_id
            self.attestation_tier = attestation_tier
            self.app_access_risk = app_access_risk
            self.app_bundle_id = app_bundle_id
            self.platform = platform
        }

        public func toDictionary() -> [String: Any] {
            var out: [String: Any] = [
                "is_emulator": is_emulator,
                "is_rooted": is_rooted,
                "hook_detected": hook_detected,
                "sensor_count": sensor_count,
                "missing_sensors": missing_sensors,
                "is_simulator": is_simulator,
                "is_virtualized": is_virtualized,
                "emulator_score_bps": emulator_score_bps,
                "sensor_static_noise": sensor_static_noise,
                "platform": platform,
            ]
            if let sigs = emulator_signals, !sigs.isEmpty {
                out["emulator_signals"] = Array(sigs.prefix(maxEmulatorSignals))
            }
            if let v = app_crypto_verified { out["app_crypto_verified"] = v }
            if let v = app_crypto_mode, !v.isEmpty { out["app_crypto_mode"] = v }
            if let v = app_crypto_key_id, !v.isEmpty { out["app_crypto_key_id"] = v }
            if let v = attestation_tier, !v.isEmpty { out["attestation_tier"] = v }
            if let v = app_access_risk, !v.isEmpty { out["app_access_risk"] = v }
            if let v = app_bundle_id, !v.isEmpty { out["app_bundle_id"] = v }
            return out
        }
    }

    public struct AccelerationSample: Equatable {
        public let x: Double
        public let y: Double
        public let z: Double

        public init(x: Double, y: Double, z: Double) {
            self.x = x
            self.y = y
            self.z = z
        }
    }

    /// Injectable low-level environment snapshot enabling deterministic XCTest verification
    /// alongside live iOS runtime probing.
    public struct DeviceEnvironmentSnapshot {
        public var compiledForSimulator: Bool
        public var environmentVariables: [String: String]
        public var utsnameMachine: String
        public var hwModel: String
        public var kernOsType: String
        public var appAttestSupported: Bool
        public var existingPaths: Set<String>
        public var sandboxWritableOutsideContainer: Bool
        public var forkProbeSucceeded: Bool
        public var loadedDyldImages: [String]
        public var accelerometerAvailable: Bool
        public var gyroAvailable: Bool
        public var motionSamples: [AccelerationSample]
        public var appBundleId: String?

        public init(
            compiledForSimulator: Bool = false,
            environmentVariables: [String: String] = [:],
            utsnameMachine: String = "iPhone16,1",
            hwModel: String = "D83AP",
            kernOsType: String = "Darwin",
            appAttestSupported: Bool = true,
            existingPaths: Set<String> = [],
            sandboxWritableOutsideContainer: Bool = false,
            forkProbeSucceeded: Bool = false,
            loadedDyldImages: [String] = [],
            accelerometerAvailable: Bool = true,
            gyroAvailable: Bool = true,
            motionSamples: [AccelerationSample] = [],
            appBundleId: String? = nil
        ) {
            self.compiledForSimulator = compiledForSimulator
            self.environmentVariables = environmentVariables
            self.utsnameMachine = utsnameMachine
            self.hwModel = hwModel
            self.kernOsType = kernOsType
            self.appAttestSupported = appAttestSupported
            self.existingPaths = existingPaths
            self.sandboxWritableOutsideContainer = sandboxWritableOutsideContainer
            self.forkProbeSucceeded = forkProbeSucceeded
            self.loadedDyldImages = loadedDyldImages
            self.accelerometerAvailable = accelerometerAvailable
            self.gyroAvailable = gyroAvailable
            self.motionSamples = motionSamples
            self.appBundleId = appBundleId
        }
    }

    public static let jailbreakPaths: [String] = [
        "/Applications/Cydia.app",
        "/Applications/Sileo.app",
        "/Applications/Zebra.app",
        "/Library/MobileSubstrate/MobileSubstrate.dylib",
        "/usr/sbin/sshd",
        "/etc/apt",
        "/private/var/lib/apt/",
        "/var/jb",
        "/bin/bash",
        "/usr/bin/ssh",
    ]

    private static let hookDyldMarkers: [String] = [
        "fridagadget",
        "frida-agent",
        "libfrida",
        "mobilesubstrate",
        "substitute",
        "ellekit",
        "libhooker",
        "sslkillswitch",
        "shadow",
        "cynject",
    ]

    private static let virtualizationMarkers: [String] = [
        "corellium",
        "qemu",
        "virtual",
        "viphone",
        "hypervisor",
    ]

    public static func classifyMotionEntropy(_ samples: [AccelerationSample]) -> MotionEntropyBucket {
        guard samples.count >= 3 else { return .unavailable }
        let n = Double(samples.count)
        let meanX = samples.reduce(0.0) { $0 + $1.x } / n
        let meanY = samples.reduce(0.0) { $0 + $1.y } / n
        let meanZ = samples.reduce(0.0) { $0 + $1.z } / n
        let varSum = samples.reduce(0.0) { acc, s in
            let dx = s.x - meanX
            let dy = s.y - meanY
            let dz = s.z - meanZ
            return acc + dx * dx + dy * dy + dz * dz
        } / n
        if varSum == 0.0 { return .staticZero }
        if varSum < 1e-8 { return .low }
        return .normal
    }

    public static func evaluate(_ snapshot: DeviceEnvironmentSnapshot) -> MobileSignals {
        var scoreBps = 0
        var tags: [String] = []

        func addTag(_ tag: String) {
            if !tags.contains(tag) && tags.count < maxEmulatorSignals {
                tags.append(tag)
            }
        }

        // 1. iOS Simulator indicators
        let envSim = snapshot.environmentVariables["SIMULATOR_DEVICE_NAME"] != nil ||
            snapshot.environmentVariables["SIMULATOR_UDID"] != nil
        let machineLow = snapshot.utsnameMachine.lowercased()
        let x86Machine = machineLow == "x86_64" || machineLow == "i386"
        let isSimulator = snapshot.compiledForSimulator || envSim || x86Machine
        if isSimulator {
            scoreBps += 6500
            addTag("ios_simulator_env")
        }

        // 2. Corellium / virtualized iOS hints
        let virtBlob = "\(snapshot.hwModel) \(snapshot.kernOsType) \(snapshot.utsnameMachine)".lowercased()
        let virtMarkerHit = virtualizationMarkers.contains(where: { virtBlob.contains($0) })
        let missingSecureEnclaveOnArm = !isSimulator && !snapshot.appAttestSupported &&
            (machineLow.hasPrefix("iphone") || machineLow.hasPrefix("ipad"))
        let isVirtualized = virtMarkerHit || missingSecureEnclaveOnArm
        if isVirtualized {
            scoreBps += 4500
            addTag("ios_virtualized_or_corellium")
        }

        // 3. Motion sensor availability & static-zero entropy bucket
        let sensorCount = (snapshot.accelerometerAvailable ? 1 : 0) + (snapshot.gyroAvailable ? 1 : 0)
        let missingSensors = sensorCount == 0
        if missingSensors {
            scoreBps += 2000
            addTag("sensors_missing")
        }
        let entropyBucket = classifyMotionEntropy(snapshot.motionSamples)
        let sensorStaticNoise = entropyBucket == .staticZero
        if sensorStaticNoise {
            scoreBps += 2500
            addTag("motion_entropy_static_zero")
        }

        // 4. Jailbreak paths & sandbox/fork checks
        let jbPathHit = jailbreakPaths.contains(where: { snapshot.existingPaths.contains($0) })
        let isRooted = jbPathHit || snapshot.sandboxWritableOutsideContainer || snapshot.forkProbeSucceeded

        // 5. Dynamic instrumentation / Frida / Substrate dyld checks
        let dyldEnv = (snapshot.environmentVariables["DYLD_INSERT_LIBRARIES"] ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let dyldImageHit = snapshot.loadedDyldImages.contains { img in
            let low = img.lowercased()
            return hookDyldMarkers.contains(where: { low.contains($0) })
        }
        let hookDetected = !dyldEnv.isEmpty || dyldImageHit

        let cappedScore = min(10000, scoreBps)
        let isEmulator = isSimulator || isVirtualized || cappedScore >= emulatorScoreThresholdBps

        return MobileSignals(
            is_emulator: isEmulator,
            is_rooted: isRooted,
            hook_detected: hookDetected,
            sensor_count: sensorCount,
            missing_sensors: missingSensors,
            is_simulator: isSimulator,
            is_virtualized: isVirtualized,
            emulator_score_bps: cappedScore,
            emulator_signals: tags.isEmpty ? nil : tags,
            sensor_static_noise: sensorStaticNoise,
            app_bundle_id: snapshot.appBundleId,
            platform: "ios"
        )
    }

    public static func collect(motionSamples: [AccelerationSample] = []) -> MobileSignals {
        #if targetEnvironment(simulator)
        let compiledSim = true
        #else
        let compiledSim = false
        #endif

        let env = ProcessInfo.processInfo.environment
        let machine = readUtsnameMachine()
        let hwModel = readSysctlString("hw.model")
        let osType = readSysctlString("kern.ostype")

        var existing = Set<String>()
        let fm = FileManager.default
        for p in jailbreakPaths {
            if fm.fileExists(atPath: p) {
                existing.insert(p)
            }
        }

        let sandboxEscaped: Bool
        if compiledSim {
            sandboxEscaped = false
        } else {
            let probePath = "/private/adsos_jb_probe_\(UUID().uuidString)"
            if (try? "1".write(toFile: probePath, atomically: true, encoding: .utf8)) != nil {
                try? fm.removeItem(atPath: probePath)
                sandboxEscaped = true
            } else {
                sandboxEscaped = false
            }
        }

        let dyldImages = enumerateDyldImages()

        var appAttestSupported = true
        #if canImport(DeviceCheck) && (os(iOS) || os(macOS))
        if #available(iOS 15.0, macOS 12.0, *) {
            appAttestSupported = DCAppAttestService.shared.isSupported
        }
        #endif

        var accelAvail = true
        var gyroAvail = true
        #if canImport(CoreMotion) && os(iOS)
        let motion = CMMotionManager()
        accelAvail = motion.isAccelerometerAvailable
        gyroAvail = motion.isGyroAvailable
        #endif

        let snapshot = DeviceEnvironmentSnapshot(
            compiledForSimulator: compiledSim,
            environmentVariables: env,
            utsnameMachine: machine,
            hwModel: hwModel,
            kernOsType: osType,
            appAttestSupported: appAttestSupported,
            existingPaths: existing,
            sandboxWritableOutsideContainer: sandboxEscaped,
            forkProbeSucceeded: false,
            loadedDyldImages: dyldImages,
            accelerometerAvailable: accelAvail,
            gyroAvailable: gyroAvail,
            motionSamples: motionSamples,
            appBundleId: Bundle.main.bundleIdentifier
        )
        return evaluate(snapshot)
    }

    private static func readUtsnameMachine() -> String {
        #if canImport(Darwin)
        var sysInfo = utsname()
        uname(&sysInfo)
        return withUnsafePointer(to: &sysInfo.machine) {
            $0.withMemoryRebound(to: CChar.self, capacity: Int(_SYS_NAMELEN)) {
                String(cString: $0)
            }
        }
        #else
        return ""
        #endif
    }

    private static func readSysctlString(_ name: String) -> String {
        #if canImport(Darwin)
        var size: Int = 0
        guard sysctlbyname(name, nil, &size, nil, 0) == 0, size > 0 else { return "" }
        var buf = [CChar](repeating: 0, count: size)
        guard sysctlbyname(name, &buf, &size, nil, 0) == 0 else { return "" }
        return String(cString: buf)
        #else
        return ""
        #endif
    }

    private static func enumerateDyldImages() -> [String] {
        #if canImport(MachO)
        let count = _dyld_image_count()
        var images: [String] = []
        images.reserveCapacity(Int(count))
        for i in 0..<count {
            if let cName = _dyld_get_image_name(i) {
                images.append(String(cString: cName))
            }
        }
        return images
        #else
        return []
        #endif
    }
}
