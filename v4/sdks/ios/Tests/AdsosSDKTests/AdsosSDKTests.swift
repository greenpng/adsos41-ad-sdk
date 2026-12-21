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
    private func makeClient(endpoint: String = "https://ads.example.com") -> AdsosClient {
        let cfg = AdsosClient.makeDefaultSecureConfiguration(ephemeral: true)
        cfg.protocolClasses = [MockURLProtocol.self]
        let session = URLSession(configuration: cfg)
        return try! AdsosClient(endpoint: URL(string: endpoint)!, session: session)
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
            case "/v1/public/cmp/receipt":
                return (200, Data("{\"ok\":true,\"receipt_id\":\"cmp_ios_01\",\"receipt_token\":\"cmptok_ios_secret_01\"}".utf8))
            case "/v1/events/batch", "/v1/reservations/release", "/v1/public/ad-feedback":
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
        let cmpRes = try await client.submitCmpReceipt(siteId: "site_1", consentMode: "tcf_v2", region: "GDPR", gdprApplies: true)
        XCTAssertEqual(cmpRes.status, 200)
        XCTAssertEqual(cmpRes.receiptId, "cmp_ios_01")
        XCTAssertEqual(cmpRes.receiptToken, "cmptok_ios_secret_01")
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

        // G09: TLS 1.3 minimum protocol, non-loopback http:// endpoint rejection, and allow_http_landing_urls enforcement.
        XCTAssertEqual(AdsosClient.makeDefaultSecureConfiguration().tlsMinimumSupportedProtocolVersion, .TLSv13)
        XCTAssertTrue(AdsosClient.isSecurePlatformURL(URL(string: "https://ads.example.com")!))
        XCTAssertTrue(AdsosClient.isSecurePlatformURL(URL(string: "http://127.0.0.1:8080")!))
        XCTAssertTrue(AdsosClient.isSecurePlatformURL(URL(string: "http://localhost:8080")!))
        XCTAssertFalse(AdsosClient.isSecurePlatformURL(URL(string: "http://ads.example.com")!))
        XCTAssertThrowsError(try AdsosClient(endpoint: URL(string: "http://ads.example.com")!))

        let httpLandingDisallowed = AdsosClient.Decision(
            requestId: "r_http_no", auctionId: "a1", campaignId: "c1", creativeId: "cr1",
            billingModel: "CPC", format: "banner", kind: "html",
            html: nil, imageUrl: nil, videoUrl: nil, bundleUrl: nil,
            trackers: trackers, landingUrl: "http://legacy.advertiser.example/offer",
            clickRedirectUrl: "http://insecure.click.example/v1/click?rid=r_http_no"
        )
        XCTAssertNil(client.resolveSafeLanding(httpLandingDisallowed))
        XCTAssertNil(client.resolveDualTrackClick(httpLandingDisallowed))

        let allowHttpCompliance = try! JSONDecoder().decode(
            AdsosClient.ComplianceDecision.self,
            from: Data("{\"allow_http_landing_urls\":true}".utf8)
        )
        let httpLandingAllowed = AdsosClient.Decision(
            requestId: "r_http_yes", auctionId: "a1", campaignId: "c1", creativeId: "cr1",
            billingModel: "CPC", format: "banner", kind: "html",
            html: nil, imageUrl: nil, videoUrl: nil, bundleUrl: nil,
            trackers: trackers, landingUrl: "http://legacy.advertiser.example/offer",
            clickId: "cid_http_1",
            clickRedirectUrl: "https://ads.example.com/v1/click?rid=r_http_yes&redirect=1",
            compliance: allowHttpCompliance
        )
        XCTAssertEqual(client.resolveSafeLanding(httpLandingAllowed)?.absoluteString, "http://legacy.advertiser.example/offer")
        XCTAssertEqual(client.resolveDualTrackClick(httpLandingAllowed)?.mode, "redirect")

        // html5_bundle URL resolution & validation
        let resolvedBundle = AdsosMraidBridge.resolveBundleEntryURL(
            "https://cdn.example.com/bundle/0123456789abcdef0123456789abcdef/",
            clickTargetURL: "https://ads.example.com/v1/click?rid=r1&sig=s1&redirect=1"
        )
        XCTAssertNotNil(resolvedBundle)
        XCTAssertTrue(resolvedBundle!.absoluteString.hasPrefix("https://cdn.example.com/bundle/0123456789abcdef0123456789abcdef/index.html?clickTag="))
        XCTAssertTrue(resolvedBundle!.absoluteString.contains("#adsos_click="))
        XCTAssertNil(AdsosMraidBridge.resolveBundleEntryURL("http://insecure-cdn.example.com/bundle/abc/"))
    }

    func testMraidBridgeGatingScriptGenerationAndHttpsValidation() {
        let trackers = AdsosClient.Decision.Trackers(impression: "", viewability: "", click: "")
        let staticImage = AdsosClient.Decision(
            requestId: "r_img", auctionId: "a1", campaignId: "c1", creativeId: "cr1",
            billingModel: "CPM", format: "banner", kind: "image",
            html: nil, imageUrl: "https://cdn.example/banner.png", videoUrl: nil, bundleUrl: nil,
            trackers: trackers, landingUrl: "https://adv.example/landing"
        )
        let staticHtml = AdsosClient.Decision(
            requestId: "r_html", auctionId: "a1", campaignId: "c1", creativeId: "cr2",
            billingModel: "CPM", format: "banner", kind: "html",
            html: "<div>Static</div>", imageUrl: nil, videoUrl: nil, bundleUrl: nil,
            trackers: trackers, landingUrl: "https://adv.example/landing"
        )
        let staticText = AdsosClient.Decision(
            requestId: "r_txt", auctionId: "a1", campaignId: "c1", creativeId: "cr3",
            billingModel: "CPM", format: "banner", kind: "text",
            html: "<p>Text</p>", imageUrl: nil, videoUrl: nil, bundleUrl: nil,
            trackers: trackers, landingUrl: "https://adv.example/landing"
        )
        let html5Rich = AdsosClient.Decision(
            requestId: "r_h5", auctionId: "a1", campaignId: "c1", creativeId: "cr4",
            billingModel: "CPM", format: "banner", kind: "html5",
            html: "<div id='rich'>HTML5</div>", imageUrl: nil, videoUrl: nil, bundleUrl: nil,
            trackers: trackers, landingUrl: "https://adv.example/landing"
        )
        let mraidInterstitial = AdsosClient.Decision(
            requestId: "r_mr", auctionId: "a1", campaignId: "c1", creativeId: "cr5",
            billingModel: "CPM", format: "interstitial", kind: "mraid",
            html: "<div id='mraid'>MRAID</div>", imageUrl: nil, videoUrl: nil, bundleUrl: nil,
            trackers: trackers, landingUrl: "https://adv.example/landing"
        )

        // Static creatives are ALWAYS scriptless even when allowRichMediaMraid = true.
        for staticDec in [staticImage, staticHtml, staticText] {
            XCTAssertFalse(AdsosMraidBridge.shouldEnableMraid(staticDec, allowRichMediaMraid: true))
            let doc = AdsosMraidBridge.buildCreativeDocument(staticDec, allowRichMediaMraid: true)
            XCTAssertFalse(doc.mraidEnabled)
            XCTAssertEqual(doc.csp, AdsosMraidBridge.staticCSP)
            XCTAssertFalse(doc.html.contains("window.mraid"))
            XCTAssertFalse(doc.html.contains("<script>"))
        }

        // Rich-media html5/mraid creatives inject sandboxed MRAID 3.0 bridge when opted in.
        XCTAssertTrue(AdsosMraidBridge.shouldEnableMraid(html5Rich, allowRichMediaMraid: true))
        XCTAssertFalse(AdsosMraidBridge.shouldEnableMraid(html5Rich, allowRichMediaMraid: false))
        let richDoc = AdsosMraidBridge.buildCreativeDocument(
            html5Rich,
            allowRichMediaMraid: true,
            env: AdsosMraidBridge.MraidEnv(appId: "io.adsos.ios.demo", coppa: true),
            metrics: AdsosMraidBridge.MraidMetrics(width: 320, height: 50, defaultX: 8, defaultY: 16, screenWidth: 393, screenHeight: 852, maxWidth: 393, maxHeight: 790, appOrientation: "portrait")
        )
        XCTAssertTrue(richDoc.mraidEnabled)
        XCTAssertEqual(richDoc.csp, AdsosMraidBridge.mraidCSP)
        XCTAssertTrue(richDoc.csp.contains("script-src 'unsafe-inline' https:"))
        XCTAssertTrue(richDoc.csp.contains("connect-src https:"))
        XCTAssertFalse(richDoc.csp.contains("http:"))
        XCTAssertTrue(richDoc.html.contains("MRAID_ENV"))
        XCTAssertTrue(richDoc.html.contains("io.adsos.ios.demo"))
        XCTAssertTrue(richDoc.html.contains("return '3.0'"))
        XCTAssertTrue(richDoc.html.contains("getVersion"))
        XCTAssertTrue(richDoc.html.contains("getState"))
        XCTAssertTrue(richDoc.html.contains("getPlacementType"))
        XCTAssertTrue(richDoc.html.contains("isViewable"))
        XCTAssertTrue(richDoc.html.contains("addEventListener"))
        XCTAssertTrue(richDoc.html.contains("removeEventListener"))
        XCTAssertTrue(richDoc.html.contains("useCustomClose"))
        XCTAssertTrue(richDoc.html.contains("exposureChange"))
        XCTAssertTrue(richDoc.html.contains("audioVolumeChange"))
        XCTAssertTrue(richDoc.html.contains("unload:"))
        XCTAssertTrue(richDoc.html.contains("getCurrentAppOrientation"))
        XCTAssertTrue(richDoc.html.contains("getResizeProperties"))
        XCTAssertTrue(richDoc.html.contains("setResizeProperties"))
        XCTAssertTrue(richDoc.html.contains("getDefaultPosition"))
        XCTAssertTrue(richDoc.html.contains("getOrientationProperties"))
        XCTAssertTrue(richDoc.html.contains("setOrientationProperties"))
        XCTAssertTrue(richDoc.html.contains("screenW = 393"))
        XCTAssertTrue(richDoc.html.contains("maxH = 790"))
        XCTAssertTrue(richDoc.html.contains("placementType = 'inline'"))

        let interDoc = AdsosMraidBridge.buildCreativeDocument(mraidInterstitial, allowRichMediaMraid: true)
        XCTAssertTrue(interDoc.mraidEnabled)
        XCTAssertTrue(interDoc.html.contains("placementType = 'interstitial'"))

        // Strict HTTPS validation rejects non-HTTPS, credentials, whitespace, and script schemes.
        XCTAssertEqual(
            AdsosMraidBridge.isValidHttpsURL("https://advertiser.example.com/offer?cid=123")?.absoluteString,
            "https://advertiser.example.com/offer?cid=123"
        )
        XCTAssertNil(AdsosMraidBridge.isValidHttpsURL("http://advertiser.example.com/offer"))
        XCTAssertNil(AdsosMraidBridge.isValidHttpsURL("javascript:alert(1)"))
        XCTAssertNil(AdsosMraidBridge.isValidHttpsURL("data:text/html,<script>alert(1)</script>"))
        XCTAssertNil(AdsosMraidBridge.isValidHttpsURL("file:///etc/passwd"))
        XCTAssertNil(AdsosMraidBridge.isValidHttpsURL("//advertiser.example.com/offer"))
        XCTAssertNil(AdsosMraidBridge.isValidHttpsURL("https://user:pass@advertiser.example.com/"))
        XCTAssertNil(AdsosMraidBridge.isValidHttpsURL("https://advertiser.example.com/bad url"))
        XCTAssertNil(AdsosMraidBridge.isValidHttpsURL(""))
        XCTAssertNil(AdsosMraidBridge.isValidHttpsURL(nil))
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

        // Verify MRAID message handler strictly validates HTTPS and manages expand/close/useCustomClose.
        var openedURLs: [URL] = []
        var states: [String] = []
        var expandedURL: URL?
        var closedCount = 0
        banner.onOpenURL = { openedURLs.append($0) }
        banner.onMraidStateChange = { states.append($0) }
        banner.onMraidExpand = { expandedURL = $0 }
        banner.onClose = { closedCount += 1 }

        XCTAssertFalse(banner.handleMraidMessage(["action": "open", "url": "http://insecure.example/x"]))
        XCTAssertFalse(banner.handleMraidMessage(["action": "open", "url": "javascript:alert(1)"]))
        XCTAssertTrue(openedURLs.isEmpty)
        XCTAssertTrue(banner.handleMraidMessage(["action": "open", "url": "https://secure.example/landing?k=1"]))
        XCTAssertEqual(openedURLs.map(\.absoluteString), ["https://secure.example/landing?k=1"])

        XCTAssertFalse(banner.handleMraidMessage(["action": "expand", "url": "http://bad.example/exp"]))
        XCTAssertTrue(banner.handleMraidMessage(["action": "expand", "url": "https://secure.example/expanded"]))
        XCTAssertEqual(banner.mraidState, "expanded")
        XCTAssertEqual(expandedURL?.absoluteString, "https://secure.example/expanded")

        XCTAssertTrue(banner.handleMraidMessage(["action": "useCustomClose", "useCustom": true]))
        XCTAssertTrue(banner.useCustomClose)

        XCTAssertTrue(banner.handleMraidMessage(["action": "close"])) // expanded -> default
        XCTAssertEqual(banner.mraidState, "default")
        XCTAssertEqual(closedCount, 0)

        // Verify NSNumber-bridged resize updates banner frame and renders 50x50 close control.
        banner.frame = CGRect(x: 10, y: 20, width: 320, height: 50)
        XCTAssertTrue(banner.handleMraidMessage([
            "action": "resize",
            "width": NSNumber(value: 300.0),
            "height": NSNumber(value: 250.0),
            "offsetX": NSNumber(value: 5),
            "offsetY": NSNumber(value: 15),
            "allowOffscreen": true,
        ]))
        XCTAssertEqual(banner.mraidState, "resized")
        XCTAssertEqual(banner.frame, CGRect(x: 15, y: 35, width: 300, height: 250))
        XCTAssertTrue(banner.isMraidResizeCloseControlVisible)
        XCTAssertEqual(banner.mraidResizeCloseControlSize, CGSize(width: 50, height: 50))

        XCTAssertTrue(banner.handleMraidMessage(["action": "close"])) // resized -> default + restore frame
        XCTAssertEqual(banner.mraidState, "default")
        XCTAssertEqual(banner.frame, CGRect(x: 10, y: 20, width: 320, height: 50))
        XCTAssertFalse(banner.isMraidResizeCloseControlVisible)

        // Verify full-banner UITapGestureRecognizer is disabled for MRAID creatives and missing html5_bundle fails closed.
        let trackers = AdsosClient.Decision.Trackers(impression: "", viewability: "", click: "")
        let mraidDec = AdsosClient.Decision(
            requestId: "r_mraid_tap", campaignId: "c1", creativeId: "cr1",
            kind: "mraid", html: "<div>Interactive</div>", trackers: trackers
        )
        banner.renderDecision(mraidDec)
        XCTAssertTrue(banner.mraidEnabledForActiveCreative)
        XCTAssertFalse(banner.isCreativeTapGestureEnabled)

        let badBundleBanner = AdsosBannerView(client: client, frame: CGRect(x: 0, y: 0, width: 300, height: 250))
        let missingBundleDec = AdsosClient.Decision(
            requestId: "r_bad_bundle", campaignId: "c1", creativeId: "cr_bnd",
            kind: "html5_bundle", html: nil, bundleUrl: nil, trackers: trackers
        )
        badBundleBanner.renderDecision(missingBundleDec)
        XCTAssertTrue(badBundleBanner.hasRenderFailed)
        XCTAssertFalse(badBundleBanner.hasRenderedImpression)

        XCTAssertTrue(banner.handleMraidMessage(["action": "close"])) // default -> hidden + onClose
        XCTAssertEqual(banner.mraidState, "hidden")
        XCTAssertEqual(closedCount, 1)
        XCTAssertTrue(states.contains("resized") && states.contains("expanded") && states.contains("default") && states.contains("hidden"))

        banner.onBackground()
        banner.onForeground()
        banner.destroy()
    }
    #endif
}
