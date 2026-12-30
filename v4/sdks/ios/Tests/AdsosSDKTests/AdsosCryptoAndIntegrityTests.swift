import Foundation
import XCTest
@testable import AdsosSDK

private final class MockAppAttestService: AdsosAppAttestServiceProtocol {
    var isSupported: Bool = true
    var generatedKeyId: String = "key_ios_vec_01"
    var lastAttestHash: Data?
    var lastAssertHash: Data?

    func generateKey() async throws -> String {
        generatedKeyId
    }

    func attestKey(_ keyId: String, clientDataHash: Data) async throws -> Data {
        lastAttestHash = clientDataHash
        return Data("cbor_attest_\(keyId)".utf8)
    }

    func generateAssertion(_ keyId: String, clientDataHash: Data) async throws -> Data {
        lastAssertHash = clientDataHash
        return Data("cbor_assert_\(keyId)".utf8)
    }
}

private final class CryptoMockURLProtocol: URLProtocol {
    private static let lock = NSLock()
    private static var _handler: ((URLRequest, Data) -> (Int, [String: String], Data))?

    static func configure(_ handler: @escaping (URLRequest, Data) -> (Int, [String: String], Data)) {
        lock.lock()
        _handler = handler
        lock.unlock()
    }

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        let body = Self.readBody(from: request)
        Self.lock.lock()
        let h = Self._handler
        Self.lock.unlock()

        let (status, headers, respData) = h?(request, body) ?? (404, [:], Data())
        let response = HTTPURLResponse(
            url: request.url ?? URL(string: "https://ads.example.com")!,
            statusCode: status,
            httpVersion: "HTTP/1.1",
            headerFields: headers
        )!
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        if !respData.isEmpty {
            client?.urlProtocol(self, didLoad: respData)
        }
        client?.urlProtocolDidFinishLoading(self)
    }

    override func stopLoading() {}

    private static func readBody(from request: URLRequest) -> Data {
        if let body = request.httpBody {
            return body
        }
        guard let stream = request.httpBodyStream else {
            return Data()
        }
        stream.open()
        defer { stream.close() }
        var data = Data()
        let buffer = UnsafeMutablePointer<UInt8>.allocate(capacity: 4096)
        defer { buffer.deallocate() }
        while stream.hasBytesAvailable {
            let count = stream.read(buffer, maxLength: 4096)
            if count <= 0 { break }
            data.append(buffer, count: count)
        }
        return data
    }
}

final class AdsosCryptoAndIntegrityTests: XCTestCase {
    // Deterministic synthetic interop golden vectors from task/contracts/wave15-multitraffic-app-crypto-v1.json
    private let vecServerDHex = "bc897f89807531bf015b2a121b65724f31d833b7918083987912486313ff05d4"
    private let vecServerPubHex = "0423930d5551ee1d9ebe27f4656ef7c5d6e37c6e36ac4622023b35878b18996aec742aab32f27b3dadc696c598d412d25270b626cf961d5719dca836b869891c24"
    private let vecServerPubB64u = "BCOTDVVR7h2evif0ZW73xdbjfG42rEYiAjs1h4sYmWrsdCqrMvJ7Pa3GlsWY1BLSUnC2Js-WHVcZ3Kg2uGmJHCQ"

    private let vecClientDHex = "894bd35d4aefced576480ef151420dd8f120a89186966166cdf790ab934a8855"
    private let vecClientPubB64u = "BOldH-Esbs6Fu3HdQsS4aYVkmVt0OeX3tRNCyVe7vBTpNK7J0Ica1xQN-JimS-VgjEsAX6-bVHdbNOmnV1VoxtU"
    private let vecNonceHex = "00112233445566778899aabbccddeeff"
    private let vecNonceB64u = "ABEiM0RVZneImaq7zN3u_w"

    private let vecRootPubB64u = "0KPV9MguM83_CjWQJV2vPDtjlzIgzhd9Bid1pMtW5Z0"
    private let vecManifestSigHex = "833112bc0141887072a3edd4b9efb247793636583990d6e70801bb819f4cab6d7a55a16004a5917479e6b2a52a4af60faea0e85f4d8e04a1b32f17ce11d31c0e"

