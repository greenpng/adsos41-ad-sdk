import Foundation

/// Cross-platform HTML builder for AdsOS commercial Interstitial presentations.
public enum AdsosInterstitialHTMLBuilder {
    public static func buildHTML(
        decision: AdsosClient.Decision,
        style: AdsosStyleTokens? = nil,
        locale: String = "en",
        countdownSeconds: Int? = nil
    ) -> String {
        let tokens = style ?? AdsosStyleTokens.parse(decision: decision)
        let countdown = max(0, countdownSeconds ?? decision.zoneControls?.closeDelaySec ?? tokens.countdownSeconds)
        let pack = AdsosClient.complianceI18nLabels[locale] ?? AdsosClient.complianceI18nLabels["en"]!
        let adBadge = AdsosStyleTokens.escapeHTML(
            (decision.compliance?.ad_label_text?.isEmpty == false)
                ? decision.compliance!.ad_label_text!
                : (pack["adLabel"] ?? "Ad")
        )
        let title = AdsosStyleTokens.escapeHTML((decision.title?.isEmpty == false) ? decision.title! : "Sponsored Experience")
        let body = AdsosStyleTokens.escapeHTML(decision.body ?? "Explore this curated offer from our sponsor.")
        let sponsor = AdsosStyleTokens.escapeHTML((decision.sponsor?.isEmpty == false) ? decision.sponsor! : "Sponsor")
        let cta = AdsosStyleTokens.escapeHTML((decision.cta?.isEmpty == false) ? decision.cta! : tokens.ctaLabel)
        let promoHtml: String = {
            let trimmed = (decision.promoCode ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            guard !trimmed.isEmpty else { return "" }
            return "<div class=\"adsos-promo\" data-adsos-promo=\"1\">Code: \(AdsosStyleTokens.escapeHTML(trimmed))</div>"
        }()
        let closeText = countdown > 0 ? "\(countdown)s" : "×"
        let safeImg = AdsosMraidBridge.isValidHttpsURL(decision.imageUrl)?.absoluteString ?? ""
        let heroHtml = !safeImg.isEmpty
            ? "<img class=\"adsos-hero-img\" src=\"\(AdsosStyleTokens.escapeHTML(safeImg))\" alt=\"\"/>"
            : "<div class=\"adsos-hero-fallback\">\(sponsor)</div>"

        return """
        <!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
        <meta http-equiv="Content-Security-Policy" content="\(AdsosMraidBridge.staticCSP)">
        <style>
        :root{\(tokens.toCssVariables())}
        *{box-sizing:border-box}
        html,body{margin:0;padding:0;width:100%;height:100%;background:rgba(2,6,23,0.82);font-family:var(--adsos-font,-apple-system,BlinkMacSystemFont,'SF Pro Display',sans-serif);display:flex;align-items:center;justify-content:center}
        .adsos-stage{position:relative;width:min(360px,92vw);max-height:92vh;overflow-y:auto;border-radius:16px;background:var(--adsos-bg);color:var(--adsos-text);border:1px solid var(--adsos-border);box-shadow:0 24px 64px rgba(0,0,0,0.45)}
        .adsos-topbar{position:absolute;top:12px;left:12px;right:12px;display:flex;align-items:center;justify-content:space-between;z-index:5}
        .adsos-pill{padding:4px 10px;border-radius:999px;background:var(--adsos-badge-bg);color:var(--adsos-badge-text);font-size:11px;font-weight:600;border:1px solid rgba(255,255,255,0.18)}
        .adsos-close{width:44px;height:44px;border-radius:22px;display:flex;align-items:center;justify-content:center;background:rgba(15,23,42,0.78);color:#F8FAFC;font-size:15px;font-weight:700;border:1px solid rgba(255,255,255,0.22)}
        .adsos-hero-img{width:100%;height:240px;object-fit:contain;background:#0F172A;display:block}
        .adsos-hero-fallback{width:100%;height:220px;display:flex;align-items:center;justify-content:center;background:linear-gradient(135deg,#1E3A8A,#0F172A);color:#E2E8F0;font-size:18px;font-weight:700}
        .adsos-endcard{padding:18px;display:flex;flex-direction:column;gap:8px}
        .adsos-sponsor{font-size:11px;font-weight:600;color:var(--adsos-muted);text-transform:uppercase;letter-spacing:0.05em}
        .adsos-title{margin:0;font-size:18px;font-weight:700;line-height:1.25;color:var(--adsos-text)}
        .adsos-body{margin:0;font-size:14px;line-height:1.45;color:var(--adsos-muted)}
        .adsos-cta{margin-top:8px;display:block;text-align:center;padding:12px 18px;border-radius:999px;background:var(--adsos-cta-bg);color:var(--adsos-cta-text);font-size:15px;font-weight:700;text-decoration:none}
        </style></head><body>
        <section class="adsos-stage" data-format="interstitial" data-countdown="\(countdown)">
          <div class="adsos-topbar">
            <span class="adsos-pill">\(adBadge) · ⓘ</span>
            <span class="adsos-close">\(closeText)</span>
          </div>
          \(heroHtml)
          <div class="adsos-endcard">
            <div class="adsos-sponsor">\(sponsor)</div>
            <h2 class="adsos-title">\(title)</h2>
            <p class="adsos-body">\(body)</p>
            \(promoHtml)
            <span class="adsos-cta">\(cta)</span>
          </div>
        </section></body></html>
        """
    }
}

#if canImport(UIKit) && canImport(WebKit)
import UIKit
import WebKit

private final class InterstitialTimerCleanupBox: @unchecked Sendable {
    private let lock = NSLock()
    private var timer: Timer?

