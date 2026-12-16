#if canImport(UIKit) && canImport(WebKit)
import UIKit
import WebKit

/// AdsOS 4.0 iOS lifecycle-aware banner container view.
/// Renders ad creatives inside a sandboxed WKWebView (or sanitized passback HTML with zero
/// billing beacons), gates impression emission on navigation finish (calling releaseOnNoRender
/// on navigation error), measures real window-rect intersection across foreground ticks,
/// tracks real clicks + safe landing URLs, exposes Ad / Why this ad / Do Not Sell /
/// Report-Mute / Close controls, and releases unrendered holds via /v1/reservations/release.
public final class AdsosBannerView: UIView, WKNavigationDelegate {
    private let client: AdsosClient
    private let webView: WKWebView
    private var activeDecision: AdsosClient.Decision?
    private var activeInput: AdsosClient.AdInput?
    private var assetLoaded = false
    private var rendered = false
    private var renderFailed = false
    private var passbackActive = false
    private var foreground = true
    private var anchored = false
    private var viewAnchorSig: String = ""
    private var firstViewableAt: String = ""
    private var continuousVisibleMs: Int64 = 0
    private var renderedAt: Date?
    private var lastTickAt: Date?
    public var requireViewportPixelForImpression: Bool = false
    private var viewabilityTimer: Timer?
    private var observers: [NSObjectProtocol] = []
    private let complianceBar = UIStackView()
    private let adLabel = UILabel()
    private let aiLabel = UILabel()
    private let whyThisAdButton = UIButton(type: .system)
    private let doNotSellButton = UIButton(type: .system)
    private let reportButton = UIButton(type: .system)
    private let closeButton = UIButton(type: .system)
    public var locale: String = "en"

    public var onFilled: ((AdsosClient.Decision) -> Void)?
    public var onPassback: ((String) -> Void)?
    public var onNoFill: (() -> Void)?
    public var onError: ((Error) -> Void)?
    public var onOpenURL: ((URL) -> Void)?
    public var onWhyThisAd: ((URL) -> Void)?
    public var onDoNotSell: ((AdsosClient.Decision) -> Void)?
    public var onReportFeedback: ((AdsosClient.Decision, String, String) -> Void)?
    public var onClose: (() -> Void)?