    func testAdsosEncV1P256ExactGoldenVectorAndRoundTrip() throws {
        let serverPubRaw = try AdsosCryptoEnvelope.hexToData(vecServerPubHex)
        let serverDRaw = try AdsosCryptoEnvelope.hexToData(vecServerDHex)
        let clientDRaw = try AdsosCryptoEnvelope.hexToData(vecClientDHex)
        let nonceRaw = try AdsosCryptoEnvelope.hexToData(vecNonceHex)

        let meta = AdsosCryptoEnvelope.RequestEnvelopeMeta(
            kid: "ak_2026_12_vec1",
            alg: AdsosCryptoEnvelope.algP256,
            brandId: "br_vec_alpha",
            appId: "com.example.adsos.vec",
            zoneId: "zn_app_vec_01",
            sdkVer: "android/4.2.0",
            tsMs: 1798608000000,
            nonceB64u: vecNonceB64u,
            httpMethod: "POST",
            httpPath: "/v1/ad/request"
        )

        let expectedReqAad = "adsos-enc-v1|req|ak_2026_12_vec1|P256-HKDF-SHA256-AES256GCM|br_vec_alpha|com.example.adsos.vec|zn_app_vec_01|1798608000000|ABEiM0RVZneImaq7zN3u_w|android/4.2.0|POST|/v1/ad/request"
        XCTAssertEqual(String(data: AdsosCryptoEnvelope.buildRequestAad(meta), encoding: .utf8), expectedReqAad)

        let reqPlaintext = "{\"brand_id\":\"br_vec_alpha\",\"app_id\":\"com.example.adsos.vec\",\"zone_id\":\"zn_app_vec_01\",\"publisher_type\":\"mobile_app\",\"format\":\"300x250\",\"request_id\":\"req_vec_app_001\"}"
        let expectedReqCt = "0GvV_0e0wPEo15fpJLng7IcPTQh2p_iV7N2-10KVC5pdQOdiH84AvG5JAfhNbBQCjaCKXIPefTTH3mxCmnhCBgPX8U1mErzi4Ql75Oc09f_Bj0x7W_Ptp1Aa1bnqqYHltrPDtzHN1CmXLt4INIyQhIZYQK5Np4wOMaEhjf54QBXifsW9OBw2-eupX7xgsGHcP_ZT6efT0dDjdoNC6dMsayi9FnCZYqVL_4wGl6_rQaA1FfV6aQ8"

        let sealed = try AdsosCryptoEnvelope.sealRequestDeterministicP256(
            plaintext: Data(reqPlaintext.utf8),
            serverPubRaw: serverPubRaw,
            clientEphemeralPrivateD: clientDRaw,
            nonceRaw: nonceRaw,
            meta: meta
        )

        XCTAssertEqual(AdsosCryptoEnvelope.dataToHex(sealed.derived.sharedZ), "e601ebd11a1bd3ad6498aa0e2e77e76dea5974af40f113aa95a56b904eabf46c")
        XCTAssertEqual(AdsosCryptoEnvelope.dataToHex(sealed.derived.salt), "0fcc775fb21376bce135c454d7caa36daf9ce114fe865ec524a48cf91c1acaa0")
        XCTAssertEqual(AdsosCryptoEnvelope.dataToHex(sealed.derived.prk), "1a6d01ab05efe716076625bcff441492c072f458b2d99126751bcf99aa1c8af5")
        XCTAssertEqual(AdsosCryptoEnvelope.dataToHex(sealed.derived.reqKey), "3c09ed06777ecce2375ea71e7cddb70ab9223f9eda28895f11ca0810e15fda86")
        XCTAssertEqual(AdsosCryptoEnvelope.dataToHex(sealed.derived.reqIv), "fac780490aedf0b60fedba95")
        XCTAssertEqual(AdsosCryptoEnvelope.dataToHex(sealed.derived.respKey), "ed274b7f07adba3a74b1109b288240890d41863f25af37a547d47796a4f072fd")
        XCTAssertEqual(AdsosCryptoEnvelope.dataToHex(sealed.derived.respIv), "93ad5f17988a3a393645cbc9")
        XCTAssertEqual(sealed.envelope.epk, vecClientPubB64u)
        XCTAssertEqual(sealed.envelope.ct, expectedReqCt)

        let (openedReq, serverDerived) = try AdsosCryptoEnvelope.openRequestForTest(
            sealed.envelope,
            serverPrivateD: serverDRaw,
            httpMethod: "POST",
            httpPath: "/v1/ad/request"
        )
        XCTAssertEqual(String(data: openedReq, encoding: .utf8), reqPlaintext)

        let respPlaintext = "{\"request_id\":\"req_vec_app_001\",\"fill\":true,\"creative_id\":\"cr_vec_001\",\"format\":\"300x250\"}"
        let expectedRespCt = "njRsg_42yUxOC10YEsEgLHY2sU6JgiUgk8Zn0ZhqrwsUY7_xu-pc8nQlit_DHSq4eipldCtZOvLt4mT42e_9EK5MmTJSz9L87HOnSOFQuvvncbPcD77PJ0GyUQSRrWfmL-G4uHcyUa-fpw"
        let respEnv = try AdsosCryptoEnvelope.sealResponseForTest(
            plaintext: Data(respPlaintext.utf8),
            derived: serverDerived,
            kid: "ak_2026_12_vec1",
            brandId: "br_vec_alpha",
            appId: "com.example.adsos.vec",
            nonceB64u: vecNonceB64u,
            httpStatus: 200
        )
        XCTAssertEqual(respEnv.ct, expectedRespCt)

        let openedResp = try AdsosCryptoEnvelope.openResponse(respEnv, session: sealed.session, httpStatus: 200)
        XCTAssertEqual(String(data: openedResp, encoding: .utf8), respPlaintext)
        XCTAssertThrowsError(try AdsosCryptoEnvelope.openResponse(respEnv, session: sealed.session, httpStatus: 201))
        sealed.session.zeroize()
    }

