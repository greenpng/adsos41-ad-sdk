import Foundation
import CryptoKit
#if canImport(Security)
import Security
#endif

/// Pure iOS 15+ CryptoKit implementation of the AdsOS 4.1 `adsos-enc-v1` App SDK payload
/// encryption protocol:
///  - Mandatory suite: `P256-HKDF-SHA256-AES256GCM` (SEC1 uncompressed 65-byte `0x04 || X || Y`)
///  - Optional suite: `X25519-HKDF-SHA256-AES256GCM` (raw 32-byte Curve25519 public key)
///  - RFC 5869 HKDF-SHA256 with direction-separated request/response keys & 12-byte GCM IVs
///  - AES-256-GCM with canonical pipe-delimited AAD binding
///  - Ed25519 key-manifest signature verification via `Curve25519.Signing`
public enum AdsosCryptoEnvelope {
    public static let protocolVersion = 1
    public static let mediaType = "application/vnd.adsos.enc.v1+json"
    public static let algP256 = "P256-HKDF-SHA256-AES256GCM"
    public static let algX25519 = "X25519-HKDF-SHA256-AES256GCM"
    public static let headerServerTimeMs = "X-AdsOS-Server-Time-Ms"

    private static let nonceBytes = 16
    private static let aesKeyBytes = 32
    private static let gcmIvBytes = 12
    private static let gcmTagBytes = 16
    private static let derivedMaterialBytes = 44

    public enum CryptoError: Error, Equatable {
        case invalidKeyMaterial
        case invalidBase64Url
        case invalidHex
        case unsupportedAlgorithm(String)
        case unsupportedVersion(Int)
        case envelopeMismatch(String)
        case truncatedCiphertext
    }

    public struct AppCryptoKey: Codable, Equatable {
        public let kid: String
        public let alg: String
        public let pub: String
        public let expires_at: String?

        public init(kid: String, alg: String, pub: String, expires_at: String? = nil) {
            self.kid = kid
            self.alg = alg
            self.pub = pub
            self.expires_at = expires_at
        }
    }

    public struct AppCryptoConfig: Codable, Equatable {
        public let version: Int
        public let active_kid: String
        public let keys: [AppCryptoKey]
        public let manifest_sig_alg: String?
        public let manifest_sig_kid: String?
        public let manifest_sig: String?
        public let spki_pins_sha256: [String]?
        public let mode: String

        public init(
            version: Int = 1,
            active_kid: String,
            keys: [AppCryptoKey],
            manifest_sig_alg: String? = nil,
            manifest_sig_kid: String? = nil,
            manifest_sig: String? = nil,
            spki_pins_sha256: [String]? = nil,
            mode: String = "off"
        ) {
            self.version = version
            self.active_kid = active_kid
            self.keys = keys
            self.manifest_sig_alg = manifest_sig_alg
            self.manifest_sig_kid = manifest_sig_kid
            self.manifest_sig = manifest_sig
            self.spki_pins_sha256 = spki_pins_sha256
            self.mode = mode
        }

        public func activeKey() -> AppCryptoKey? {
            if let exact = keys.first(where: { $0.kid == active_kid && ($0.alg == algP256 || $0.alg == algX25519) && !$0.pub.isEmpty }) {
                return exact
            }
            return keys.first(where: { ($0.alg == algP256 || $0.alg == algX25519) && !$0.pub.isEmpty })
        }

        public var isEnabled: Bool {
            mode.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() != "off" && activeKey() != nil
        }
    }

    public struct RequestEnvelopeMeta: Equatable {
        public let kid: String
        public let alg: String
        public let brandId: String
        public let appId: String
        public let zoneId: String
        public let sdkVer: String
        public let tsMs: Int64
        public let nonceB64u: String
        public let httpMethod: String
        public let httpPath: String