    func setTimer(_ newTimer: Timer?) {
        let old: Timer?
        lock.lock()
        old = timer
        timer = newTimer
        lock.unlock()
        old?.invalidate()
    }

    func invalidate() {
        setTimer(nil)
    }
}

/// Full-screen translucent interstitial stage view with `16pt` rounded card, countdown -> `44×44pt` close unlock,
/// and branded End-Card presentation.
@MainActor
public final class AdsosInterstitialOverlayView: UIView {
    private let blurView = UIVisualEffectView(effect: UIBlurEffect(style: .systemUltraThinMaterialDark))
    private let scrimView = UIView()
    private let cardView = UIView()
    private let webView: WKWebView
    private let endCardView = UIView()
    private let endCardScrollView = UIScrollView()
    private let endCardHeroImageView = UIImageView()
    private let endCardSponsorLabel = UILabel()
    private let endCardTitleLabel = UILabel()
    private let endCardBodyLabel = UILabel()
    private let endCardPromoLabel = UILabel()
    private let endCardCtaButton = UIButton(type: .system)
    private let adPillLabel = UILabel()
    private let closeButton = UIButton(type: .system)
    private let feedbackOverlay = UIView()
    private var activeDecisionRef: AdsosClient.Decision?

    public var onCloseTapped: (() -> Void)?
    public var onCtaTapped: (() -> Void)?
    public var onReportFeedback: ((AdsosClient.Decision, String, String) -> Void)?
    public var onWhyThisAd: ((URL) -> Void)?

    public override init(frame: CGRect) {
        let cfg = WKWebViewConfiguration()
        cfg.allowsInlineMediaPlayback = true
        self.webView = WKWebView(frame: .zero, configuration: cfg)
        super.init(frame: frame)
        setupUI()
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) is not supported")
    }

