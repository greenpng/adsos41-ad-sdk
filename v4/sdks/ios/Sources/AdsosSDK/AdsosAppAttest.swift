import Foundation
import CryptoKit
#if canImport(DeviceCheck)
import DeviceCheck
#endif

/// Injectable protocol wrapping Apple's `DCAppAttestService` so both production iOS 15+
/// apps and cross-platform Swift/XCTest suites execute the exact same two-phase
/// (`register` + `assert`) App Attest flow.
public protocol AdsosAppAttestServiceProtocol {
    var isSupported: Bool { get }
    func generateKey() async throws -> String
    func attestKey(_ keyId: String, clientDataHash: Data) async throws -> Data
    func generateAssertion(_ keyId: String, clientDataHash: Data) async throws -> Data
}

public enum AdsosAppAttestError: Error, Equatable {
    case unsupported
    case missingKeyId
    case emptyChallenge
}

#if canImport(DeviceCheck) && (os(iOS) || os(macOS))
@available(iOS 15.0, macOS 12.0, *)
public final class AdsosDCAppAttestService: AdsosAppAttestServiceProtocol {
    public init() {}

    public var isSupported: Bool {
        DCAppAttestService.shared.isSupported
    }

    public func generateKey() async throws -> String {
        try await withCheckedThrowingContinuation { cont in
            DCAppAttestService.shared.generateKey { keyId, error in
                if let error = error {
                    cont.resume(throwing: error)
                } else if let keyId = keyId, !keyId.isEmpty {
                    cont.resume(returning: keyId)
                } else {
                    cont.resume(throwing: AdsosAppAttestError.missingKeyId)
                }
            }
        }
    }

    public func attestKey(_ keyId: String, clientDataHash: Data) async throws -> Data {
        try await withCheckedThrowingContinuation { cont in
            DCAppAttestService.shared.attestKey(keyId, clientDataHash: clientDataHash) { attestationObj, error in
                if let error = error {
                    cont.resume(throwing: error)
                } else if let attestationObj = attestationObj {
                    cont.resume(returning: attestationObj)
                } else {
                    cont.resume(throwing: AdsosAppAttestError.unsupported)
                }
            }
        }
    }

    public func generateAssertion(_ keyId: String, clientDataHash: Data) async throws -> Data {
        try await withCheckedThrowingContinuation { cont in
            DCAppAttestService.shared.generateAssertion(keyId, clientDataHash: clientDataHash) { assertionObj, error in
                if let error = error {
                    cont.resume(throwing: error)
                } else if let assertionObj = assertionObj {
                    cont.resume(returning: assertionObj)
                } else {
                    cont.resume(throwing: AdsosAppAttestError.unsupported)
                }
            }
        }
    }
}
#endif

/// Two-phase Apple App Attest manager (`register` via `attestKey` + `assert` via `generateAssertion`).
public final class AdsosAppAttestManager {
    public struct RegistrationPayload: Equatable, Codable {
        public let phase: String
        public let keyId: String
        public let attestationObjectBase64: String
        public let clientDataHashBase64: String

        public init(keyId: String, attestationObjectBase64: String, clientDataHashBase64: String) {
            self.phase = "register"
            self.keyId = keyId
            self.attestationObjectBase64 = attestationObjectBase64
            self.clientDataHashBase64 = clientDataHashBase64
        }
    }

    public struct AssertionPayload: Equatable, Codable {
        public let phase: String
        public let keyId: String
        public let assertionBase64: String
        public let clientDataHashBase64: String

        public init(keyId: String, assertionBase64: String, clientDataHashBase64: String) {
            self.phase = "assert"
            self.keyId = keyId
            self.assertionBase64 = assertionBase64
            self.clientDataHashBase64 = clientDataHashBase64
        }
    }

    private let service: AdsosAppAttestServiceProtocol

    public init(service: AdsosAppAttestServiceProtocol) {
        self.service = service
    }

    #if canImport(DeviceCheck) && (os(iOS) || os(macOS))
    @available(iOS 15.0, macOS 12.0, *)
    public convenience init() {
        self.init(service: AdsosDCAppAttestService())
    }
    #endif

    public var isSupported: Bool {
        service.isSupported
    }

    public static func sha256(_ data: Data) -> Data {
        Data(SHA256.hash(data: data))
    }

    /// Phase 1 (`register`): generates (or reuses) a Secure Enclave App Attest key and attests it
    /// against `SHA256(challenge)`.
    public func register(existingKeyId: String? = nil, challenge: Data) async throws -> RegistrationPayload {
        guard service.isSupported else { throw AdsosAppAttestError.unsupported }
        guard !challenge.isEmpty else { throw AdsosAppAttestError.emptyChallenge }
        let keyId: String
        if let existing = existingKeyId, !existing.isEmpty {
            keyId = existing
        } else {
            keyId = try await service.generateKey()
        }
        let clientDataHash = Self.sha256(challenge)
        let attestationObject = try await service.attestKey(keyId, clientDataHash: clientDataHash)
        return RegistrationPayload(
            keyId: keyId,
            attestationObjectBase64: attestationObject.base64EncodedString(),
            clientDataHashBase64: clientDataHash.base64EncodedString()
        )
    }

    /// Phase 2 (`assert`): produces an ECDSA-P256 hardware assertion bound to `SHA256(clientData)`.
    public func assert(keyId: String, clientData: Data) async throws -> AssertionPayload {
        guard service.isSupported else { throw AdsosAppAttestError.unsupported }
        guard !keyId.isEmpty else { throw AdsosAppAttestError.missingKeyId }
        guard !clientData.isEmpty else { throw AdsosAppAttestError.emptyChallenge }
        let clientDataHash = Self.sha256(clientData)
        let assertion = try await service.generateAssertion(keyId, clientDataHash: clientDataHash)
        return AssertionPayload(
            keyId: keyId,
            assertionBase64: assertion.base64EncodedString(),
            clientDataHashBase64: clientDataHash.base64EncodedString()
        )
    }
}