        public init(
            kid: String,
            alg: String = AdsosCryptoEnvelope.algP256,
            brandId: String,
            appId: String,
            zoneId: String,
            sdkVer: String,
            tsMs: Int64,
            nonceB64u: String,
            httpMethod: String,
            httpPath: String
        ) {
            self.kid = kid
            self.alg = alg
            self.brandId = brandId
            self.appId = appId
            self.zoneId = zoneId
            self.sdkVer = sdkVer
            self.tsMs = tsMs
            self.nonceB64u = nonceB64u
            self.httpMethod = httpMethod.uppercased()
            self.httpPath = httpPath
        }
    }

    public struct RequestWireEnvelope: Codable, Equatable {
        public let v: Int
        public let alg: String
        public let kid: String
        public let brand_id: String
        public let app_id: String
        public let zone_id: String
        public let sdk_ver: String
        public let ts_ms: Int64
        public let nonce: String
        public let epk: String
        public let ct: String
    }

    public struct ResponseWireEnvelope: Codable, Equatable {
        public let v: Int
        public let kid: String
        public let nonce: String
        public let ct: String
    }

    public struct DerivedMaterial: Equatable {
        public let sharedZ: Data
        public let salt: Data
        public let prk: Data
        public let reqKey: Data
        public let reqIv: Data
        public let respKey: Data
        public let respIv: Data
    }

    public final class CryptoSession {
        public let kid: String
        public let brandId: String
        public let appId: String
        public let nonceB64u: String
        internal var respKey: Data
        internal var respIv: Data

        internal init(kid: String, brandId: String, appId: String, nonceB64u: String, respKey: Data, respIv: Data) {
            self.kid = kid
            self.brandId = brandId
            self.appId = appId
            self.nonceB64u = nonceB64u
            self.respKey = respKey
            self.respIv = respIv
        }

        public func zeroize() {
            respKey.resetBytes(in: 0..<respKey.count)
            respIv.resetBytes(in: 0..<respIv.count)
        }
    }

    public struct SealedRequest {
        public let envelope: RequestWireEnvelope
        public let session: CryptoSession
        public let derived: DerivedMaterial
    }

    // MARK: - Canonical AAD & Key Manifest Formatting

    public static func buildRequestAad(_ meta: RequestEnvelopeMeta) -> Data {
        let canonical = [
            "adsos-enc-v1",
            "req",
            meta.kid,
            meta.alg,
            meta.brandId,
            meta.appId,
            meta.zoneId,
            String(meta.tsMs),
            meta.nonceB64u,
            meta.sdkVer,
            meta.httpMethod.uppercased(),
            meta.httpPath,
        ].joined(separator: "|")
        return Data(canonical.utf8)
    }

    public static func buildResponseAad(
        kid: String,
        brandId: String,
        appId: String,
        nonceB64u: String,
        httpStatus: Int
    ) -> Data {
        let canonical = [
            "adsos-enc-v1",
            "resp",
            kid,
            brandId,
            appId,
            nonceB64u,
            String(httpStatus),
        ].joined(separator: "|")
        return Data(canonical.utf8)
    }

    public static func buildCanonicalManifestString(_ config: AppCryptoConfig) -> String {
        let sortedKeys = config.keys.sorted { $0.kid < $1.kid }
        var lines: [String] = [
            "adsos-enc-manifest-v1",
            String(config.version),
            config.active_kid,
            config.mode,
        ]
        for k in sortedKeys {
            lines.append("\(k.kid)|\(k.alg)|\(k.pub)|\(k.expires_at ?? "")")
        }
        return lines.joined(separator: "\n")
    }

    public static func verifyKeyManifest(_ config: AppCryptoConfig, pinnedRootPubRaw: Data) -> Bool {
        guard pinnedRootPubRaw.count == 32 else { return false }
        guard (config.manifest_sig_alg ?? "").lowercased() == "ed25519" else { return false }
        guard let sigHex = config.manifest_sig, let sigBytes = try? hexToData(sigHex), sigBytes.count == 64 else {
            return false
        }
        guard let pubKey = try? Curve25519.Signing.PublicKey(rawRepresentation: pinnedRootPubRaw) else {
            return false
        }
        let message = Data(buildCanonicalManifestString(config).utf8)
        return pubKey.isValidSignature(sigBytes, for: message)
    }