    func testEd25519KeyManifestVerificationAndTamperRejection() throws {
        let cfg = AdsosCryptoEnvelope.AppCryptoConfig(
            version: 1,
            active_kid: "ak_2026_12_vec1",
            keys: [
                AdsosCryptoEnvelope.AppCryptoKey(
                    kid: "ak_2026_12_vec1",
                    alg: AdsosCryptoEnvelope.algP256,
                    pub: vecServerPubB64u,
                    expires_at: "2027-01-30T00:00:00Z"
                ),
            ],
            manifest_sig_alg: "ed25519",
            manifest_sig_kid: "mk_root_vec1",
            manifest_sig: vecManifestSigHex,
            mode: "optional"
        )
        let rootPub = try AdsosCryptoEnvelope.base64UrlDecode(vecRootPubB64u)
        XCTAssertTrue(AdsosCryptoEnvelope.verifyKeyManifest(cfg, pinnedRootPubRaw: rootPub))

        let tampered = AdsosCryptoEnvelope.AppCryptoConfig(
            version: 1,
            active_kid: "ak_2026_12_vec1",
            keys: cfg.keys,
            manifest_sig_alg: "ed25519",
            manifest_sig_kid: "mk_root_vec1",
            manifest_sig: vecManifestSigHex,
            mode: "strict"
        )
        XCTAssertFalse(AdsosCryptoEnvelope.verifyKeyManifest(tampered, pinnedRootPubRaw: rootPub))
    }