    private func setupUI() {
        blurView.translatesAutoresizingMaskIntoConstraints = false
        addSubview(blurView)

        scrimView.backgroundColor = UIColor(red: 0.008, green: 0.024, blue: 0.09, alpha: 0.72)
        scrimView.translatesAutoresizingMaskIntoConstraints = false
        addSubview(scrimView)

        cardView.layer.cornerRadius = 16
        cardView.layer.borderWidth = 1
        cardView.clipsToBounds = true
        cardView.translatesAutoresizingMaskIntoConstraints = false
        addSubview(cardView)

        webView.scrollView.isScrollEnabled = false
        webView.translatesAutoresizingMaskIntoConstraints = false
        cardView.addSubview(webView)

        endCardView.isHidden = true
        endCardView.translatesAutoresizingMaskIntoConstraints = false
        cardView.addSubview(endCardView)

        endCardScrollView.showsVerticalScrollIndicator = false
        endCardScrollView.translatesAutoresizingMaskIntoConstraints = false
        endCardView.addSubview(endCardScrollView)

        let endStack = UIStackView()
        endStack.axis = .vertical
        endStack.spacing = 10
        endStack.alignment = .fill
        endStack.translatesAutoresizingMaskIntoConstraints = false
        endCardScrollView.addSubview(endStack)

        endCardHeroImageView.contentMode = .scaleAspectFit
        endCardHeroImageView.clipsToBounds = true
        endCardHeroImageView.layer.cornerRadius = 10
        endCardHeroImageView.backgroundColor = UIColor(red: 0.059, green: 0.09, blue: 0.165, alpha: 0.12)
        endCardHeroImageView.isHidden = true
        endCardHeroImageView.translatesAutoresizingMaskIntoConstraints = false
        endCardHeroImageView.heightAnchor.constraint(equalToConstant: 150).isActive = true

        endCardSponsorLabel.font = UIFont.systemFont(ofSize: 11, weight: .semibold)
        endCardTitleLabel.font = UIFont.systemFont(ofSize: 20, weight: .bold)
        endCardTitleLabel.numberOfLines = 2
        endCardBodyLabel.font = UIFont.systemFont(ofSize: 14, weight: .regular)
        endCardBodyLabel.numberOfLines = 4

        endCardPromoLabel.font = UIFont.systemFont(ofSize: 12, weight: .bold)
        endCardPromoLabel.textAlignment = .center
        endCardPromoLabel.layer.cornerRadius = 10
        endCardPromoLabel.layer.borderWidth = 1
        endCardPromoLabel.layer.masksToBounds = true
        endCardPromoLabel.isHidden = true

        var ctaCfg = UIButton.Configuration.filled()
        ctaCfg.cornerStyle = .capsule
        ctaCfg.contentInsets = NSDirectionalEdgeInsets(top: 12, leading: 20, bottom: 12, trailing: 20)
        endCardCtaButton.configuration = ctaCfg
        endCardCtaButton.addTarget(self, action: #selector(handleCtaTap), for: .touchUpInside)

        endStack.addArrangedSubview(endCardHeroImageView)
        endStack.addArrangedSubview(endCardSponsorLabel)
        endStack.addArrangedSubview(endCardTitleLabel)
        endStack.addArrangedSubview(endCardBodyLabel)
        endStack.addArrangedSubview(endCardPromoLabel)
        endStack.addArrangedSubview(endCardCtaButton)

        adPillLabel.font = UIFont.systemFont(ofSize: 10.5, weight: .semibold)
        adPillLabel.textColor = UIColor(red: 0.973, green: 0.98, blue: 0.988, alpha: 1.0)
        adPillLabel.backgroundColor = UIColor(red: 0.059, green: 0.09, blue: 0.165, alpha: 0.72)
        adPillLabel.textAlignment = .center
        adPillLabel.layer.cornerRadius = 11
        adPillLabel.layer.masksToBounds = true
        adPillLabel.isUserInteractionEnabled = true
        adPillLabel.translatesAutoresizingMaskIntoConstraints = false
        adPillLabel.addGestureRecognizer(UITapGestureRecognizer(target: self, action: #selector(handlePillTap)))
        cardView.addSubview(adPillLabel)

        var closeCfg = UIButton.Configuration.filled()
        closeCfg.baseBackgroundColor = UIColor(red: 0.059, green: 0.09, blue: 0.165, alpha: 0.80)
        closeCfg.baseForegroundColor = UIColor(red: 0.973, green: 0.98, blue: 0.988, alpha: 1.0)
        closeCfg.cornerStyle = .capsule
        closeButton.configuration = closeCfg
        closeButton.accessibilityLabel = "Close interstitial ad"
        closeButton.translatesAutoresizingMaskIntoConstraints = false
        closeButton.addTarget(self, action: #selector(handleCloseTap), for: .touchUpInside)
        cardView.addSubview(closeButton)

        feedbackOverlay.isHidden = true
        feedbackOverlay.backgroundColor = UIColor(red: 0.059, green: 0.09, blue: 0.165, alpha: 0.94)
        feedbackOverlay.translatesAutoresizingMaskIntoConstraints = false
        let fbStack = UIStackView()
        fbStack.axis = .vertical
        fbStack.spacing = 10
        fbStack.alignment = .center
        fbStack.translatesAutoresizingMaskIntoConstraints = false
        for (title, sel) in [
            ("Mute this ad", #selector(handleFbMute)),
            ("Report misleading ad", #selector(handleFbReport)),
            ("Why this ad", #selector(handleFbWhy)),
            ("Cancel", #selector(handleFbCancel)),
        ] {
            let b = UIButton(type: .system)
            var bCfg = UIButton.Configuration.filled()
            bCfg.baseBackgroundColor = UIColor.white.withAlphaComponent(0.14)
            bCfg.baseForegroundColor = .white
            bCfg.cornerStyle = .capsule
            bCfg.contentInsets = NSDirectionalEdgeInsets(top: 8, leading: 16, bottom: 8, trailing: 16)
            bCfg.attributedTitle = AttributedString(title, attributes: AttributeContainer([.font: UIFont.systemFont(ofSize: 13, weight: .semibold)]))
            b.configuration = bCfg
            b.addTarget(self, action: sel, for: .touchUpInside)
            fbStack.addArrangedSubview(b)
        }
        feedbackOverlay.addSubview(fbStack)
        cardView.addSubview(feedbackOverlay)

        NSLayoutConstraint.activate([
            blurView.topAnchor.constraint(equalTo: topAnchor),
            blurView.bottomAnchor.constraint(equalTo: bottomAnchor),
            blurView.leadingAnchor.constraint(equalTo: leadingAnchor),
            blurView.trailingAnchor.constraint(equalTo: trailingAnchor),
            scrimView.topAnchor.constraint(equalTo: topAnchor),
            scrimView.bottomAnchor.constraint(equalTo: bottomAnchor),
            scrimView.leadingAnchor.constraint(equalTo: leadingAnchor),
            scrimView.trailingAnchor.constraint(equalTo: trailingAnchor),

            cardView.centerXAnchor.constraint(equalTo: safeAreaLayoutGuide.centerXAnchor),
            cardView.centerYAnchor.constraint(equalTo: safeAreaLayoutGuide.centerYAnchor),
            cardView.widthAnchor.constraint(lessThanOrEqualTo: safeAreaLayoutGuide.widthAnchor, constant: -24),
            cardView.widthAnchor.constraint(equalToConstant: 340).withPriority(.defaultHigh),
            cardView.heightAnchor.constraint(lessThanOrEqualTo: safeAreaLayoutGuide.heightAnchor, constant: -24),
            cardView.heightAnchor.constraint(equalToConstant: 460).withPriority(.defaultHigh),

            webView.topAnchor.constraint(equalTo: cardView.topAnchor),
            webView.bottomAnchor.constraint(equalTo: cardView.bottomAnchor),
            webView.leadingAnchor.constraint(equalTo: cardView.leadingAnchor),
            webView.trailingAnchor.constraint(equalTo: cardView.trailingAnchor),

            endCardView.topAnchor.constraint(equalTo: cardView.topAnchor),
            endCardView.bottomAnchor.constraint(equalTo: cardView.bottomAnchor),
            endCardView.leadingAnchor.constraint(equalTo: cardView.leadingAnchor),
            endCardView.trailingAnchor.constraint(equalTo: cardView.trailingAnchor),

            endCardScrollView.topAnchor.constraint(equalTo: endCardView.topAnchor, constant: 54),
            endCardScrollView.bottomAnchor.constraint(equalTo: endCardView.bottomAnchor, constant: -16),
            endCardScrollView.leadingAnchor.constraint(equalTo: endCardView.leadingAnchor),
            endCardScrollView.trailingAnchor.constraint(equalTo: endCardView.trailingAnchor),

            endStack.topAnchor.constraint(equalTo: endCardScrollView.contentLayoutGuide.topAnchor, constant: 8),
            endStack.bottomAnchor.constraint(equalTo: endCardScrollView.contentLayoutGuide.bottomAnchor, constant: -8),
            endStack.leadingAnchor.constraint(equalTo: endCardScrollView.frameLayoutGuide.leadingAnchor, constant: 20),
            endStack.trailingAnchor.constraint(equalTo: endCardScrollView.frameLayoutGuide.trailingAnchor, constant: -20),

            feedbackOverlay.topAnchor.constraint(equalTo: cardView.topAnchor),
            feedbackOverlay.bottomAnchor.constraint(equalTo: cardView.bottomAnchor),
            feedbackOverlay.leadingAnchor.constraint(equalTo: cardView.leadingAnchor),
            feedbackOverlay.trailingAnchor.constraint(equalTo: cardView.trailingAnchor),
            fbStack.centerXAnchor.constraint(equalTo: feedbackOverlay.centerXAnchor),
            fbStack.centerYAnchor.constraint(equalTo: feedbackOverlay.centerYAnchor),

            adPillLabel.topAnchor.constraint(equalTo: cardView.topAnchor, constant: 12),
            adPillLabel.leadingAnchor.constraint(equalTo: cardView.leadingAnchor, constant: 12),
            adPillLabel.heightAnchor.constraint(equalToConstant: 22),
            adPillLabel.widthAnchor.constraint(greaterThanOrEqualToConstant: 64),

            closeButton.topAnchor.constraint(equalTo: cardView.topAnchor, constant: 10),
            closeButton.trailingAnchor.constraint(equalTo: cardView.trailingAnchor, constant: -10),
            closeButton.widthAnchor.constraint(equalToConstant: 44),
            closeButton.heightAnchor.constraint(equalToConstant: 44),
        ])
    }

    public func configure(decision: AdsosClient.Decision, tokens: AdsosStyleTokens, locale: String, remainingSeconds: Int) {
        activeDecisionRef = decision
        feedbackOverlay.isHidden = true
        let pack = AdsosClient.complianceI18nLabels[locale] ?? AdsosClient.complianceI18nLabels["en"]!
        let adText = (decision.compliance?.ad_label_text?.isEmpty == false) ? decision.compliance!.ad_label_text! : (pack["adLabel"] ?? "Ad")
        adPillLabel.text = "  \(adText) · ⓘ  "
        adPillLabel.backgroundColor = tokens.badgeBgUIColor
        adPillLabel.textColor = tokens.badgeTextUIColor

        cardView.backgroundColor = tokens.bgUIColor
        cardView.layer.borderColor = tokens.borderUIColor.cgColor
        endCardView.backgroundColor = tokens.bgUIColor
        endCardSponsorLabel.textColor = tokens.mutedTextUIColor
        endCardTitleLabel.textColor = tokens.textUIColor
        endCardBodyLabel.textColor = tokens.mutedTextUIColor

        endCardSponsorLabel.text = (decision.sponsor?.isEmpty == false) ? decision.sponsor : (pack["adLabel"] ?? "Sponsored")
        endCardTitleLabel.text = (decision.title?.isEmpty == false) ? decision.title : "Featured Offer"
        endCardBodyLabel.text = (decision.body?.isEmpty == false) ? decision.body : "Tap below to learn more."
        let promoText = (decision.promoCode ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        endCardPromoLabel.isHidden = promoText.isEmpty
        endCardPromoLabel.text = promoText.isEmpty ? nil : "  Code: \(promoText)  "
        endCardPromoLabel.textColor = tokens.accentUIColor
        endCardPromoLabel.layer.borderColor = tokens.accentUIColor.cgColor

        var ctaCfg = endCardCtaButton.configuration ?? UIButton.Configuration.filled()
        ctaCfg.baseBackgroundColor = tokens.ctaBgUIColor
        ctaCfg.baseForegroundColor = tokens.ctaTextUIColor
        ctaCfg.attributedTitle = AttributedString(
            (decision.cta?.isEmpty == false) ? decision.cta! : tokens.ctaLabel,
            attributes: AttributeContainer([.font: UIFont.systemFont(ofSize: 15, weight: .bold)])
        )
        endCardCtaButton.configuration = ctaCfg

        if let heroUrl = AdsosMraidBridge.isValidHttpsURL(decision.imageUrl) {
            endCardHeroImageView.isHidden = false
            let expectedReq = decision.requestId
            Task { [weak self] in
                let session = AdsosClient.makeDefaultSecureSession(ephemeral: true)
                if let (data, _) = try? await session.data(from: heroUrl), let img = UIImage(data: data) {
                    await MainActor.run {
                        guard let self, self.activeDecisionRef?.requestId == expectedReq else { return }
                        self.endCardHeroImageView.image = img
                    }
                }
            }
        } else {
            endCardHeroImageView.image = nil
            endCardHeroImageView.isHidden = true
        }

        let hasCustomHtml = (decision.html?.isEmpty == false)
        let hasVideoStage = AdsosMraidBridge.isValidHttpsURL(decision.videoUrl) != nil
        let useWebStage = hasCustomHtml || hasVideoStage
        if useWebStage {
            let htmlDoc = AdsosMraidBridge.buildCreativeDocument(decision, allowRichMediaMraid: true, width: 340, height: 460).html
            webView.loadHTMLString(htmlDoc, baseURL: nil)
            webView.isHidden = false
            endCardView.isHidden = true
        } else {
            // P0-03: Native image/copy interstitial uses UIKit endCardView directly (0 duplicate WebView chrome & 100% live CTA taps).
            webView.isHidden = true
            endCardView.isHidden = false
        }
        updateCountdown(remainingSeconds: remainingSeconds)
    }

    @objc private func handlePillTap() {
        feedbackOverlay.isHidden = !feedbackOverlay.isHidden
        if !feedbackOverlay.isHidden {
            cardView.bringSubviewToFront(feedbackOverlay)
        }
    }
    @objc private func handleFbMute() {
        feedbackOverlay.isHidden = true
        if let d = activeDecisionRef { onReportFeedback?(d, "not_interested", "mute") }
        onCloseTapped?()
    }
    @objc private func handleFbReport() {
        feedbackOverlay.isHidden = true
        if let d = activeDecisionRef { onReportFeedback?(d, "misleading", "report") }
        onCloseTapped?()
    }
    @objc private func handleFbWhy() {
        feedbackOverlay.isHidden = true
        if let u = AdsosMraidBridge.isValidHttpsURL(activeDecisionRef?.compliance?.why_this_ad_url) {
            onWhyThisAd?(u)
        }
    }
    @objc private func handleFbCancel() { feedbackOverlay.isHidden = true }

    public func updateCountdown(remainingSeconds: Int) {
        var cfg = closeButton.configuration ?? UIButton.Configuration.filled()
        let label = remainingSeconds > 0 ? "\(remainingSeconds)s" : "✕"
        cfg.attributedTitle = AttributedString(
            label,
            attributes: AttributeContainer([.font: UIFont.systemFont(ofSize: remainingSeconds > 0 ? 13 : 16, weight: .bold)])
        )
        closeButton.configuration = cfg
        closeButton.isEnabled = (remainingSeconds <= 0)
    }

    public func showEndCard() {
        webView.isHidden = true
        endCardView.isHidden = false
    }

    public var isEndCardVisible: Bool { !endCardView.isHidden }
    public var closeButtonFrame: CGRect { convert(closeButton.bounds, from: closeButton) }

    @objc private func handleCloseTap() { onCloseTapped?() }
    @objc private func handleCtaTap() { onCtaTapped?() }
}

private extension NSLayoutConstraint {
    func withPriority(_ priority: UILayoutPriority) -> NSLayoutConstraint {
        self.priority = priority
        return self
    }
}

/// Commercial iOS Interstitial Ad controller with countdown unlock (`44×44pt` close), End-Card, and full tracking.
@MainActor
public final class AdsosInterstitialAd {
    private let client: AdsosClient
    private nonisolated let cleanupBox = InterstitialTimerCleanupBox()
    private var decision: AdsosClient.Decision?
    private var overlayView: AdsosInterstitialOverlayView?
    private var shownAt: Date?
    private var rendered = false
    public var locale: String = "en"

    public private(set) var remainingCountdownSeconds: Int = 5
    public private(set) var isShowing: Bool = false
    public var isCloseEnabled: Bool { remainingCountdownSeconds <= 0 }
    public var isEndCardVisible: Bool { overlayView?.isEndCardVisible ?? false }
    public var closeButtonFrame: CGRect { overlayView?.closeButtonFrame ?? .zero }
    public var currentOverlayView: AdsosInterstitialOverlayView? { overlayView }

    public var onLoaded: ((AdsosClient.Decision) -> Void)?
    public var onShown: (() -> Void)?
    public var onClicked: ((URL) -> Void)?
    public var onDismissed: (() -> Void)?
    public var onError: ((Error) -> Void)?

    public init(client: AdsosClient) {
        self.client = client
    }

    public func load(_ input: AdsosClient.AdInput) {
        Task { [weak self] in
            guard let self else { return }
            do {
                let res = try await self.client.requestAd(input)
                await MainActor.run {
                    switch res {
                    case .filled(let dec):
                        self.loadDecision(dec)
                    case .passback, .noFill:
                        self.decision = nil
                    }
                }
            } catch {
                await MainActor.run { self.onError?(error) }
            }
        }
    }

    public func loadDecision(_ decision: AdsosClient.Decision) {
        self.decision = decision
        self.rendered = false
        let tokens = AdsosStyleTokens.parse(decision: decision)
        let hasExplicitDelay = decision.zoneControls?.closeDelaySec != nil || decision.style?.tokens?["countdown_seconds"] != nil || decision.style?.tokens?["countdown_sec"] != nil
        let oneClick = decision.compliance?.one_click_close_required == true
        self.remainingCountdownSeconds = hasExplicitDelay ? tokens.countdownSeconds : (oneClick ? 0 : tokens.countdownSeconds)
        onLoaded?(decision)
    }

    public func show(in hostView: UIView) {
        guard let dec = decision, !isShowing else { return }
        let tokens = AdsosStyleTokens.resolve(for: dec, traitCollection: hostView.traitCollection)
        let hasExplicitDelay = dec.zoneControls?.closeDelaySec != nil || dec.style?.tokens?["countdown_seconds"] != nil || dec.style?.tokens?["countdown_sec"] != nil
        let oneClick = dec.compliance?.one_click_close_required == true
        remainingCountdownSeconds = hasExplicitDelay ? tokens.countdownSeconds : (oneClick ? 0 : tokens.countdownSeconds)

        let stage = AdsosInterstitialOverlayView(frame: hostView.bounds)
        stage.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        stage.configure(decision: dec, tokens: tokens, locale: locale, remainingSeconds: remainingCountdownSeconds)
        stage.onCloseTapped = { [weak self] in self?.attemptClose() }
        stage.onCtaTapped = { [weak self] in self?.handleClick() }
        stage.onReportFeedback = { [weak self] targetDec, reason, action in
            guard let self else { return }
            Task { [client = self.client] in
                _ = try? await client.reportAdFeedback(decision: targetDec, reasonCode: reason, action: action)
            }
            self.dismiss()
        }
        stage.onWhyThisAd = { url in
            UIApplication.shared.open(url, options: [:], completionHandler: nil)
        }

        hostView.addSubview(stage)
        stage.layoutIfNeeded()
        overlayView = stage
        isShowing = true
        shownAt = Date()
        rendered = true

        Task { [client] in
            _ = try? await client.trackImpressionWithAnchor(dec, rendered: true)
        }
        onShown?()

        if remainingCountdownSeconds > 0 {
            let timer = Timer.scheduledTimer(withTimeInterval: 1.0, repeats: true) { [weak self] _ in
                Task { @MainActor [weak self] in
                    self?.tickCountdown()
                }
            }
            cleanupBox.setTimer(timer)
        } else {
            stage.showEndCard()
        }
    }

    public func tickCountdown() {
        guard isShowing else {
            cleanupBox.invalidate()
            return
        }
        if remainingCountdownSeconds > 0 {
            remainingCountdownSeconds -= 1
            overlayView?.updateCountdown(remainingSeconds: remainingCountdownSeconds)
        }
        if remainingCountdownSeconds <= 0 {
            cleanupBox.invalidate()
            overlayView?.showEndCard()
        }
    }

    @discardableResult
    public func attemptClose() -> Bool {
        guard isCloseEnabled else { return false }
        dismiss()
        return true
    }

    private func handleClick() {
        guard let dec = decision else { return }
        let elapsedMs: Int64 = shownAt.map { Int64(max(0, Date().timeIntervalSince($0) * 1000.0)) } ?? 0
        guard let clickPlan = client.resolveDualTrackClick(dec) else { return }
        if clickPlan.shouldPostAsyncClick {
            Task { [client] in
                _ = try? await client.trackClick(dec, timeToClickMs: elapsedMs, visibleRatioBps: 10000, pageVisible: true)
            }
        }
        onClicked?(clickPlan.url)
    }

    public func dismiss() {
        cleanupBox.invalidate()
        overlayView?.removeFromSuperview()
        overlayView = nil
        if let dec = decision, !rendered {
            Task { [client] in
                _ = try? await client.releaseOnNoRender(dec, reason: "user_closed")
            }
        }
        let wasShowing = isShowing
        isShowing = false
        if wasShowing {
            onDismissed?()
        }
    }

    deinit {
        cleanupBox.invalidate()
    }
}
#endif