    // MARK: - Key Derivation (HKDF-SHA256)

    public static func deriveMaterial(
        epkClientRaw: Data,
        spkServerRaw: Data,
        sharedZ: Data,
        nonceRaw: Data,
        kid: String,
        appId: String
    ) -> DerivedMaterial {
        var saltInput = Data()
        saltInput.reserveCapacity(epkClientRaw.count + spkServerRaw.count + nonceRaw.count)
        saltInput.append(epkClientRaw)
        saltInput.append(spkServerRaw)
        saltInput.append(nonceRaw)
        let salt = Data(SHA256.hash(data: saltInput))

        let prkSym = HKDF<SHA256>.extract(inputKeyMaterial: SymmetricKey(data: sharedZ), salt: salt)
        let prk = prkSym.withUnsafeBytes { Data($0) }

        let reqInfo = Data("adsos4:app-enc:v1:req|\(kid)|\(appId)".utf8)
        let respInfo = Data("adsos4:app-enc:v1:resp|\(kid)|\(appId)".utf8)

        let reqMat = HKDF<SHA256>.expand(pseudoRandomKey: prkSym, info: reqInfo, outputByteCount: derivedMaterialBytes)
            .withUnsafeBytes { Data($0) }
        let respMat = HKDF<SHA256>.expand(pseudoRandomKey: prkSym, info: respInfo, outputByteCount: derivedMaterialBytes)
            .withUnsafeBytes { Data($0) }

        return DerivedMaterial(
            sharedZ: sharedZ,
            salt: salt,
            prk: prk,
            reqKey: Data(reqMat.prefix(aesKeyBytes)),
            reqIv: Data(reqMat.dropFirst(aesKeyBytes).prefix(gcmIvBytes)),
            respKey: Data(respMat.prefix(aesKeyBytes)),
            respIv: Data(respMat.dropFirst(aesKeyBytes).prefix(gcmIvBytes))
        )
    }

    // MARK: - Request Seal & Response Open

    public static func sealRequest(
        plaintext: Data,
        serverPubB64u: String,
        kid: String,
        alg: String = algP256,
        brandId: String,
        appId: String,
        zoneId: String,
        sdkVer: String,
        httpMethod: String,
        httpPath: String,
        tsMs: Int64 = Int64(Date().timeIntervalSince1970 * 1000)
    ) throws -> SealedRequest {
        var nonceBytesArr = [UInt8](repeating: 0, count: nonceBytes)
        #if canImport(Security)
        let status = SecRandomCopyBytes(kSecRandomDefault, nonceBytesArr.count, &nonceBytesArr)
        if status != errSecSuccess {
            var rng = SystemRandomNumberGenerator()
            for i in 0..<nonceBytesArr.count {
                nonceBytesArr[i] = UInt8.random(in: 0...255, using: &rng)
            }
        }
        #else
        var rng = SystemRandomNumberGenerator()
        for i in 0..<nonceBytesArr.count {
            nonceBytesArr[i] = UInt8.random(in: 0...255, using: &rng)
        }
        #endif
        let nonceRaw = Data(nonceBytesArr)
        let serverPubRaw = try base64UrlDecode(serverPubB64u)
        let meta = RequestEnvelopeMeta(
            kid: kid,
            alg: alg,
            brandId: brandId,
            appId: appId,
            zoneId: zoneId,
            sdkVer: sdkVer,
            tsMs: tsMs,
            nonceB64u: base64UrlEncode(nonceRaw),
            httpMethod: httpMethod,
            httpPath: httpPath
        )

        switch alg {
        case algP256:
            let eph = P256.KeyAgreement.PrivateKey()
            return try sealP256(
                plaintext: plaintext,
                serverPubRaw: serverPubRaw,
                clientEphemeral: eph,
                nonceRaw: nonceRaw,
                meta: meta
            )
        case algX25519:
            let eph = Curve25519.KeyAgreement.PrivateKey()
            return try sealX25519(
                plaintext: plaintext,
                serverPubRaw: serverPubRaw,
                clientEphemeral: eph,
                nonceRaw: nonceRaw,
                meta: meta
            )
        default:
            throw CryptoError.unsupportedAlgorithm(alg)
        }
    }