    func testDeviceIntegritySimulatorJailbreakHookAndCleanDevice() {
        let cleanSnap = AdsosDeviceIntegrity.DeviceEnvironmentSnapshot(
            compiledForSimulator: false,
            environmentVariables: [:],
            utsnameMachine: "iPhone16,1",
            hwModel: "D83AP",
            kernOsType: "Darwin",
            appAttestSupported: true,
            existingPaths: [],
            sandboxWritableOutsideContainer: false,
            forkProbeSucceeded: false,
            loadedDyldImages: ["/System/Library/Frameworks/UIKit.framework/UIKit"],
            accelerometerAvailable: true,
            gyroAvailable: true,
            motionSamples: [
                .init(x: 0.01, y: -0.98, z: 0.03),
                .init(x: 0.02, y: -0.97, z: 0.01),
                .init(x: -0.01, y: -0.99, z: 0.04),
            ],
            appBundleId: "com.example.ios.clean"
        )
        let clean = AdsosDeviceIntegrity.evaluate(cleanSnap)
        XCTAssertFalse(clean.is_emulator)
        XCTAssertFalse(clean.is_simulator)
        XCTAssertFalse(clean.is_virtualized)
        XCTAssertFalse(clean.is_rooted)
        XCTAssertFalse(clean.hook_detected)
        XCTAssertFalse(clean.sensor_static_noise)
        XCTAssertEqual(clean.emulator_score_bps, 0)
        XCTAssertEqual(clean.app_bundle_id, "com.example.ios.clean")

        let hostileSnap = AdsosDeviceIntegrity.DeviceEnvironmentSnapshot(
            compiledForSimulator: false,
            environmentVariables: [
                "SIMULATOR_DEVICE_NAME": "iPhone 15 Pro",
                "DYLD_INSERT_LIBRARIES": "/usr/lib/FridaGadget.dylib",
            ],
            utsnameMachine: "x86_64",
            hwModel: "CorelliumVirtual",
            kernOsType: "Darwin",
            appAttestSupported: false,
            existingPaths: ["/Applications/Cydia.app", "/var/jb"],
            sandboxWritableOutsideContainer: true,
            forkProbeSucceeded: false,
            loadedDyldImages: ["/Library/MobileSubstrate/MobileSubstrate.dylib"],
            accelerometerAvailable: true,
            gyroAvailable: false,
            motionSamples: [
                .init(x: 0, y: -1.0, z: 0),
                .init(x: 0, y: -1.0, z: 0),
                .init(x: 0, y: -1.0, z: 0),
            ],
            appBundleId: "com.example.ios.sim"
        )
        let hostile = AdsosDeviceIntegrity.evaluate(hostileSnap)
        XCTAssertTrue(hostile.is_emulator)
        XCTAssertTrue(hostile.is_simulator)
        XCTAssertTrue(hostile.is_virtualized)
        XCTAssertTrue(hostile.is_rooted)
        XCTAssertTrue(hostile.hook_detected)
        XCTAssertTrue(hostile.sensor_static_noise)
        XCTAssertGreaterThanOrEqual(hostile.emulator_score_bps, 8000)
    }

    func testAppAttestTwoPhaseRegisterAndAssert() async throws {
        let mockService = MockAppAttestService()
        let manager = AdsosAppAttestManager(service: mockService)

        let reg = try await manager.register(challenge: Data("nonce_ios_1".utf8))
        XCTAssertEqual(reg.phase, "register")
        XCTAssertEqual(reg.keyId, "key_ios_vec_01")
        XCTAssertEqual(mockService.lastAttestHash, AdsosAppAttestManager.sha256(Data("nonce_ios_1".utf8)))

        let assertion = try await manager.assert(keyId: reg.keyId, clientData: Data("{\"req\":\"1\"}".utf8))
        XCTAssertEqual(assertion.phase, "assert")
        XCTAssertEqual(assertion.keyId, "key_ios_vec_01")
        XCTAssertEqual(mockService.lastAssertHash, AdsosAppAttestManager.sha256(Data("{\"req\":\"1\"}".utf8)))
    }

