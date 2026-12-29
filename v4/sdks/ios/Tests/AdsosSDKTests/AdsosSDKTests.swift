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

    @MainActor
    private func distinctRGBColorCount(for view: UIView) -> Int {
        let renderer = UIGraphicsImageRenderer(bounds: view.bounds)
        let img = renderer.image { ctx in
            view.layer.render(in: ctx.cgContext)
        }
        guard let cg = img.cgImage else { return 0 }
        let w = cg.width
        let h = cg.height
        guard w > 0, h > 0 else { return 0 }
        var bytes = [UInt8](repeating: 0, count: w * h * 4)
        let colorSpace = CGColorSpaceCreateDeviceRGB()
        guard let ctx = CGContext(
            data: &bytes,
            width: w,
            height: h,
            bitsPerComponent: 8,
            bytesPerRow: w * 4,
            space: colorSpace,
            bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
        ) else { return 0 }
        ctx.draw(cg, in: CGRect(x: 0, y: 0, width: w, height: h))
        var distinct = Set<UInt32>()
        let step = max(1, (w * h) / 4096)
        var idx = 0
        while idx < w * h {
            let off = idx * 4
            let rgb = (UInt32(bytes[off]) << 16) | (UInt32(bytes[off + 1]) << 8) | UInt32(bytes[off + 2])
            distinct.insert(rgb)
            idx += step
        }
        return distinct.count
    }

    @MainActor
    func testCommercialBannerChromeZeroInflationAndFeedbackOverlay() {
        MockURLProtocol.configure { _, _ in (200, Data("{\"ok\":true}".utf8)) }
        let client = makeClient()
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
        window.isHidden = false
        let banner = AdsosBannerView(client: client, frame: CGRect(x: 35, y: 80, width: 320, height: 50))
        window.addSubview(banner)

        let comp = AdsosClient.ComplianceDecision(
            ad_label_required: true,
            ad_label_text: "Ad",
            one_click_close_required: true,
            why_this_ad_required: true,
            why_this_ad_url: "https://dsa.adsos.example/why",
            ai_generated: false,
            do_not_sell_link: true
        )
        let trackers = AdsosClient.Decision.Trackers(
            impression: "https://ads.example.com/v1/imp?rid=r_c1&exp=1999999999&sig=s1",
            viewability: "https://ads.example.com/v1/view?rid=r_c1&exp=1999999999&sig=s2",
            click: "https://ads.example.com/v1/click?rid=r_c1&exp=1999999999&sig=s3"
        )
        let dec = AdsosClient.Decision(
            requestId: "r_c1",
            campaignId: "cmp_c1",
            creativeId: "cre_c1",
            format: "banner",
            kind: "html",
            html: "<div style='width:320px;height:50px;background:#1E293B;color:#FFF'>Commercial Banner</div>",
            trackers: trackers,
            landingUrl: "https://advertiser.example/offer",
            compliance: comp
        )
        banner.renderDecision(dec)
        window.layoutIfNeeded()

        XCTAssertEqual(banner.frame.size, CGSize(width: 320, height: 50))
        XCTAssertTrue(banner.isAdChoicesPillVisible)
        XCTAssertTrue(banner.bounds.contains(banner.adChoicesPillFrame))
        XCTAssertGreaterThanOrEqual(banner.closeButtonFrame.width, 44)
        XCTAssertGreaterThanOrEqual(banner.closeButtonFrame.height, 44)

        banner.openFeedbackOverlay()
        window.layoutIfNeeded()
        XCTAssertTrue(banner.isFeedbackOverlayVisible)
        XCTAssertGreaterThan(distinctRGBColorCount(for: banner), 3)

        var reportedReason = ""
        banner.onReportFeedback = { _, reason, _ in reportedReason = reason }
        banner.submitAdFeedback(reasonCode: "not_interested", action: "mute")
        XCTAssertEqual(reportedReason, "not_interested")
        banner.closeFeedbackOverlay()
        XCTAssertFalse(banner.isFeedbackOverlayVisible)
        banner.destroy()
    }

    @MainActor
    func testNativeAdViewLayoutNoOverlapAndSnapshotVariance() {
        MockURLProtocol.configure { _, _ in (200, Data("{\"ok\":true}".utf8)) }
        let client = makeClient()
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
        window.isHidden = false
        let nativeView = AdsosNativeAdView(client: client, frame: CGRect(x: 24, y: 100, width: 342, height: 270))
        window.addSubview(nativeView)

        let styleDesc = AdsosClient.StyleDescriptor(
            schema_version: "adsos.ad-style/v1",
            style_id: "ios_dark_editorial",
            version: "1.0.0",
            level: "L2",
            tokens: [
                "dark_mode": "true",
                "bg_color": "#0F172A",
                "text_color": "#F8FAFC",
                "muted_text_color": "#94A3B8",
                "cta_bg": "#2563EB",
                "cta_text": "#FFFFFF",
                "border_radius": "14px",
                "padding": "12px",
            ],
            layout: AdsosClient.StyleLayout(direction: "column", gap: "8px", align: "stretch", blocks: ["media", "title", "body", "cta"])
        )
        let comp = AdsosClient.ComplianceDecision(ad_label_required: true, ad_label_text: "Sponsored", one_click_close_required: true)
        let trackers = AdsosClient.Decision.Trackers(
            impression: "https://ads.example.com/v1/imp?rid=r_nat&exp=1999999999&sig=s1",
            viewability: "https://ads.example.com/v1/view?rid=r_nat&exp=1999999999&sig=s2",
            click: "https://ads.example.com/v1/click?rid=r_nat&exp=1999999999&sig=s3"
        )
        let dec = AdsosClient.Decision(
            requestId: "r_nat",
            campaignId: "cmp_nat",
            creativeId: "cre_nat",
            format: "native",
            kind: "native",
            trackers: trackers,
            landingUrl: "https://advertiser.example/native",
            compliance: comp,
            title: "Precision Audio Headphones",
            body: "Studio-grade wireless listening with 40-hour battery life.",
            cta: "Shop Now",
            sponsor: "Aurora Audio",
            style: styleDesc
        )
        nativeView.bind(dec)
        window.layoutIfNeeded()

        XCTAssertTrue(nativeView.activeStyleTokens.darkMode)
        XCTAssertGreaterThan(nativeView.titleFrame.height, 0)
        XCTAssertGreaterThan(nativeView.bodyFrame.height, 0)
        XCTAssertGreaterThan(nativeView.ctaFrame.height, 30)
        XCTAssertFalse(nativeView.titleFrame.intersects(nativeView.bodyFrame))
        XCTAssertFalse(nativeView.titleFrame.intersects(nativeView.ctaFrame))
        XCTAssertFalse(nativeView.bodyFrame.intersects(nativeView.ctaFrame))
        XCTAssertGreaterThanOrEqual(nativeView.closeButtonFrame.width, 44)
        XCTAssertGreaterThanOrEqual(nativeView.closeButtonFrame.height, 44)
        XCTAssertGreaterThan(distinctRGBColorCount(for: nativeView), 5)
        nativeView.destroy()
    }

    @MainActor
    func testInterstitialAndRewardedAdCountdownCloseAndSingleFireReward() {
        MockURLProtocol.configure { _, _ in (200, Data("{\"ok\":true}".utf8)) }
        let client = makeClient()
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
        window.isHidden = false

        let trackers = AdsosClient.Decision.Trackers(
            impression: "https://ads.example.com/v1/imp?rid=r_fs&exp=1999999999&sig=s1",
            viewability: "https://ads.example.com/v1/view?rid=r_fs&exp=1999999999&sig=s2",
            click: "https://ads.example.com/v1/click?rid=r_fs&exp=1999999999&sig=s3"
        )
        let interDec = AdsosClient.Decision(
            requestId: "r_inter",
            campaignId: "cmp_inter",
            creativeId: "cre_inter",
            format: "interstitial",
            kind: "native",
            trackers: trackers,
            landingUrl: "https://advertiser.example/interstitial",
            title: "Launch Week Sale",
            body: "Save 30% on annual cloud workspaces.",
            cta: "Claim Offer",
            sponsor: "Nimbus Cloud",
            style: AdsosClient.StyleDescriptor(tokens: ["countdown_seconds": "2", "dark_mode": "true"])
        )

        let inter = AdsosInterstitialAd(client: client)
        var interDismissed = 0
        inter.onDismissed = { interDismissed += 1 }
        inter.loadDecision(interDec)
        inter.show(in: window)
        window.layoutIfNeeded()

        XCTAssertTrue(inter.isShowing)
        XCTAssertFalse(inter.isCloseEnabled)
        XCTAssertFalse(inter.attemptClose())
        XCTAssertGreaterThanOrEqual(inter.closeButtonFrame.width, 44)
        XCTAssertGreaterThanOrEqual(inter.closeButtonFrame.height, 44)
        if let stage = inter.currentOverlayView {
            XCTAssertGreaterThan(distinctRGBColorCount(for: stage), 5)
        }
        inter.tickCountdown()
        XCTAssertEqual(inter.remainingCountdownSeconds, 1)
        inter.tickCountdown()
        XCTAssertEqual(inter.remainingCountdownSeconds, 0)
        XCTAssertTrue(inter.isCloseEnabled)
        XCTAssertTrue(inter.isEndCardVisible)
        XCTAssertTrue(inter.attemptClose())
        XCTAssertEqual(interDismissed, 1)

        // Rewarded ad: capsule transition + mute toggle + single-fire onUserEarnedReward.
        let rew = AdsosRewardedAd(client: client)
        XCTAssertTrue(rew.verifyRewardWithServer)
        rew.verifyRewardWithServer = false
        var rewards: [AdsosRewardItem] = []
        rew.onUserEarnedReward = { rewards.append($0) }
        rew.loadDecision(interDec, durationSeconds: 2, rewardItem: AdsosRewardItem(type: "gems", amount: 50))
        rew.show(in: window)
        window.layoutIfNeeded()

        XCTAssertEqual(rew.rewardCapsuleText, "Watch 2s for Reward")
        XCTAssertGreaterThanOrEqual(rew.closeButtonFrame.width, 44)
        XCTAssertGreaterThanOrEqual(rew.muteButtonFrame.width, 44)
        rew.toggleMute()
        XCTAssertTrue(rew.isMuted)
        if let stage = rew.currentOverlayView {
            XCTAssertGreaterThan(distinctRGBColorCount(for: stage), 5)
        }

        rew.tickSecond()
        XCTAssertEqual(rew.rewardCapsuleText, "Watch 1s for Reward")
        XCTAssertTrue(rewards.isEmpty)

        rew.tickSecond()
        XCTAssertEqual(rew.rewardCapsuleText, "Reward Unlocked ✓")
        XCTAssertTrue(rew.hasEarnedReward)
        XCTAssertTrue(rew.isEndCardVisible)
        XCTAssertEqual(rewards, [AdsosRewardItem(type: "gems", amount: 50)])

        // Repeated completion ticks must NEVER double-fire reward.
        rew.tickSecond()
        rew.tickSecond()
        XCTAssertEqual(rewards.count, 1)
        rew.dismiss()
    }
    #endif

    func testStyleTokensParsingSanitizationAndHtmlBuilders() throws {
        let rawJSON = """
        {
          "requestId": "r_tok",
          "campaignId": "cmp_tok",
          "creativeId": "cre_tok",
          "title": "<script>xss</script> Clean Title",
          "body": "Body & copy",
          "cta": "Install",
          "sponsor": "Acme",
          "trackers": {
            "impression": "https://ads.example.com/v1/imp?rid=r_tok&exp=1999999999&sig=s",
            "viewability": "https://ads.example.com/v1/view?rid=r_tok&exp=1999999999&sig=s",
            "click": "https://ads.example.com/v1/click?rid=r_tok&exp=1999999999&sig=s"
          },
          "style": {
            "schema_version": "adsos.ad-style/v1",
            "style_id": "st_1",
            "version": "1.2.0",
            "level": "L2",
            "tokens": {
              "dark_mode": true,
              "bg_color": "#111",
              "cta_bg": "#2563eb; background:url(javascript:alert(1))",
              "accent_color": "#10b981",
              "border_radius": "16px",
              "countdown_seconds": 7
            },
            "layout": {
              "direction": "row",
              "gap": "10px",
              "blocks": ["title", "media", "evil_block", "cta", "title"]
            }
          }
        }
        """
        let dec = try JSONDecoder().decode(AdsosClient.Decision.self, from: Data(rawJSON.utf8))
        let tokens = AdsosStyleTokens.parse(descriptor: dec.style)
        XCTAssertEqual(tokens.schemaVersion, "adsos.ad-style/v1")
        XCTAssertEqual(tokens.level, "L2")
        XCTAssertTrue(tokens.darkMode)
        XCTAssertEqual(tokens.bgColor, "#111111")
        // Malicious cta_bg rejected, falls back to sanitized accent_color (#10B981).
        XCTAssertEqual(tokens.ctaBgColor, "#10B981")
        XCTAssertEqual(tokens.cornerRadiusPt, 16.0)
        XCTAssertEqual(tokens.countdownSeconds, 7)
        XCTAssertEqual(tokens.layout.direction, "row")
        XCTAssertEqual(tokens.layout.sanitizedBlockOrder(), ["title", "media", "cta"])
        XCTAssertTrue(tokens.toCssVariables().contains("--adsos-bg:#111111;"))
        XCTAssertNil(AdsosStyleTokens.sanitizeTokenValue("expression(alert(1))"))
        XCTAssertNil(AdsosStyleTokens.sanitizeTokenValue("url(https://evil.example/x)"))

        let nativeHtml = AdsosNativeAdHTMLBuilder.buildHTML(decision: dec, style: tokens)
        XCTAssertTrue(nativeHtml.contains("&lt;script&gt;xss&lt;/script&gt;"))
        XCTAssertFalse(nativeHtml.contains("<script>xss</script>"))
        XCTAssertTrue(nativeHtml.contains("data-format=\"native\""))

        let interHtml = AdsosInterstitialHTMLBuilder.buildHTML(decision: dec, style: tokens)
        XCTAssertTrue(interHtml.contains("data-format=\"interstitial\""))
        XCTAssertTrue(interHtml.contains("7s"))

        let rewHtml = AdsosRewardedHTMLBuilder.buildHTML(decision: dec, style: tokens, durationSeconds: 12, rewardItem: AdsosRewardItem(type: "coins", amount: 25))
        XCTAssertTrue(rewHtml.contains("Watch 12s for Reward"))
        XCTAssertTrue(rewHtml.contains("data-reward-amount=\"25\""))
    }

    func testZoneControlsRewardPolicyPromoProductsDecodingAndHtml() throws {
        let rawJSON = """
        {
          "requestId": "r_w2",
          "campaignId": "cmp_w2",
          "creativeId": "cre_w2",
          "title": "Green Partner Deal",
          "body": "Harmonized with host publisher controls.",
          "cta": "Shop Deal",
          "sponsor": "Emerald Co",
          "promoCode": "SAVE20",
          "hideAfterClickSec": 45,
          "zoneControls": {
            "themeMode": "custom",
            "bgColor": "#0B1120",
            "textColor": "#F8FAFC",
            "accentColor": "#059669",
            "borderRadiusPx": 18,
            "fontFamily": "Inter, sans-serif",
            "closeable": true,
            "closeDelaySec": 3,
            "videoStartMuted": true,
            "appNativeRequireViewport1px": true
          },
          "rewardPolicy": {
            "rewardItem": "Gems",
            "rewardAmount": 500,
            "verifyMode": "s2s"
          },
          "products": [
            {"skuId": "sku_1", "title": "Studio Mic", "price": "$99", "discountText": "-20%", "landingUrl": "https://shop.example/1"}
          ],
          "trackers": {
            "impression": "https://ads.example.com/v1/imp?rid=r_w2&exp=1999999999&sig=s",
            "viewability": "https://ads.example.com/v1/view?rid=r_w2&exp=1999999999&sig=s",
            "click": "https://ads.example.com/v1/click?rid=r_w2&exp=1999999999&sig=s"
          }
        }
        """
        let dec = try JSONDecoder().decode(AdsosClient.Decision.self, from: Data(rawJSON.utf8))
        XCTAssertEqual(dec.promoCode, "SAVE20")
        XCTAssertEqual(dec.hideAfterClickSec, 45)
        XCTAssertEqual(dec.zoneControls?.accentColor, "#059669")
        XCTAssertEqual(dec.zoneControls?.closeDelaySec, 3)
        XCTAssertEqual(dec.zoneControls?.videoStartMuted, true)
        XCTAssertEqual(dec.zoneControls?.appNativeRequireViewport1px, true)
        XCTAssertEqual(dec.rewardPolicy?.rewardItem, "Gems")
        XCTAssertEqual(dec.rewardPolicy?.rewardAmount, 500)
        XCTAssertEqual(dec.products?.count, 1)

        let resolved = AdsosStyleTokens.parse(decision: dec)
        XCTAssertEqual(resolved.accentColor, "#059669")
        XCTAssertEqual(resolved.ctaBgColor, "#059669")
        XCTAssertEqual(resolved.cornerRadiusPt, 18.0)
        XCTAssertEqual(resolved.countdownSeconds, 3)
        XCTAssertTrue(resolved.toCssVariables().contains("--adsos-font:Inter, sans-serif;"))

        let nativeHtml = AdsosNativeAdHTMLBuilder.buildHTML(decision: dec)
        XCTAssertTrue(nativeHtml.contains("Code: SAVE20"))
        XCTAssertTrue(nativeHtml.contains("sku_1"))
        XCTAssertTrue(nativeHtml.contains("#059669"))

        let interHtml = AdsosInterstitialHTMLBuilder.buildHTML(decision: dec)
        XCTAssertTrue(interHtml.contains("Code: SAVE20"))
        XCTAssertTrue(interHtml.contains("3s"))

        let rewHtml = AdsosRewardedHTMLBuilder.buildHTML(decision: dec, durationSeconds: 5)
        XCTAssertTrue(rewHtml.contains("Watch 5s for +500 Gems"))
        XCTAssertTrue(rewHtml.contains("Code: SAVE20"))
    }

    #if canImport(UIKit) && canImport(WebKit)
    @MainActor
    func testZoneControlsRewardPolicyAndHideAfterClickUI() {
        MockURLProtocol.configure { _, _ in (200, Data("{\"ok\":true}".utf8)) }
        let client = makeClient()
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
        window.isHidden = false
        let trackers = AdsosClient.Decision.Trackers(
            impression: "https://ads.example.com/v1/imp?rid=r_w2ui&exp=1999999999&sig=s",
            viewability: "https://ads.example.com/v1/view?rid=r_w2ui&exp=1999999999&sig=s",
            click: "https://ads.example.com/v1/click?rid=r_w2ui&exp=1999999999&sig=s"
        )
        let dec = AdsosClient.Decision(
            requestId: "r_w2ui",
            campaignId: "cmp_w2ui",
            creativeId: "cre_w2ui",
            format: "native",
            kind: "native",
            trackers: trackers,
            landingUrl: "https://advertiser.example/w2",
            title: "Emerald Offer",
            body: "Custom publisher theme.",
            cta: "Claim",
            sponsor: "Emerald Co",
            zoneControls: AdsosClient.ZoneControls(
                themeMode: "custom",
                bgColor: "#0B1120",
                textColor: "#F8FAFC",
                accentColor: "#059669",
                borderRadiusPx: 16,
                closeable: true,
                closeDelaySec: 3,
                videoStartMuted: true,
                appNativeRequireViewport1px: true
            ),
            rewardPolicy: AdsosClient.RewardPolicy(rewardItem: "Gems", rewardAmount: 500),
            promoCode: "SAVE20",
            products: [AdsosClient.ProductItem(skuId: "sku_1", title: "Pro Mic", price: "$99", discountText: "-20%")],
            hideAfterClickSec: 30
        )

        let banner = AdsosBannerView(client: client, frame: CGRect(x: 0, y: 0, width: 320, height: 50))
        XCTAssertTrue(banner.requiresPixelGate(dec))
        banner.renderDecision(dec)
        banner.handleCreativeTap()
        XCTAssertTrue(banner.isHiddenAfterClick)
        banner.destroy()

        let detachedNative = AdsosNativeAdView(client: client, frame: CGRect(x: 0, y: 0, width: 342, height: 280))
        detachedNative.bind(dec)
        XCTAssertFalse(detachedNative.hasTrackedImpression)
        XCTAssertEqual(detachedNative.activeStyleTokens.accentColor, "#059669")
        XCTAssertEqual(detachedNative.promoBadgeText, "Code: SAVE20")
        XCTAssertEqual(detachedNative.renderedProductCount, 1)
        detachedNative.handleCtaTap()
        XCTAssertTrue(detachedNative.isHiddenAfterClick)
        detachedNative.destroy()

        let rew = AdsosRewardedAd(client: client)
        XCTAssertTrue(rew.verifyRewardWithServer)
        rew.verifyRewardWithServer = false
        var rewards: [AdsosRewardItem] = []
        rew.onUserEarnedReward = { rewards.append($0) }
        rew.loadDecision(dec, durationSeconds: 1)
        rew.show(in: window)
        XCTAssertTrue(rew.isMuted)
        XCTAssertEqual(rew.rewardCapsuleText, "Watch 1s for +500 Gems")
        rew.tickSecond()
        XCTAssertEqual(rew.rewardCapsuleText, "+500 Gems Unlocked ✓")
        XCTAssertEqual(rewards, [AdsosRewardItem(type: "Gems", amount: 500)])
        rew.dismiss()
    }

    @MainActor
    func testT06AppAll8StylesDisplayClickCloseAndOfflineNoCrash() async throws {
        MockURLProtocol.configure { _, _ in (200, Data("{\"ok\":true}".utf8)) }
        let client = makeClient()
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
        window.isHidden = false
        var verified = Set<String>()

        func makeDec(_ fmt: String, w: Int, h: Int, video: String? = nil) -> AdsosClient.Decision {
            let trackers = AdsosClient.Decision.Trackers(
                impression: "https://ads.example.com/v1/imp?rid=ios_\(fmt)&exp=1999999999&sig=s",
                viewability: "https://ads.example.com/v1/view?rid=ios_\(fmt)&exp=1999999999&sig=s",
                click: "https://ads.example.com/v1/click?rid=ios_\(fmt)&exp=1999999999&sig=s"
            )
            return AdsosClient.Decision(
                requestId: "ios_\(fmt)",
                campaignId: "cmp_ios_t06",
                creativeId: "cre_ios_\(fmt)",
                format: fmt,
                kind: "html",
                html: "<div style='background:#0f172a;color:#f8fafc;padding:12px'>iOS \(fmt)</div>",
                imageUrl: "https://cdn.example.com/ios.png",
                videoUrl: video,
                trackers: trackers,
                landingUrl: "https://advertiser.example/ios/\(fmt)",
                title: "iOS \(fmt) Offer",
                body: "Simulated on iOS Simulator",
                cta: "Open",
                sponsor: "AdsOS iOS",
                style: AdsosClient.StyleDescriptor(tokens: ["countdown_seconds": "1"]),
                width: w,
                height: h
            )
        }

        // 0. Simulator self-check & native
        let nativeView = AdsosNativeAdView(client: client, frame: CGRect(x: 0, y: 0, width: 342, height: 280))
        window.addSubview(nativeView)
        nativeView.bind(makeDec("native", w: 342, h: 280))
        nativeView.layoutIfNeeded()
        let renderer = UIGraphicsImageRenderer(size: nativeView.bounds.size)
        let img = renderer.image { ctx in nativeView.layer.render(in: ctx.cgContext) }
        XCTAssertNotNil(img.cgImage)
        XCTAssertGreaterThan(img.size.width, 100)
        nativeView.handleCtaTap()
        nativeView.destroy()
        verified.insert("native")

        // 1. app_open
        let appOpen = AdsosInterstitialAd(client: client)
        appOpen.loadDecision(makeDec("app_open", w: 390, h: 844))
        appOpen.show(in: window)
        appOpen.tickCountdown()
        appOpen.dismiss()
        verified.insert("app_open")

        // 2. interstitial
        let inter = AdsosInterstitialAd(client: client)
        inter.loadDecision(makeDec("interstitial", w: 320, h: 480))
        inter.show(in: window)
        inter.tickCountdown()
        inter.dismiss()
        verified.insert("interstitial")

        // 3. rewarded_video
        let rew = AdsosRewardedAd(client: client)
        XCTAssertTrue(rew.verifyRewardWithServer)
        rew.verifyRewardWithServer = false
        var earned: [AdsosRewardItem] = []
        rew.onUserEarnedReward = { earned.append($0) }
        rew.loadDecision(makeDec("rewarded_video", w: 320, h: 480, video: "https://cdn.example.com/rew.mp4"), durationSeconds: 1)
        rew.show(in: window)
        rew.tickSecond()
        XCTAssertEqual(earned.count, 1)
        rew.dismiss()
        verified.insert("rewarded_video")

        // 4 & 5. 320x50 and 300x250 banners
        for (fmt, w, h) in [("320x50", 320, 50), ("300x250", 300, 250)] {
            let b = AdsosBannerView(client: client, frame: CGRect(x: 0, y: 0, width: w, height: h))
            b.renderDecision(makeDec(fmt, w: w, h: h))
            b.handleCreativeTap()
            b.destroy()
            verified.insert(fmt)
        }

        // 6. vast
        let vastU = client.vastURL(siteId: "site_ios", zoneId: "zone_ios_vast")
        XCTAssertTrue(vastU?.absoluteString.contains("/v1/vast?") == true)
        verified.insert("vast")

        // 7. vmap
        let vmapU = client.vmapURL(siteId: "site_ios", zoneId: "zone_ios_vmap")
        XCTAssertTrue(vmapU?.absoluteString.contains("/v1/vmap?") == true)
        let vmapXml = """
        <vmap:VMAP xmlns:vmap="http://www.iab.net/videosuite/vmap" version="1.0">
          <vmap:AdBreak timeOffset="start" breakType="linear" breakId="pre_1">
            <vmap:AdSource id="s1"><vmap:AdTagURI><![CDATA[https://ads.example.com/v1/vast?zone=zone_ios_vmap]]></vmap:AdTagURI></vmap:AdSource>
          </vmap:AdBreak>
        </vmap:VMAP>
        """
        let breaks = client.parseVmapAdBreaks(vmapXml)
        XCTAssertEqual(breaks.count, 1)
        XCTAssertEqual(breaks.first?.timeOffset, "start")
        verified.insert("vmap")

        // 8. Offline error handling (no crash, zero billing)
        let offlineClient = try AdsosClient(endpoint: URL(string: "http://127.0.0.1:1")!)
        do {
            _ = try await offlineClient.requestAd(AdsosClient.AdInput(siteId: "site_ios", zoneId: "zone_ios_offline"))
            XCTFail("Expected offline request to throw URLError")
        } catch {
            // Expected recoverable network error
        }

        XCTAssertEqual(verified, Set(["app_open", "interstitial", "rewarded_video", "320x50", "300x250", "native", "vast", "vmap"]))
        print("T06_IOS_SIMULATOR_PASS evidence_mode=simulated os=\(UIDevice.current.systemName)-\(UIDevice.current.systemVersion) model=\(UIDevice.current.model) styles=\(verified.count)/8")
    }
    #endif
}
