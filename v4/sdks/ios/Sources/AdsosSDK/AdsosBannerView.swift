import Foundation

/// Sandboxed MRAID 3.0 bridge generator and strict HTTPS validator for rich-media HTML5/MRAID creatives.
/// Static banner/image/HTML/text creatives remain strictly scriptless (`allowsContentJavaScript = false`, no-script CSP).
public enum AdsosMraidBridge {
    public static let version = "3.0"
    public static let staticCSP = "default-src 'none'; style-src 'unsafe-inline'; img-src https: data:; base-uri 'none'"
    public static let mraidCSP = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src https: data:; media-src https:; base-uri 'none'; form-action 'none'"

    public struct CreativeDocument {
        public let html: String
        public let mraidEnabled: Bool
        public let csp: String
    }

    public static func isRichMediaKind(_ kind: String?) -> Bool {
        let norm = (kind ?? "").trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        return norm == "html5" || norm == "html5_bundle" || norm == "mraid"
    }

    public static func shouldEnableMraid(_ decision: AdsosClient.Decision, allowRichMediaMraid: Bool) -> Bool {
        return allowRichMediaMraid && isRichMediaKind(decision.kind)
    }

    public static func resolvePlacementType(_ decision: AdsosClient.Decision) -> String {
        let fmt = (decision.format ?? "").trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        return fmt.contains("interstitial") ? "interstitial" : "inline"
    }

    /// Strictly validates that an MRAID open/expand URL is a well-formed `https://` URL
    /// with no whitespace, control characters, userinfo credentials, or non-HTTPS schemes.
    public static func isValidHttpsURL(_ rawURL: String?) -> URL? {
        guard let raw = rawURL else { return nil }
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, trimmed.count <= 2048 else { return nil }
        if trimmed.rangeOfCharacter(from: .whitespacesAndNewlines) != nil ||
           trimmed.rangeOfCharacter(from: .controlCharacters) != nil {
            return nil
        }
        guard trimmed.lowercased().hasPrefix("https://"),
              let comps = URLComponents(string: trimmed),
              comps.scheme?.lowercased() == "https",
              let host = comps.host, !host.isEmpty,
              comps.user == nil, comps.password == nil,
              let url = comps.url else {
            return nil
        }
        return url
    }

