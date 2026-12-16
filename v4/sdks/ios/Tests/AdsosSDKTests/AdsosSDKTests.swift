import Foundation
import XCTest
@testable import AdsosSDK
#if canImport(UIKit) && canImport(WebKit)
import UIKit
#endif

private final class MockURLProtocol: URLProtocol {
    struct RecordedRequest {
        let method: String
        let path: String
        let bodyData: Data
    }

    private static let lock = NSLock()
    private static var _requests: [RecordedRequest] = []
    private static var _handler: ((URLRequest, Data) -> (Int, Data))?

    static var requests: [RecordedRequest] {
        lock.lock()
        defer { lock.unlock() }
        return _requests
    }

    static func configure(_ handler: @escaping (URLRequest, Data) -> (Int, Data)) {
        lock.lock()
        _requests = []
        _handler = handler
        lock.unlock()
    }

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        let body = Self.readBody(from: request)
        let path = request.url?.path ?? ""
        let method = request.httpMethod ?? "GET"

        Self.lock.lock()
        Self._requests.append(RecordedRequest(method: method, path: path, bodyData: body))
        let handler = Self._handler
        Self.lock.unlock()

        let (status, respData) = handler?(request, body) ?? (404, Data())
        let response = HTTPURLResponse(
            url: request.url ?? URL(string: "https://ads.example.com")!,
            statusCode: status,
            httpVersion: "HTTP/1.1",
            headerFields: ["Content-Type": "application/json"]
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

final class AdsosSDKTests: XCTestCase {
    private func makeClient() -> AdsosClient {
        let cfg = URLSessionConfiguration.ephemeral
        cfg.protocolClasses = [MockURLProtocol.self]
        let session = URLSession(configuration: cfg)
        return AdsosClient(endpoint: URL(string: "https://ads.example.com")!, session: session)
    }

    func testRequestAdTrackImpressionViewabilityAndRelease() async throws {
        MockURLProtocol.configure { req, body in
            switch req.url?.path {
            case "/v1/ad/request":
                let jsonObj = (try? JSONSerialization.jsonObject(with: body) as? [String: Any]) ?? [:]
                let rid = (jsonObj["requestId"] as? String) ?? "ios_req_1"
                let payload: [String: Any] = [
                    "ok": true,
                    "decision": [
                        "requestId": rid,
                        "auctionId": "auc_1",
                        "campaignId": "cmp_1",
                        "creativeId": "cre_1",
                        "billingModel": "CPM",
                        "format": "banner",
                        "kind": "html",
                        "html": "<div>Ad</div>",
                        "landingUrl": "https://advertiser.example/landing",
                        "trackers": [
                            "impression": "https://ads.example.com/v1/imp?rid=\(rid)&exp=1999999999&sig=sigimp",
                            "viewability": "https://ads.example.com/v1/view?rid=\(rid)&exp=1999999999&sig=sigview",
                            "click": "https://ads.example.com/v1/click?rid=\(rid)&exp=1999999999&sig=sigclk",
                        ],
                    ],
                ]
                return (200, try! JSONSerialization.data(withJSONObject: payload))
            case "/v1/events/batch", "/v1/reservations/release", "/v1/public/ad-feedback", "/v1/public/cmp/receipt":
                return (200, Data("{\"ok\":true}".utf8))
            default:
                return (404, Data())
            }
        }

        let client = makeClient()
        let consent = AdsosClient.Consent(
            region: "GPP",
            gpp: "DBABLA~BVVV",
            gppSid: "2,7",
            gpc: true,
            purposeConsents: ["1", "2"]
        )
        let input = AdsosClient.AdInput(
            siteId: "site_1",
            zoneId: "zone_1",
            publisherId: "pub_1",
            width: 320,
            height: 50,
            geoCountry: "US",
            consent: consent,
            keywords: ["news"]
        )
        let result = try await client.requestAd(input)
        guard case .filled(let decision) = result else {
            return XCTFail("Expected filled ad decision")
        }
        XCTAssertEqual(decision.campaignId, "cmp_1")

        let req0 = try JSONSerialization.jsonObject(with: MockURLProtocol.requests[0].bodyData) as! [String: Any]
        let reqDevice = req0["device"] as! [String: Any]
        let reqConsent = req0["consent"] as! [String: Any]
        XCTAssertEqual(reqDevice["os"] as? String, "ios")
        XCTAssertEqual(reqConsent["region"] as? String, "GPP")
        XCTAssertEqual(reqConsent["gppSid"] as? String, "2,7")
        XCTAssertEqual(reqConsent["gpc"] as? Bool, true)

        let impStatus = try await client.trackImpression(decision, rendered: true)
        XCTAssertEqual(impStatus, 200)
        let impBody = try JSONSerialization.jsonObject(with: MockURLProtocol.requests[1].bodyData) as! [String: Any]
        let impEvent = (impBody["events"] as! [[String: Any]])[0]
        XCTAssertEqual(impEvent["event_type"] as? String, "impression")
        XCTAssertEqual(impEvent["sig"] as? String, "sigimp")
        XCTAssertEqual(impEvent["rendered"] as? Bool, true)

        let viewStatus = try await client.trackViewability(decision, visibleRatioBps: 7500, continuousVisibleMs: 1100, pageVisible: true)
        XCTAssertEqual(viewStatus, 200)
        let viewBody = try JSONSerialization.jsonObject(with: MockURLProtocol.requests[2].bodyData) as! [String: Any]
        let viewEvent = (viewBody["events"] as! [[String: Any]])[0]
        XCTAssertEqual(viewEvent["event_type"] as? String, "viewability")
        XCTAssertEqual(viewEvent["visible_ratio_bps"] as? Int, 7500)
        XCTAssertEqual(viewEvent["continuous_visible_ms"] as? Int, 1100)
        XCTAssertEqual(viewEvent["page_visible"] as? Bool, true)

        let relStatus = try await client.releaseOnNoRender(decision, reason: "asset_load_error")
        XCTAssertEqual(relStatus, 200)
        XCTAssertEqual(MockURLProtocol.requests[3].path, "/v1/reservations/release")
        let relBody = try JSONSerialization.jsonObject(with: MockURLProtocol.requests[3].bodyData) as! [String: Any]
        XCTAssertEqual(relBody["reason"] as? String, "asset_load_error")
        XCTAssertEqual(relBody["sig"] as? String, "sigimp")

        XCTAssertNil(req0["brand_id"])
        let clkStatus = try await client.trackClick(decision, timeToClickMs: 320, visibleRatioBps: 7500, pageVisible: true)
        XCTAssertEqual(clkStatus, 200)
        let fbStatus = try await client.reportAdFeedback(decision: decision, reasonCode: "misleading", action: "report")
        XCTAssertEqual(fbStatus, 200)
        let cmpStatus = try await client.submitCmpReceipt(siteId: "site_1", consentMode: "tcf_v2", region: "GDPR", gdprApplies: true)
        XCTAssertEqual(cmpStatus, 200)
    }

    func testNoFillAndServerError() async throws {
        let client = makeClient()
        MockURLProtocol.configure { _, _ in (204, Data()) }
        let noFill = try await client.requestAd(AdsosClient.AdInput(siteId: "s", zoneId: "z"))
        if case .filled = noFill {
            XCTFail("Expected .noFill on HTTP 204")
        }

        MockURLProtocol.configure { _, _ in (500, Data("{\"error\":\"fail\"}".utf8)) }
        do {
            _ = try await client.requestAd(AdsosClient.AdInput(siteId: "s", zoneId: "z"))
            XCTFail("Expected URLError on HTTP 500")
        } catch let err as URLError {
            XCTAssertEqual(err.code, .badServerResponse)
        }
    }

    func testVastURLParseProofAndResolveSafeLanding() {
        let client = makeClient()
        let vast = client.vastURL(siteId: "s1", zoneId: "z1", placement: "rewarded")
        XCTAssertNotNil(vast)
        XCTAssertTrue(vast!.absoluteString.contains("/v1/vast?"))
        XCTAssertTrue(vast!.absoluteString.contains("placement=rewarded"))

        let proof = client.parseProof("https://ads.example.com/v1/imp?rid=r9&exp=12345&sig=s9")
        XCTAssertEqual(proof.rid, "r9")
        XCTAssertEqual(proof.exp, "12345")
        XCTAssertEqual(proof.sig, "s9")

        let trackers = AdsosClient.Decision.Trackers(impression: "", viewability: "", click: "")
        let unsafeDeep = AdsosClient.Decision(
            requestId: "r1", auctionId: "a1", campaignId: "c1", creativeId: "cr1",
            billingModel: "CPM", format: "banner", kind: "html",
            html: nil, imageUrl: nil, videoUrl: nil, bundleUrl: nil,
            trackers: trackers, landingUrl: "https://safe.example/page", deepLinkUrl: "javascript:alert(1)"
        )
        XCTAssertEqual(client.resolveSafeLanding(unsafeDeep)?.absoluteString, "https://safe.example/page")

        let bothUnsafe = AdsosClient.Decision(
            requestId: "r1", auctionId: "a1", campaignId: "c1", creativeId: "cr1",
            billingModel: "CPM", format: "banner", kind: "html",
            html: nil, imageUrl: nil, videoUrl: nil, bundleUrl: nil,
            trackers: trackers, landingUrl: "data:text/html,xss", deepLinkUrl: "vbscript:x"
        )
        XCTAssertNil(client.resolveSafeLanding(bothUnsafe))
    }

    #if canImport(UIKit) && canImport(WebKit)
    @MainActor
    func testBannerViewVisibilityRatioAndLifecycle() {
        let client = makeClient()
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 375, height: 812))
        window.isHidden = false
        let banner = AdsosBannerView(client: client, frame: CGRect(x: 0, y: 0, width: 320, height: 50))
        XCTAssertEqual(banner.computeVisibleRatioBps(), 0)

        window.addSubview(banner)
        window.layoutIfNeeded()
        XCTAssertEqual(banner.computeVisibleRatioBps(), 10000)

        banner.frame.origin.x = 215 // 160 / 320 visible
        window.layoutIfNeeded()
        XCTAssertEqual(banner.computeVisibleRatioBps(), 5000)

        banner.frame.origin.x = 500 // completely offscreen
        window.layoutIfNeeded()
        XCTAssertEqual(banner.computeVisibleRatioBps(), 0)

        banner.onBackground()
        banner.onForeground()
        banner.destroy()
    }
    #endif
}