    /// Deterministic P-256 seal entry point for RFC / golden-vector interop tests.
    public static func sealRequestDeterministicP256(
        plaintext: Data,
        serverPubRaw: Data,
        clientEphemeralPrivateD: Data,
        nonceRaw: Data,
        meta: RequestEnvelopeMeta
    ) throws -> SealedRequest {
        let eph = try P256.KeyAgreement.PrivateKey(rawRepresentation: clientEphemeralPrivateD)
        return try sealP256(
            plaintext: plaintext,
            serverPubRaw: serverPubRaw,
            clientEphemeral: eph,
            nonceRaw: nonceRaw,
            meta: meta
        )
    }

    /// Deterministic X25519 seal entry point for optional suite interop tests.
    public static func sealRequestDeterministicX25519(
        plaintext: Data,
        serverPubRaw: Data,
        clientEphemeralSeed: Data,
        nonceRaw: Data,
        meta: RequestEnvelopeMeta
    ) throws -> SealedRequest {
        let eph = try Curve25519.KeyAgreement.PrivateKey(rawRepresentation: clientEphemeralSeed)
        return try sealX25519(
            plaintext: plaintext,
            serverPubRaw: serverPubRaw,
            clientEphemeral: eph,
            nonceRaw: nonceRaw,
            meta: meta
        )
    }

    private static func sealP256(
        plaintext: Data,
        serverPubRaw: Data,
        clientEphemeral: P256.KeyAgreement.PrivateKey,
        nonceRaw: Data,
        meta: RequestEnvelopeMeta
    ) throws -> SealedRequest {
        guard serverPubRaw.count == 65, serverPubRaw.first == 0x04 else {
            throw CryptoError.invalidKeyMaterial
        }
        let serverPub = try P256.KeyAgreement.PublicKey(x963Representation: serverPubRaw)
        let epkRaw = clientEphemeral.publicKey.x963Representation
        let shared = try clientEphemeral.sharedSecretFromKeyAgreement(with: serverPub)
        let sharedZ = shared.withUnsafeBytes { Data($0) }
        return try finishSeal(
            plaintext: plaintext,
            epkRaw: epkRaw,
            spkRaw: serverPubRaw,
            sharedZ: sharedZ,
            nonceRaw: nonceRaw,
            meta: meta
        )
    }

    private static func sealX25519(
        plaintext: Data,
        serverPubRaw: Data,
        clientEphemeral: Curve25519.KeyAgreement.PrivateKey,
        nonceRaw: Data,
        meta: RequestEnvelopeMeta
    ) throws -> SealedRequest {
        guard serverPubRaw.count == 32 else { throw CryptoError.invalidKeyMaterial }
        let serverPub = try Curve25519.KeyAgreement.PublicKey(rawRepresentation: serverPubRaw)
        let epkRaw = clientEphemeral.publicKey.rawRepresentation
        let shared = try clientEphemeral.sharedSecretFromKeyAgreement(with: serverPub)
        let sharedZ = shared.withUnsafeBytes { Data($0) }
        return try finishSeal(
            plaintext: plaintext,
            epkRaw: epkRaw,
            spkRaw: serverPubRaw,
            sharedZ: sharedZ,
            nonceRaw: nonceRaw,
            meta: meta
        )
    }