    public static func buildBridgeScript(
        placementType: String,
        width: Int = 320,
        height: Int = 50,
        initiallyViewable: Bool = false
    ) -> String {
        let safePlacement = (placementType == "interstitial") ? "interstitial" : "inline"
        let safeW = max(0, width)
        let safeH = max(0, height)
        let initVis = initiallyViewable ? "true" : "false"
        return """
        (function(){
          'use strict';
          if (window.mraid) return;
          var VALID_EVENTS = { ready: true, viewableChange: true, stateChange: true, sizeChange: true, error: true };
          var state = 'loading';
          var placementType = '\(safePlacement)';
          var viewable = \(initVis);
          var customClose = false;
          var curW = \(safeW);
          var curH = \(safeH);
          var expandProps = { width: curW, height: curH, useCustomClose: false, isModal: true };
          var listeners = { ready: [], viewableChange: [], stateChange: [], sizeChange: [], error: [] };

          function emit(ev) {
            var list = listeners[ev];
            if (!list || !list.length) return;
            var args = Array.prototype.slice.call(arguments, 1);
            list.slice().forEach(function(fn) {
              try { fn.apply(null, args); } catch (_) {}
            });
          }

          function isValidHttps(raw) {
            if (typeof raw !== 'string') return false;
            var s = raw.trim();
            if (!s || s.length > 2048 || /[\\s\\u0000-\\u001f\\u007f]/.test(s)) return false;
            if (!/^https:\\/\\//i.test(s)) return false;
            try {
              var u = new URL(s);
              return u.protocol === 'https:' && !!u.hostname && !u.username && !u.password;
            } catch (_) {
              return false;
            }
          }

          function postNative(payload) {
            try {
              if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.adsosMraid) {
                window.webkit.messageHandlers.adsosMraid.postMessage(payload);
              }
            } catch (_) {}
          }

          var mraid = {
            getVersion: function() { return '\(version)'; },
            getState: function() { return state; },
            getPlacementType: function() { return placementType; },
            isViewable: function() { return viewable; },
            addEventListener: function(event, listener) {
              if (!VALID_EVENTS[event] || typeof listener !== 'function') return;
              var list = listeners[event];
              if (list.indexOf(listener) === -1) list.push(listener);
              if (event === 'ready' && state !== 'loading') {
                try { listener(); } catch (_) {}
              }
            },
            removeEventListener: function(event, listener) {
              if (!VALID_EVENTS[event]) return;
              if (typeof listener !== 'function') {
                listeners[event] = [];
                return;
              }
              listeners[event] = listeners[event].filter(function(fn) { return fn !== listener; });
            },
            open: function(url) {
              if (!isValidHttps(url)) {
                emit('error', 'Invalid MRAID open URL: https required', 'open');
                return false;
              }
              postNative({ action: 'open', url: String(url).trim() });
              return true;
            },
            close: function() {
              var next = state === 'expanded' ? 'default' : (state === 'default' ? 'hidden' : state);
              if (next !== state) {
                state = next;
                emit('stateChange', state);
                if (state === 'default') emit('sizeChange', curW, curH);
              }
              postNative({ action: 'close' });
            },
            expand: function(url) {
              if (url !== undefined && url !== null && String(url).trim() !== '') {
                if (!isValidHttps(String(url))) {
                  emit('error', 'Invalid MRAID expand URL: https required', 'expand');
                  return false;
                }
              }
              if (state !== 'default') {
                emit('error', 'MRAID expand only allowed from default state', 'expand');
                return false;
              }
              state = 'expanded';
              emit('stateChange', state);
              emit('sizeChange', expandProps.width || curW, expandProps.height || curH);
              postNative({ action: 'expand', url: url ? String(url).trim() : '' });
              return true;
            },
            useCustomClose: function(flag) {
              customClose = Boolean(flag);
              expandProps.useCustomClose = customClose;
              postNative({ action: 'useCustomClose', useCustom: customClose });
            },
            getExpandProperties: function() {
              return { width: expandProps.width, height: expandProps.height, useCustomClose: customClose, isModal: true };
            },
            setExpandProperties: function(props) {
              if (!props || typeof props !== 'object') return;
              if (typeof props.width === 'number' && props.width > 0) expandProps.width = Math.floor(props.width);
              if (typeof props.height === 'number' && props.height > 0) expandProps.height = Math.floor(props.height);
              if (typeof props.useCustomClose === 'boolean') {
                customClose = props.useCustomClose;
                expandProps.useCustomClose = customClose;
              }
            },
            getCurrentPosition: function() { return { x: 0, y: 0, width: curW, height: curH }; },
            getMaxSize: function() { return { width: curW, height: curH }; },
            getScreenSize: function() { return { width: curW, height: curH }; },
            supports: function(feature) { return feature === 'inlineVideo'; }
          };

          Object.defineProperty(window, 'mraid', { value: Object.freeze(mraid), writable: false, configurable: false });
          window.__adsosMraidHost = Object.freeze({
            setReady: function() {
              if (state === 'loading') {
                state = 'default';
                emit('stateChange', state);
                emit('ready');
              }
            },
            setViewable: function(v) {
              var nv = Boolean(v);
              if (nv !== viewable) {
                viewable = nv;
                emit('viewableChange', viewable);
              }
            },
            setState: function(next) {
              if ((next === 'loading' || next === 'default' || next === 'expanded' || next === 'hidden') && next !== state) {
                state = next;
                emit('stateChange', state);
              }
            },
            setSize: function(w, h) {
              var nw = Math.max(0, Number(w) || 0);
              var nh = Math.max(0, Number(h) || 0);
              if (nw !== curW || nh !== curH) {
                curW = nw;
                curH = nh;
                emit('sizeChange', curW, curH);
              }
            }
          });
          if (document.readyState === 'complete' || document.readyState === 'interactive') {
            setTimeout(function() { window.__adsosMraidHost.setReady(); }, 0);
          } else {
            document.addEventListener('DOMContentLoaded', function() { window.__adsosMraidHost.setReady(); }, { once: true });
          }
        })();
        """
    }

    public static func buildCreativeDocument(
        _ decision: AdsosClient.Decision,
        allowRichMediaMraid: Bool,
        width: Int = 320,
        height: Int = 50
    ) -> CreativeDocument {
        let mraidEnabled = shouldEnableMraid(decision, allowRichMediaMraid: allowRichMediaMraid)
        let csp = mraidEnabled ? mraidCSP : staticCSP
        let bodyHtml = decision.html ?? (decision.imageUrl.map { "<img src=\"\($0)\" style=\"width:100%;height:100%;object-fit:contain;display:block\"/>" } ?? "")
        let bridgeTag = mraidEnabled
            ? "<script>\(buildBridgeScript(placementType: resolvePlacementType(decision), width: width, height: height))</script>"
            : ""
        let doc = """
        <!DOCTYPE html><html><head><meta charset="utf-8">
        <meta http-equiv="Content-Security-Policy" content="\(csp)">
        <style>html,body{margin:0;padding:0;overflow:hidden}</style>\(bridgeTag)</head><body>\(bodyHtml)</body></html>
        """
        return CreativeDocument(html: doc, mraidEnabled: mraidEnabled, csp: csp)
    }
}

#if canImport(UIKit) && canImport(WebKit)
import UIKit
import WebKit