    public init(client: AdsosClient, frame: CGRect = .zero) {
        self.client = client
        let config = WKWebViewConfiguration()
        config.allowsInlineMediaPlayback = true
        self.webView = WKWebView(frame: .zero, configuration: config)
        super.init(frame: frame)
        self.webView.navigationDelegate = self
        self.webView.scrollView.isScrollEnabled = false
        self.webView.translatesAutoresizingMaskIntoConstraints = false
        let tap = UITapGestureRecognizer(target: self, action: #selector(handleCreativeTap))
        self.webView.addGestureRecognizer(tap)
        addSubview(self.webView)
        NSLayoutConstraint.activate([
            webView.topAnchor.constraint(equalTo: topAnchor),
            webView.bottomAnchor.constraint(equalTo: bottomAnchor),
            webView.leadingAnchor.constraint(equalTo: leadingAnchor),
            webView.trailingAnchor.constraint(equalTo: trailingAnchor),
        ])
        setupComplianceBar()
        let nc = NotificationCenter.default
        observers.append(nc.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main) { [weak self] _ in
            self?.onBackground()
        })
        observers.append(nc.addObserver(forName: UIApplication.willEnterForegroundNotification, object: nil, queue: .main) { [weak self] _ in
            self?.onForeground()
        })
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) is not supported")
    }

    public func onForeground() {
        foreground = true
        client.onForeground()
        lastTickAt = Date()
        if rendered, !renderFailed, !passbackActive, let decision = activeDecision, viewabilityTimer == nil {
            startViewabilityObserver(decision)
        }
    }

    public func onBackground() {
        foreground = false
        client.onBackground()
        continuousVisibleMs = 0
        viewabilityTimer?.invalidate()
        viewabilityTimer = nil
    }

    public func load(_ input: AdsosClient.AdInput) {
        activeInput = input
        assetLoaded = false
        rendered = false
        renderFailed = false
        passbackActive = false
        anchored = false
        viewAnchorSig = ""
        firstViewableAt = ""
        continuousVisibleMs = 0
        renderedAt = nil
        viewabilityTimer?.invalidate()
        viewabilityTimer = nil
        Task { [weak self] in
            guard let self else { return }
            do {
                let result = try await self.client.requestAd(input)
                await MainActor.run {
                    switch result {
                    case .noFill:
                        self.activeDecision = nil
                        self.onNoFill?()
                    case .passback(let html, _, _, _):
                        self.activeDecision = nil
                        self.passbackActive = true
                        self.complianceBar.isHidden = true
                        self.renderPassbackHTML(html)
                        self.onPassback?(html)
                    case .filled(let decision):
                        self.activeDecision = decision
                        self.renderDecision(decision)
                        self.onFilled?(decision)
                    }
                }
            } catch {
                await MainActor.run {
                    self.onError?(error)
                }
            }
        }
    }

    private func setupComplianceBar() {
        complianceBar.axis = .horizontal
        complianceBar.spacing = 6
        complianceBar.alignment = .center
        complianceBar.isHidden = true
        complianceBar.backgroundColor = UIColor.black.withAlphaComponent(0.72)
        complianceBar.layer.cornerRadius = 4
        complianceBar.layoutMargins = UIEdgeInsets(top: 2, left: 6, bottom: 2, right: 6)
        complianceBar.isLayoutMarginsRelativeArrangement = true
        complianceBar.translatesAutoresizingMaskIntoConstraints = false

        adLabel.font = UIFont.systemFont(ofSize: 10, weight: .semibold)
        adLabel.textColor = .white
        aiLabel.font = UIFont.systemFont(ofSize: 10)
        aiLabel.textColor = .lightGray

        whyThisAdButton.titleLabel?.font = UIFont.systemFont(ofSize: 10)
        whyThisAdButton.setTitleColor(.cyan, for: .normal)
        whyThisAdButton.addTarget(self, action: #selector(handleWhyThisAdTap), for: .touchUpInside)

        doNotSellButton.titleLabel?.font = UIFont.systemFont(ofSize: 10)
        doNotSellButton.setTitleColor(.lightGray, for: .normal)
        doNotSellButton.addTarget(self, action: #selector(handleDoNotSellTap), for: .touchUpInside)

        reportButton.titleLabel?.font = UIFont.systemFont(ofSize: 10)
        reportButton.setTitleColor(.lightGray, for: .normal)
        reportButton.addTarget(self, action: #selector(handleReportTap), for: .touchUpInside)

        closeButton.setTitle("×", for: .normal)
        closeButton.titleLabel?.font = UIFont.systemFont(ofSize: 12, weight: .bold)
        closeButton.setTitleColor(.white, for: .normal)
        closeButton.accessibilityLabel = "Close ad"
        closeButton.addTarget(self, action: #selector(handleCloseTap), for: .touchUpInside)

        complianceBar.addArrangedSubview(adLabel)
        complianceBar.addArrangedSubview(aiLabel)
        complianceBar.addArrangedSubview(whyThisAdButton)
        complianceBar.addArrangedSubview(doNotSellButton)
        complianceBar.addArrangedSubview(reportButton)
        complianceBar.addArrangedSubview(closeButton)
        addSubview(complianceBar)
        NSLayoutConstraint.activate([
            complianceBar.topAnchor.constraint(equalTo: topAnchor, constant: 2),
            complianceBar.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -2),
        ])
    }

    private func applyComplianceUI(_ decision: AdsosClient.Decision) {
        let pack = AdsosClient.complianceI18nLabels[locale] ?? AdsosClient.complianceI18nLabels["en"]!
        let comp = decision.compliance
        let showAd = (comp?.ad_label_required ?? false) || !(comp?.ad_label_text ?? "").isEmpty
        adLabel.isHidden = !showAd
        adLabel.text = (comp?.ad_label_text?.isEmpty == false) ? comp?.ad_label_text : pack["adLabel"]

        let showAI = comp?.ai_generated ?? false
        aiLabel.isHidden = !showAI
        aiLabel.text = (comp?.ai_disclosure_text?.isEmpty == false) ? comp?.ai_disclosure_text : pack["aiLabel"]

        let showWhy = (comp?.why_this_ad_required ?? false) && !(comp?.why_this_ad_url ?? "").isEmpty
        whyThisAdButton.isHidden = !showWhy
        whyThisAdButton.setTitle(pack["whyThisAd"] ?? "Why this ad", for: .normal)

        let showDNS = comp?.do_not_sell_link ?? false
        doNotSellButton.isHidden = !showDNS
        doNotSellButton.setTitle(pack["doNotSell"] ?? "Do Not Sell My Info", for: .normal)

        reportButton.isHidden = false
        reportButton.setTitle(pack["reportOrMute"] ?? "Report / Mute", for: .normal)

        let showClose = comp?.one_click_close_required ?? false
        closeButton.isHidden = !showClose

        complianceBar.isHidden = false
    }

    @objc private func handleWhyThisAdTap() {
        guard let raw = activeDecision?.compliance?.why_this_ad_url,
              let url = URL(string: raw),
              url.scheme?.lowercased() == "https" || url.scheme?.lowercased() == "http" else { return }
        onWhyThisAd?(url)
    }

    @objc private func handleDoNotSellTap() {
        guard let decision = activeDecision else { return }
        onDoNotSell?(decision)
    }

    @objc private func handleReportTap() {
        submitAdFeedback(reasonCode: "misleading", action: "report")
    }

    public func submitAdFeedback(reasonCode: String = "misleading", action: String = "report", comment: String = "") {
        guard let decision = activeDecision else { return }
        let inp = activeInput
        isHidden = true
        viewabilityTimer?.invalidate()
        viewabilityTimer = nil
        Task { [client] in
            _ = try? await client.reportAdFeedback(
                decision: decision,
                reasonCode: reasonCode,
                action: action,
                comment: comment,
                userKey: inp?.userKey ?? "",
                siteId: inp?.siteId ?? "",
                zoneId: inp?.zoneId ?? "",
                publisherId: inp?.publisherId ?? ""
            )
        }
        onReportFeedback?(decision, reasonCode, action)
    }

    @objc private func handleCloseTap() {
        isHidden = true
        if let decision = activeDecision, !rendered, !renderFailed, !passbackActive {
            Task { [client] in
                _ = try? await client.releaseOnNoRender(decision, reason: "user_closed")
            }
        }
        onClose?()
    }

    @objc private func handleCreativeTap() {
        guard !passbackActive, let decision = activeDecision else { return }
        let ratio = computeVisibleRatioBps()
        let elapsedMs: Int64 = renderedAt.map { Int64(max(0, Date().timeIntervalSince($0) * 1000.0)) } ?? 0
        let fg = foreground
        guard let clickPlan = client.resolveDualTrackClick(decision) else { return }
        if clickPlan.shouldPostAsyncClick {
            Task { [client] in
                _ = try? await client.trackClick(decision, timeToClickMs: elapsedMs, visibleRatioBps: ratio, pageVisible: fg)
            }
        }
        onOpenURL?(clickPlan.url)
    }

    private func renderPassbackHTML(_ html: String) {
        let safeDoc = """
        <!DOCTYPE html><html><head><meta charset="utf-8">
        <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src https: data:; base-uri 'none'">
        <style>html,body{margin:0;padding:0;overflow:hidden}</style></head><body>\(html)</body></html>
        """
        webView.loadHTMLString(safeDoc, baseURL: nil)
    }

    private func renderDecision(_ decision: AdsosClient.Decision) {
        applyComplianceUI(decision)
        let html = decision.html ?? (decision.imageUrl.map { "<img src=\"\($0)\" style=\"width:100%;height:100%;object-fit:contain;display:block\"/>" } ?? "")
        let safeDoc = """
        <!DOCTYPE html><html><head><meta charset="utf-8">
        <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src https: data:; base-uri 'none'">
        <style>html,body{margin:0;padding:0;overflow:hidden}</style></head><body>\(html)</body></html>
        """
        webView.loadHTMLString(safeDoc, baseURL: nil)
    }

    public func computeVisibleRatioBps() -> Int {
        guard !isHidden, alpha > 0.01, let win = window else { return 0 }
        let totalArea = bounds.width * bounds.height
        guard totalArea > 0 else { return 0 }
        let inWindow = convert(bounds, to: win)
        let clipped = inWindow.intersection(win.bounds)
        guard !clipped.isNull else { return 0 }
        let visibleArea = max(0, clipped.width) * max(0, clipped.height)
        let bps = Int((visibleArea / totalArea * 10000.0).rounded())
        return max(0, min(10000, bps))
    }

    private func requiresPixelGate(_ decision: AdsosClient.Decision) -> Bool {
        return requireViewportPixelForImpression || decision.format?.lowercased() == "native_feed"
    }

    public func hasAtLeastOneVisiblePixel() -> Bool {
        return computeVisibleRatioBps() > 0
    }

    private func emitGatedImpression(_ decision: AdsosClient.Decision) {
        guard !rendered, !renderFailed, !passbackActive else { return }
        rendered = true
        renderedAt = Date()
        Task { [weak self] in
            guard let self else { return }
            if let res = try? await self.client.trackImpressionWithAnchor(decision, rendered: true), !res.viewAnchorSig.isEmpty {
                self.viewAnchorSig = res.viewAnchorSig
                self.firstViewableAt = res.firstViewableAt
            }
        }
    }

    public func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard !passbackActive, let decision = activeDecision, !assetLoaded, !renderFailed else { return }
        assetLoaded = true
        viewAnchorSig = decision.viewAnchorToken ?? ""
        if !requiresPixelGate(decision) || hasAtLeastOneVisiblePixel() {
            emitGatedImpression(decision)
        }
        startViewabilityObserver(decision)
    }

    public func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        handleAssetLoadFailure(error)
    }

    public func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        handleAssetLoadFailure(error)
    }

    private func handleAssetLoadFailure(_ error: Error) {
        guard !passbackActive, !renderFailed, !rendered, let decision = activeDecision else { return }
        renderFailed = true
        viewabilityTimer?.invalidate()
        viewabilityTimer = nil
        Task { [client] in
            _ = try? await client.releaseOnNoRender(decision, reason: "asset_load_error")
        }
        onError?(error)
    }

    private func startViewabilityObserver(_ decision: AdsosClient.Decision) {
        viewabilityTimer?.invalidate()
        lastTickAt = Date()
        let isVideo = (decision.kind?.lowercased() == "video") || !(decision.videoUrl ?? "").isEmpty
        let minVisibleMs: Int64 = isVideo ? 2050 : 1050
        viewabilityTimer = Timer.scheduledTimer(withTimeInterval: 0.1, repeats: true) { [weak self] timer in
            guard let self, let current = self.activeDecision, current.requestId == decision.requestId else {
                timer.invalidate()
                return
            }
            let ratioBps = self.computeVisibleRatioBps()
            if !self.rendered {
                if self.foreground, ratioBps > 0 {
                    self.emitGatedImpression(current)
                } else {
                    return
                }
            }
            let now = Date()
            if self.foreground, ratioBps >= 5000 {
                if !self.anchored {
                    self.anchored = true
                    self.lastTickAt = now
                    let anchor = self.viewAnchorSig.isEmpty ? (current.viewAnchorToken ?? "") : self.viewAnchorSig
                    let firstAt = self.firstViewableAt
                    Task {
                        if let res = try? await self.client.trackViewabilityWithAnchor(
                            current, visibleRatioBps: ratioBps, continuousVisibleMs: 0, pageVisible: true,
                            viewAnchorSig: anchor, firstViewableAt: firstAt
                        ), !res.viewAnchorSig.isEmpty {
                            self.viewAnchorSig = res.viewAnchorSig
                            self.firstViewableAt = res.firstViewableAt
                        }
                    }
                } else if let prev = self.lastTickAt {
                    self.continuousVisibleMs += Int64(max(0, now.timeIntervalSince(prev) * 1000.0))
                    self.lastTickAt = now
                    if self.continuousVisibleMs >= minVisibleMs {
                        let elapsed = self.continuousVisibleMs
                        let anchor = self.viewAnchorSig.isEmpty ? (current.viewAnchorToken ?? "") : self.viewAnchorSig
                        let firstAt = self.firstViewableAt
                        timer.invalidate()
                        self.viewabilityTimer = nil
                        Task {
                            _ = try? await self.client.trackViewabilityWithAnchor(
                                current, visibleRatioBps: ratioBps, continuousVisibleMs: Int(elapsed), pageVisible: true,
                                viewAnchorSig: anchor, firstViewableAt: firstAt
                            )
                        }
                    }
                }
            } else {
                self.continuousVisibleMs = 0
                self.lastTickAt = now
            }
        }
    }

    public func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard navigationAction.navigationType == .linkActivated else {
            decisionHandler(.allow)
            return
        }
        handleCreativeTap()
        decisionHandler(.cancel)
    }

    public func destroy() {
        viewabilityTimer?.invalidate()
        viewabilityTimer = nil
        if let decision = activeDecision, !rendered, !passbackActive {
            Task { [client] in
                _ = try? await client.releaseOnNoRender(decision, reason: "view_destroyed")
            }
        }
        activeDecision = nil
    }

    deinit {
        viewabilityTimer?.invalidate()
        for obs in observers {
            NotificationCenter.default.removeObserver(obs)
        }
    }
}
#endif