    private static func finishSeal(
        plaintext: Data,
        epkRaw: Data,
        spkRaw: Data,
        sharedZ: Data,
        nonceRaw: Data,
        meta: RequestEnvelopeMeta
    ) throws -> SealedRequest {
        let derived = deriveMaterial(
            epkClientRaw: epkRaw,
            spkServerRaw: spkRaw,
            sharedZ: sharedZ,
            nonceRaw: nonceRaw,
            kid: meta.kid,
            appId: meta.appId
        )
        let aad = buildRequestAad(meta)
        let sealedBox = try AES.GCM.seal(
            plaintext,
            using: SymmetricKey(data: derived.reqKey),
            nonce: try AES.GCM.Nonce(data: derived.reqIv),
            authenticating: aad
        )
        var ctWithTag = Data()
        ctWithTag.append(sealedBox.ciphertext)
        ctWithTag.append(sealedBox.tag)

        let env = RequestWireEnvelope(
            v: protocolVersion,
            alg: meta.alg,
            kid: meta.kid,
            brand_id: meta.brandId,
            app_id: meta.appId,
            zone_id: meta.zoneId,
            sdk_ver: meta.sdkVer,
            ts_ms: meta.tsMs,
            nonce: meta.nonceB64u,
            epk: base64UrlEncode(epkRaw),
            ct: base64UrlEncode(ctWithTag)
        )
        let session = CryptoSession(
            kid: meta.kid,
            brandId: meta.brandId,
            appId: meta.appId,
            nonceB64u: meta.nonceB64u,
            respKey: derived.respKey,
            respIv: derived.respIv
        )
        return SealedRequest(envelope: env, session: session, derived: derived)
    }

    public static func openResponse(
        _ envelope: ResponseWireEnvelope,
        session: CryptoSession,
        httpStatus: Int
    ) throws -> Data {
        guard envelope.v == protocolVersion else { throw CryptoError.unsupportedVersion(envelope.v) }
        guard envelope.kid == session.kid else { throw CryptoError.envelopeMismatch("kid") }
        guard envelope.nonce == session.nonceB64u else { throw CryptoError.envelopeMismatch("nonce") }
        let ctWithTag = try base64UrlDecode(envelope.ct)
        guard ctWithTag.count >= gcmTagBytes else { throw CryptoError.truncatedCiphertext }
        let ctOnly = ctWithTag.prefix(ctWithTag.count - gcmTagBytes)
        let tag = ctWithTag.suffix(gcmTagBytes)
        let aad = buildResponseAad(
            kid: session.kid,
            brandId: session.brandId,
            appId: session.appId,
            nonceB64u: session.nonceB64u,
            httpStatus: httpStatus
        )
        let box = try AES.GCM.SealedBox(
            nonce: try AES.GCM.Nonce(data: session.respIv),
            ciphertext: ctOnly,
            tag: tag
        )
        return try AES.GCM.open(box, using: SymmetricKey(data: session.respKey), authenticating: aad)
    }

    // MARK: - Server-side test helpers for XCTest interop round-trip