    func testClientEncryptedRequestClockSkewRetryAndMobileSignals() async throws {
        let serverDRaw = try AdsosCryptoEnvelope.hexToData(vecServerDHex)
        let serverNowMs: Int64 = 1798608000000
        var adAttempts = 0

        CryptoMockURLProtocol.configure { req, body in
            switch req.url?.path {
            case "/v1/sdk/config":
                let cfgObj: [String: Any] = [
                    "ok": true,
                    "app_crypto": [
                        "version": 1,
                        "active_kid": "ak_2026_12_vec1",
                        "keys": [[
                            "kid": "ak_2026_12_vec1",
                            "alg": AdsosCryptoEnvelope.algP256,
                            "pub": self.vecServerPubB64u,
                            "expires_at": "2027-01-30T00:00:00Z",
                        ]],
                        "manifest_sig_alg": "ed25519",
                        "manifest_sig_kid": "mk_root_vec1",
                        "manifest_sig": self.vecManifestSigHex,
                        "mode": "optional",
                    ],
                ]
                return (200, ["Content-Type": "application/json"], try! JSONSerialization.data(withJSONObject: cfgObj))
            case "/v1/ad/request":
                adAttempts += 1
                if adAttempts == 1 {
                    return (
                        401,
                        [
                            "Content-Type": "application/json",
                            AdsosCryptoEnvelope.headerServerTimeMs: String(serverNowMs),
                        ],
                        Data("{\"ok\":false,\"error\":\"app_crypto_clock_skew\"}".utf8)
                    )
                }
                let env = try! JSONDecoder().decode(AdsosCryptoEnvelope.RequestWireEnvelope.self, from: body)
                let (ptData, derived) = try! AdsosCryptoEnvelope.openRequestForTest(
                    env,
                    serverPrivateD: serverDRaw,
                    httpMethod: "POST",
                    httpPath: "/v1/ad/request"
                )
                let inner = (try! JSONSerialization.jsonObject(with: ptData)) as! [String: Any]
                let rid = inner["requestId"] as! String
                let mobile = inner["mobile_signals"] as? [String: Any]
                XCTAssertEqual(mobile?["platform"] as? String, "ios")
                let decObj: [String: Any] = [
                    "ok": true,
                    "decision": [
                        "requestId": rid,
                        "campaignId": "cmp_ios_enc",
                        "creativeId": "cre_ios_enc",
                        "trackers": [
                            "impression": "https://ads.example.com/v1/imp?rid=\(rid)&exp=1999999999&sig=i",
                            "viewability": "https://ads.example.com/v1/view?rid=\(rid)&exp=1999999999&sig=v",
                            "click": "https://ads.example.com/v1/click?rid=\(rid)&exp=1999999999&sig=c",
                        ],
                    ],
                ]
                let respEnv = try! AdsosCryptoEnvelope.sealResponseForTest(
                    plaintext: try! JSONSerialization.data(withJSONObject: decObj),
                    derived: derived,
                    kid: env.kid,
                    brandId: env.brand_id,
                    appId: env.app_id,
                    nonceB64u: env.nonce,
                    httpStatus: 200
                )
                return (200, ["Content-Type": AdsosCryptoEnvelope.mediaType], try! JSONEncoder().encode(respEnv))
            default:
                return (404, [:], Data())
            }
        }

        let cfg = AdsosClient.makeDefaultSecureConfiguration(ephemeral: true)
        cfg.protocolClasses = [CryptoMockURLProtocol.self]
        let client = try AdsosClient(
            endpoint: URL(string: "https://ads.example.com")!,
            brandId: "br_vec_alpha",
            session: URLSession(configuration: cfg),
            appId: "com.example.adsos.vec",
            pinnedManifestRootPubB64u: vecRootPubB64u
        )
        client.nowMsProvider = { serverNowMs - 600_000 }
        _ = try await client.fetchSdkConfig(siteId: "s1", zoneId: "zn_app_vec_01")
        XCTAssertNotNil(client.getAppCryptoConfig())

        let res = try await client.requestAd(
            AdsosClient.AdInput(
                siteId: "s1",
                zoneId: "zn_app_vec_01",
                mobileSignals: AdsosDeviceIntegrity.MobileSignals(sensor_count: 2, app_bundle_id: "com.example.adsos.vec")
            )
        )
        guard case .filled(let dec) = res else {
            return XCTFail("Expected encrypted filled decision")
        }
        XCTAssertEqual(dec.campaignId, "cmp_ios_enc")
        XCTAssertEqual(adAttempts, 2)
        XCTAssertEqual(client.getClockOffsetMs(), 600_000)
    }
}