@MainActor
private final class WeakMraidScriptHandler: NSObject, WKScriptMessageHandler {
    weak var owner: AdsosBannerView?
    init(_ owner: AdsosBannerView) { self.owner = owner }
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let body = message.body as? [String: Any] else { return }
        _ = owner?.handleMraidMessage(body)
    }
}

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
    /// Opt-in sandboxed MRAID 3.0 JS bridge toggle.
    /// Even when true (default), JavaScript and MRAID 3.0 are enabled ONLY for rich-media
    /// creatives (`kind` in `html5`, `html5_bundle`, `mraid`). Static banner/image/HTML/text
    /// creatives ALWAYS render scriptless with strict no-script CSP.
    public var allowRichMediaMraid: Bool = true
    public private(set) var mraidEnabledForActiveCreative: Bool = false
    public private(set) var mraidState: String = "loading"
    public private(set) var useCustomClose: Bool = false
    private var lastMraidViewable: Bool?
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
    public var onMraidExpand: ((URL?) -> Void)?
    public var onMraidStateChange: ((String) -> Void)?

    public init(client: AdsosClient, frame: CGRect = .zero) {
        self.client = client
        let config = WKWebViewConfiguration()
        config.allowsInlineMediaPlayback = true
        self.webView = WKWebView(frame: .zero, configuration: config)
        super.init(frame: frame)
        config.userContentController.add(WeakMraidScriptHandler(self), name: "adsosMraid")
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

    public func shouldEnableMraid(_ decision: AdsosClient.Decision) -> Bool {
        return AdsosMraidBridge.shouldEnableMraid(decision, allowRichMediaMraid: allowRichMediaMraid)
    }

    @discardableResult
    public func handleMraidMessage(_ body: [String: Any]) -> Bool {
        guard !passbackActive else { return false }
        let action = (body["action"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        switch action {
        case "open":
            guard let url = AdsosMraidBridge.isValidHttpsURL(body["url"] as? String) else {
                return false
            }
            if let decision = activeDecision {
                let ratio = computeVisibleRatioBps()
                let elapsedMs: Int64 = renderedAt.map { Int64(max(0, Date().timeIntervalSince($0) * 1000.0)) } ?? 0
                let fg = foreground
                Task { [client] in
                    _ = try? await client.trackClick(decision, timeToClickMs: elapsedMs, visibleRatioBps: ratio, pageVisible: fg)
                }
            }
            onOpenURL?(url)
            return true
        case "expand":
            let rawUrl = (body["url"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            var expandURL: URL? = nil
            if !rawUrl.isEmpty {
                guard let valid = AdsosMraidBridge.isValidHttpsURL(rawUrl) else { return false }
                expandURL = valid
            }
            mraidState = "expanded"
            onMraidStateChange?(mraidState)
            onMraidExpand?(expandURL)
            return true
        case "close":
            if mraidState == "expanded" {
                mraidState = "default"
                onMraidStateChange?(mraidState)
                return true
            }
            mraidState = "hidden"
            onMraidStateChange?(mraidState)
            handleCloseTap()
            return true
        case "useCustomClose":
            useCustomClose = (body["useCustom"] as? Bool) ?? false
            return true
        default:
            return false
        }
    }

    private func renderPassbackHTML(_ html: String) {
        mraidEnabledForActiveCreative = false
        lastMraidViewable = nil
        mraidState = "default"
        let safeDoc = """
        <!DOCTYPE html><html><head><meta charset="utf-8">
        <meta http-equiv="Content-Security-Policy" content="\(AdsosMraidBridge.staticCSP)">
        <style>html,body{margin:0;padding:0;overflow:hidden}</style></head><body>\(html)</body></html>
        """
        webView.loadHTMLString(safeDoc, baseURL: nil)
    }

    private func renderDecision(_ decision: AdsosClient.Decision) {
        applyComplianceUI(decision)
        let w = Int(bounds.width > 0 ? bounds.width : 320)
        let h = Int(bounds.height > 0 ? bounds.height : 50)
        let doc = AdsosMraidBridge.buildCreativeDocument(decision, allowRichMediaMraid: allowRichMediaMraid, width: w, height: h)
        mraidEnabledForActiveCreative = doc.mraidEnabled
        lastMraidViewable = nil
        useCustomClose = false
        mraidState = doc.mraidEnabled ? "loading" : "default"
        webView.loadHTMLString(doc.html, baseURL: nil)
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
        if mraidEnabledForActiveCreative {
            mraidState = "default"
            onMraidStateChange?(mraidState)
            webView.evaluateJavaScript("window.__adsosMraidHost && window.__adsosMraidHost.setReady();", completionHandler: nil)
        }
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
            let visibleNow = self.foreground && ratioBps >= 5000
            if self.mraidEnabledForActiveCreative, self.lastMraidViewable != visibleNow {
                self.lastMraidViewable = visibleNow
                self.webView.evaluateJavaScript(
                    "window.__adsosMraidHost && window.__adsosMraidHost.setViewable(\(visibleNow ? "true" : "false"));",
                    completionHandler: nil
                )
            }
            if visibleNow {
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

    public func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, preferences: WKWebpagePreferences, decisionHandler: @escaping (WKNavigationActionPolicy, WKWebpagePreferences) -> Void) {
        preferences.allowsContentJavaScript = mraidEnabledForActiveCreative
        guard navigationAction.navigationType == .linkActivated else {
            decisionHandler(.allow, preferences)
            return
        }
        handleCreativeTap()
        decisionHandler(.cancel, preferences)
    }

    public func destroy() {
        viewabilityTimer?.invalidate()
        viewabilityTimer = nil
        webView.configuration.userContentController.removeScriptMessageHandler(forName: "adsosMraid")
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