    internal static func openRequestForTest(
        _ envelope: RequestWireEnvelope,
        serverPrivateD: Data,
        httpMethod: String,
        httpPath: String
    ) throws -> (Data, DerivedMaterial) {
        guard envelope.v == protocolVersion else { throw CryptoError.unsupportedVersion(envelope.v) }
        let epkRaw = try base64UrlDecode(envelope.epk)
        let nonceRaw = try base64UrlDecode(envelope.nonce)
        let ctWithTag = try base64UrlDecode(envelope.ct)
        guard ctWithTag.count >= gcmTagBytes else { throw CryptoError.truncatedCiphertext }

        let spkRaw: Data
        let sharedZ: Data
        if envelope.alg == algP256 {
            let serverPriv = try P256.KeyAgreement.PrivateKey(rawRepresentation: serverPrivateD)
            spkRaw = serverPriv.publicKey.x963Representation
            let clientPub = try P256.KeyAgreement.PublicKey(x963Representation: epkRaw)
            sharedZ = try serverPriv.sharedSecretFromKeyAgreement(with: clientPub).withUnsafeBytes { Data($0) }
        } else if envelope.alg == algX25519 {
            let serverPriv = try Curve25519.KeyAgreement.PrivateKey(rawRepresentation: serverPrivateD)
            spkRaw = serverPriv.publicKey.rawRepresentation
            let clientPub = try Curve25519.KeyAgreement.PublicKey(rawRepresentation: epkRaw)
            sharedZ = try serverPriv.sharedSecretFromKeyAgreement(with: clientPub).withUnsafeBytes { Data($0) }
        } else {
            throw CryptoError.unsupportedAlgorithm(envelope.alg)
        }

        let derived = deriveMaterial(
            epkClientRaw: epkRaw,
            spkServerRaw: spkRaw,
            sharedZ: sharedZ,
            nonceRaw: nonceRaw,
            kid: envelope.kid,
            appId: envelope.app_id
        )
        let meta = RequestEnvelopeMeta(
            kid: envelope.kid,
            alg: envelope.alg,
            brandId: envelope.brand_id,
            appId: envelope.app_id,
            zoneId: envelope.zone_id,
            sdkVer: envelope.sdk_ver,
            tsMs: envelope.ts_ms,
            nonceB64u: envelope.nonce,
            httpMethod: httpMethod,
            httpPath: httpPath
        )
        let aad = buildRequestAad(meta)
        let ctOnly = ctWithTag.prefix(ctWithTag.count - gcmTagBytes)
        let tag = ctWithTag.suffix(gcmTagBytes)
        let box = try AES.GCM.SealedBox(
            nonce: try AES.GCM.Nonce(data: derived.reqIv),
            ciphertext: ctOnly,
            tag: tag
        )
        let pt = try AES.GCM.open(box, using: SymmetricKey(data: derived.reqKey), authenticating: aad)
        return (pt, derived)
    }

    internal static func sealResponseForTest(
        plaintext: Data,
        derived: DerivedMaterial,
        kid: String,
        brandId: String,
        appId: String,
        nonceB64u: String,
        httpStatus: Int
    ) throws -> ResponseWireEnvelope {
        let aad = buildResponseAad(
            kid: kid,
            brandId: brandId,
            appId: appId,
            nonceB64u: nonceB64u,
            httpStatus: httpStatus
        )
        let box = try AES.GCM.seal(
            plaintext,
            using: SymmetricKey(data: derived.respKey),
            nonce: try AES.GCM.Nonce(data: derived.respIv),
            authenticating: aad
        )
        var ctWithTag = Data()
        ctWithTag.append(box.ciphertext)
        ctWithTag.append(box.tag)
        return ResponseWireEnvelope(
            v: protocolVersion,
            kid: kid,
            nonce: nonceB64u,
            ct: base64UrlEncode(ctWithTag)
        )
    }

    // MARK: - RFC 4648 Section 5 base64url (no padding) & hex utilities

    public static func base64UrlEncode(_ data: Data) -> String {
        data.base64EncodedString()
            .replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
    }

    public static func base64UrlDecode(_ encoded: String) throws -> Data {
        var std = encoded
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .replacingOccurrences(of: "-", with: "+")
            .replacingOccurrences(of: "_", with: "/")
        let rem = std.count % 4
        if rem == 2 { std += "==" }
        else if rem == 3 { std += "=" }
        else if rem == 1 { throw CryptoError.invalidBase64Url }
        guard let data = Data(base64Encoded: std) else {
            throw CryptoError.invalidBase64Url
        }
        return data
    }

    public static func hexToData(_ hex: String) throws -> Data {
        let clean = hex.trimmingCharacters(in: .whitespacesAndNewlines)
        guard clean.count % 2 == 0 else { throw CryptoError.invalidHex }
        var out = Data()
        out.reserveCapacity(clean.count / 2)
        var idx = clean.startIndex
        while idx < clean.endIndex {
            let nextIdx = clean.index(idx, offsetBy: 2)
            guard let byte = UInt8(clean[idx..<nextIdx], radix: 16) else {
                throw CryptoError.invalidHex
            }
            out.append(byte)
            idx = nextIdx
        }
        return out
    }

    public static func dataToHex(_ data: Data) -> String {
        data.map { String(format: "%02x", $0) }.joined()
    }
}
