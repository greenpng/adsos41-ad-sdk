import Foundation

/// Cross-platform HTML builder for AdsOS commercial Native Editorial Cards (iOS WebView & visual parity).
public enum AdsosNativeAdHTMLBuilder {
    public static func buildHTML(
        decision: AdsosClient.Decision,
        style: AdsosStyleTokens? = nil,
        locale: String = "en"
    ) -> String {
        let tokens = style ?? AdsosStyleTokens.parse(decision: decision)
        let pack = AdsosClient.complianceI18nLabels[locale] ?? AdsosClient.complianceI18nLabels["en"]!
        let adBadgeRaw = (decision.compliance?.ad_label_text?.isEmpty == false)
            ? decision.compliance!.ad_label_text!
            : (pack["adLabel"] ?? "Ad")
        let adBadge = AdsosStyleTokens.escapeHTML(adBadgeRaw)
        let title = AdsosStyleTokens.escapeHTML((decision.title?.isEmpty == false) ? decision.title! : "Featured Offer")
        let body = AdsosStyleTokens.escapeHTML(decision.body ?? "")
        let sponsor = AdsosStyleTokens.escapeHTML((decision.sponsor?.isEmpty == false) ? decision.sponsor! : "Sponsored")
        let cta = AdsosStyleTokens.escapeHTML((decision.cta?.isEmpty == false) ? decision.cta! : tokens.ctaLabel)
        let promoHtml: String = {
            let trimmed = (decision.promoCode ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            guard !trimmed.isEmpty else { return "" }
            return "<div class=\"adsos-promo\" data-adsos-promo=\"1\">Code: \(AdsosStyleTokens.escapeHTML(trimmed))</div>"
        }()
        let productsHtml: String = {
            guard let items = decision.products, !items.isEmpty else { return "" }
            let cards = items.prefix(4).map { p -> String in
                let pTitle = AdsosStyleTokens.escapeHTML(p.title.isEmpty ? p.skuId : p.title)
                let pPrice = p.price.map { "<span class=\"adsos-p-price\">\(AdsosStyleTokens.escapeHTML($0))</span>" } ?? ""
                let pDisc = p.discountText.map { "<span class=\"adsos-p-disc\">\(AdsosStyleTokens.escapeHTML($0))</span>" } ?? ""
                return "<div class=\"adsos-p-item\" data-sku=\"\(AdsosStyleTokens.escapeHTML(p.skuId))\"><span>\(pTitle)</span>\(pPrice)\(pDisc)</div>"
            }.joined()
            return "<div class=\"adsos-products\" data-adsos-products=\"1\">\(cards)</div>"
        }()
        let safeImg = AdsosMraidBridge.isValidHttpsURL(decision.imageUrl)?.absoluteString ?? ""
        let isWideBannerMedia: Bool = {
            guard let w = decision.width, let h = decision.height, w > 0, h > 0 else { return false }
            return (Double(w) / Double(h)) > 2.2
        }()
        let mediaWrapStyle = isWideBannerMedia ? " style=\"min-height:0;background:transparent\"" : ""
        let mediaImgStyle: String = {
            if isWideBannerMedia, let w = decision.width, let h = decision.height, w > 0, h > 0 {
                return " style=\"width:100%;height:auto;aspect-ratio:\(w)/\(h);object-fit:contain;display:block\""
            }
            return ""
        }()
        let mediaBlock = !safeImg.isEmpty
            ? "<div class=\"adsos-media\"\(mediaWrapStyle)><img src=\"\(AdsosStyleTokens.escapeHTML(safeImg))\" alt=\"\"\(mediaImgStyle)/></div>"
            : "<div class=\"adsos-media adsos-media-placeholder\">\(sponsor)</div>"
        let aiBadge = (decision.compliance?.ai_generated == true)
            ? "<span class=\"adsos-ai\">\(AdsosStyleTokens.escapeHTML(decision.compliance?.ai_disclosure_text ?? (pack["aiLabel"] ?? "AI")))</span>"
            : ""
        let flexDir = (tokens.layout.direction == "row") ? "row" : "column"
        let gapPx = Int(tokens.layout.gapPt.rounded())
        return """
        <!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
        <meta http-equiv="Content-Security-Policy" content="\(AdsosMraidBridge.staticCSP)">
        <style>
        :root{\(tokens.toCssVariables())}
        *{box-sizing:border-box}
        html,body{margin:0;padding:0;background:transparent;font-family:-apple-system,BlinkMacSystemFont,'SF Pro Text',sans-serif;color:var(--adsos-text)}
        .adsos-card{position:relative;display:flex;flex-direction:\(flexDir);gap:\(gapPx)px;background:var(--adsos-bg);border:1px solid var(--adsos-border);border-radius:var(--adsos-radius);padding:var(--adsos-pad);overflow:hidden;box-shadow:0 2px 10px rgba(15,23,42,0.08)}
        .adsos-pill{position:absolute;top:8px;right:8px;z-index:4;display:inline-flex;align-items:center;gap:4px;padding:2px 8px;border-radius:999px;background:var(--adsos-badge-bg);color:var(--adsos-badge-text);font-size:10px;font-weight:600;border:1px solid rgba(255,255,255,0.16)}
        .adsos-ai{margin-left:4px;opacity:0.85;font-weight:500}
        .adsos-media{flex:0 0 auto;border-radius:calc(var(--adsos-radius) - 4px);overflow:hidden;background:linear-gradient(135deg,rgba(37,99,235,0.16),rgba(15,23,42,0.12));min-height:112px;display:flex;align-items:center;justify-content:center}
        .adsos-media img{width:100%;height:140px;object-fit:cover;display:block}
        .adsos-media-placeholder{font-size:12px;font-weight:600;color:var(--adsos-muted);letter-spacing:0.03em}
        .adsos-copy{display:flex;flex-direction:column;gap:6px;min-width:0;flex:1 1 auto}
        .adsos-sponsor{font-size:11px;font-weight:600;color:var(--adsos-muted);text-transform:uppercase;letter-spacing:0.04em}
        .adsos-title{font-size:15px;font-weight:700;line-height:1.3;color:var(--adsos-text);margin:0}
        .adsos-body{font-size:13px;line-height:1.4;color:var(--adsos-muted);margin:0}
        .adsos-cta{align-self:flex-start;margin-top:4px;padding:8px 16px;border-radius:999px;background:var(--adsos-cta-bg);color:var(--adsos-cta-text);font-size:13px;font-weight:600;text-decoration:none;border:0}
        .adsos-promo{align-self:flex-start;padding:3px 10px;border-radius:999px;border:1px solid var(--adsos-accent);color:var(--adsos-accent);font-size:11px;font-weight:700}
        .adsos-products{display:flex;flex-wrap:wrap;gap:6px}.adsos-p-item{padding:4px 8px;border-radius:8px;border:1px solid var(--adsos-border);font-size:11px;display:flex;gap:4px;align-items:center}.adsos-p-price{font-weight:700}.adsos-p-disc{color:var(--adsos-accent);font-weight:700}
        </style></head><body>
        <article class="adsos-card" data-format="native" data-style-schema="\(AdsosStyleTokens.escapeHTML(tokens.schemaVersion))">
          <div class="adsos-pill">\(adBadge) · ⓘ\(aiBadge)</div>
          \(mediaBlock)
          <div class="adsos-copy">
            <div class="adsos-sponsor">\(sponsor)</div>
            <h3 class="adsos-title">\(title)</h3>
            \(body.isEmpty ? "" : "<p class=\"adsos-body\">\(body)</p>")
            \(promoHtml)
            \(productsHtml)
            <span class="adsos-cta">\(cta)</span>
          </div>
        </article></body></html>
        """
    }
}

#if canImport(UIKit)
import UIKit

/// Commercial Apple HIG native editorial ad card for iOS.
/// Supports `adsos.ad-style/v1` L1/L2 style tokens, adaptive Light/Dark mode via `UITraitCollection`,
/// sleek translucent corner AdChoices pill (`Ad · ⓘ`), in-card feedback overlay, and full AdsOS 4.1 lifecycle.
@MainActor
public final class AdsosNativeAdView: UIView {
    private let client: AdsosClient
    private let cardContainer = UIView()
    private let mainStack = UIStackView()
    private let headerRow = UIStackView()
    private let sponsorLabel = UILabel()
    private let mediaImageView = UIImageView()
    private let titleLabel = UILabel()
    private let bodyLabel = UILabel()
    private let promoLabel = UILabel()
    private let productsStack = UIStackView()
    private let footerRow = UIStackView()
    private let ctaButton = UIButton(type: .system)
    private var hiddenAfterClickUntil: Date?

    private let adPillView = UIView()
    private let adPillLabel = UILabel()
    private let closeButton = UIButton(type: .system)
    private let closeVisualBadge = UILabel()

    private let feedbackOverlay = UIView()
    private let feedbackStack = UIStackView()
    private let feedbackConfirmationLabel = UILabel()
    private let feedbackMuteButton = UIButton(type: .system)
    private let feedbackReportButton = UIButton(type: .system)
    private let feedbackWhyButton = UIButton(type: .system)
    private let feedbackDnsButton = UIButton(type: .system)
    private let feedbackCancelButton = UIButton(type: .system)

    private var paddingConstraints: [NSLayoutConstraint] = []
    private var mediaHeightConstraint: NSLayoutConstraint?
    private var pillTrailingToEdge: NSLayoutConstraint?
    private var pillTrailingToClose: NSLayoutConstraint?

    private var activeDecision: AdsosClient.Decision?
    private var activeInput: AdsosClient.AdInput?
    private var rendered = false
    private var renderedAt: Date?
    public private(set) var activeStyleTokens: AdsosStyleTokens = AdsosStyleTokens.defaults()
    public var locale: String = "en"

    public var onFilled: ((AdsosClient.Decision) -> Void)?
    public var onNoFill: (() -> Void)?
    public var onError: ((Error) -> Void)?
    public var onOpenURL: ((URL) -> Void)?
    public var onWhyThisAd: ((URL) -> Void)?
    public var onDoNotSell: ((AdsosClient.Decision) -> Void)?
    public var onReportFeedback: ((AdsosClient.Decision, String, String) -> Void)?
    public var onClose: (() -> Void)?

    public init(client: AdsosClient, frame: CGRect = .zero) {
        self.client = client
        super.init(frame: frame)
        setupHierarchy()
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) is not supported")
    }

    private func setupHierarchy() {
        backgroundColor = .clear

        cardContainer.translatesAutoresizingMaskIntoConstraints = false
        cardContainer.layer.cornerRadius = 12
        cardContainer.layer.borderWidth = 1
        cardContainer.clipsToBounds = true
        addSubview(cardContainer)

        NSLayoutConstraint.activate([
            cardContainer.topAnchor.constraint(equalTo: topAnchor),
            cardContainer.bottomAnchor.constraint(equalTo: bottomAnchor),
            cardContainer.leadingAnchor.constraint(equalTo: leadingAnchor),
            cardContainer.trailingAnchor.constraint(equalTo: trailingAnchor),
        ])

        mainStack.axis = .vertical
        mainStack.spacing = 8
        mainStack.alignment = .fill
        mainStack.distribution = .fill
        mainStack.translatesAutoresizingMaskIntoConstraints = false
        cardContainer.addSubview(mainStack)

        let topC = mainStack.topAnchor.constraint(equalTo: cardContainer.topAnchor, constant: 12)
        let botC = mainStack.bottomAnchor.constraint(lessThanOrEqualTo: cardContainer.bottomAnchor, constant: -12)
        let leadC = mainStack.leadingAnchor.constraint(equalTo: cardContainer.leadingAnchor, constant: 12)
        let trailC = mainStack.trailingAnchor.constraint(equalTo: cardContainer.trailingAnchor, constant: -12)
        paddingConstraints = [topC, botC, leadC, trailC]
        NSLayoutConstraint.activate(paddingConstraints)

        headerRow.axis = .horizontal
        headerRow.alignment = .center
        headerRow.spacing = 6

        sponsorLabel.font = UIFont.systemFont(ofSize: 11, weight: .semibold)
        sponsorLabel.numberOfLines = 1
        sponsorLabel.lineBreakMode = .byTruncatingTail
        headerRow.addArrangedSubview(sponsorLabel)

        mediaImageView.contentMode = .scaleAspectFill
        mediaImageView.clipsToBounds = true
        mediaImageView.layer.cornerRadius = 8
        mediaImageView.backgroundColor = UIColor(red: 0.145, green: 0.388, blue: 0.922, alpha: 0.12)
        mediaImageView.translatesAutoresizingMaskIntoConstraints = false
        let mHeight = mediaImageView.heightAnchor.constraint(equalToConstant: 96)
        mHeight.priority = .defaultHigh
        mediaHeightConstraint = mHeight
        mHeight.isActive = true

        titleLabel.font = UIFont.systemFont(ofSize: 15, weight: .bold)
        titleLabel.numberOfLines = 2
        titleLabel.lineBreakMode = .byTruncatingTail
        titleLabel.setContentCompressionResistancePriority(.required, for: .vertical)

        bodyLabel.font = UIFont.systemFont(ofSize: 13, weight: .regular)
        bodyLabel.numberOfLines = 3
        bodyLabel.lineBreakMode = .byTruncatingTail
        bodyLabel.setContentCompressionResistancePriority(.defaultHigh, for: .vertical)

        promoLabel.font = UIFont.systemFont(ofSize: 11, weight: .bold)
        promoLabel.layer.cornerRadius = 9
        promoLabel.layer.borderWidth = 1
        promoLabel.layer.masksToBounds = true
        promoLabel.isHidden = true

        productsStack.axis = .horizontal
        productsStack.spacing = 6
        productsStack.distribution = .fillEqually
        productsStack.isHidden = true

        footerRow.axis = .horizontal
        footerRow.alignment = .center
        footerRow.distribution = .fill
        let spacer = UIView()
        spacer.setContentHuggingPriority(.defaultLow, for: .horizontal)

        var ctaCfg = UIButton.Configuration.filled()
        ctaCfg.cornerStyle = .capsule
        ctaCfg.contentInsets = NSDirectionalEdgeInsets(top: 7, leading: 16, bottom: 7, trailing: 16)
        ctaCfg.attributedTitle = AttributedString(
            "Learn more",
            attributes: AttributeContainer([.font: UIFont.systemFont(ofSize: 13, weight: .semibold)])
        )
        ctaButton.configuration = ctaCfg
        ctaButton.translatesAutoresizingMaskIntoConstraints = false
        ctaButton.heightAnchor.constraint(greaterThanOrEqualToConstant: 34).isActive = true
        ctaButton.addTarget(self, action: #selector(handleCtaTap), for: .touchUpInside)

        footerRow.addArrangedSubview(ctaButton)
        footerRow.addArrangedSubview(spacer)

        mainStack.addArrangedSubview(headerRow)
        mainStack.addArrangedSubview(mediaImageView)
        mainStack.addArrangedSubview(titleLabel)
        mainStack.addArrangedSubview(bodyLabel)
        mainStack.addArrangedSubview(footerRow)

        let cardTap = UITapGestureRecognizer(target: self, action: #selector(handleCtaTap))
        cardTap.cancelsTouchesInView = false
        mainStack.addGestureRecognizer(cardTap)

        // Sleek translucent floating AdChoices corner pill ("Ad · ⓘ"), hidden until a decision binds.
        adPillView.isHidden = true
        adPillView.translatesAutoresizingMaskIntoConstraints = false
        adPillView.layer.cornerRadius = 9
        adPillView.layer.borderWidth = 0.5
        adPillView.layer.borderColor = UIColor.white.withAlphaComponent(0.18).cgColor
        adPillView.backgroundColor = UIColor(red: 0.059, green: 0.09, blue: 0.165, alpha: 0.70)

        adPillLabel.translatesAutoresizingMaskIntoConstraints = false
        adPillLabel.font = UIFont.systemFont(ofSize: 9.5, weight: .semibold)
        adPillLabel.textColor = UIColor(red: 0.973, green: 0.98, blue: 0.988, alpha: 1.0)
        adPillLabel.text = "Ad · ⓘ"
        adPillView.addSubview(adPillLabel)
        let pillTap = UITapGestureRecognizer(target: self, action: #selector(handlePillTap))
        adPillView.addGestureRecognizer(pillTap)
        cardContainer.addSubview(adPillView)

        closeButton.isHidden = true
        closeButton.backgroundColor = .clear
        closeButton.accessibilityLabel = "Close ad"
        closeButton.translatesAutoresizingMaskIntoConstraints = false
        closeButton.addTarget(self, action: #selector(handleCloseTap), for: .touchUpInside)

        closeVisualBadge.text = "×"
        closeVisualBadge.font = UIFont.systemFont(ofSize: 12, weight: .bold)
        closeVisualBadge.textColor = .white
        closeVisualBadge.textAlignment = .center
        closeVisualBadge.backgroundColor = UIColor(red: 0.059, green: 0.09, blue: 0.165, alpha: 0.75)
        closeVisualBadge.layer.cornerRadius = 10
        closeVisualBadge.layer.masksToBounds = true
        closeVisualBadge.isUserInteractionEnabled = false
        closeVisualBadge.translatesAutoresizingMaskIntoConstraints = false
        closeButton.addSubview(closeVisualBadge)
        cardContainer.addSubview(closeButton)

        let toEdge = adPillView.trailingAnchor.constraint(equalTo: cardContainer.trailingAnchor, constant: -8)
        let toClose = adPillView.trailingAnchor.constraint(equalTo: closeButton.leadingAnchor, constant: -2)
        toClose.isActive = false
        pillTrailingToEdge = toEdge
        pillTrailingToClose = toClose

        NSLayoutConstraint.activate([
            adPillLabel.topAnchor.constraint(equalTo: adPillView.topAnchor, constant: 2),
            adPillLabel.bottomAnchor.constraint(equalTo: adPillView.bottomAnchor, constant: -2),
            adPillLabel.leadingAnchor.constraint(equalTo: adPillView.leadingAnchor, constant: 7),
            adPillLabel.trailingAnchor.constraint(equalTo: adPillView.trailingAnchor, constant: -7),
            adPillView.topAnchor.constraint(equalTo: cardContainer.topAnchor, constant: 8),
            toEdge,
            closeButton.topAnchor.constraint(equalTo: cardContainer.topAnchor, constant: 2),
            closeButton.trailingAnchor.constraint(equalTo: cardContainer.trailingAnchor, constant: -2),
            closeButton.widthAnchor.constraint(equalToConstant: 44),
            closeButton.heightAnchor.constraint(equalToConstant: 44),
            closeVisualBadge.topAnchor.constraint(equalTo: closeButton.topAnchor, constant: 6),
            closeVisualBadge.trailingAnchor.constraint(equalTo: closeButton.trailingAnchor, constant: -6),
            closeVisualBadge.widthAnchor.constraint(equalToConstant: 20),
            closeVisualBadge.heightAnchor.constraint(equalToConstant: 20),
        ])

        setupFeedbackOverlay()
        applyStyleTokens(AdsosStyleTokens.defaults(darkMode: traitCollection.userInterfaceStyle == .dark))
    }

    private func setupFeedbackOverlay() {
        feedbackOverlay.isHidden = true
        feedbackOverlay.backgroundColor = UIColor(red: 0.059, green: 0.09, blue: 0.165, alpha: 0.94)
        feedbackOverlay.translatesAutoresizingMaskIntoConstraints = false

        feedbackStack.axis = .vertical
        feedbackStack.spacing = 8
        feedbackStack.alignment = .center
        feedbackStack.translatesAutoresizingMaskIntoConstraints = false

        configureOverlayButton(feedbackMuteButton, title: "Mute this ad", accent: false)
        feedbackMuteButton.addTarget(self, action: #selector(handleFeedbackMute), for: .touchUpInside)

        configureOverlayButton(feedbackReportButton, title: "Report misleading ad", accent: false)
        feedbackReportButton.addTarget(self, action: #selector(handleFeedbackReport), for: .touchUpInside)

        configureOverlayButton(feedbackWhyButton, title: "Why this ad", accent: true)
        feedbackWhyButton.addTarget(self, action: #selector(handleFeedbackWhy), for: .touchUpInside)

        configureOverlayButton(feedbackDnsButton, title: "Do Not Sell My Info", accent: false)
        feedbackDnsButton.addTarget(self, action: #selector(handleFeedbackDns), for: .touchUpInside)

        configureOverlayButton(feedbackCancelButton, title: "Cancel", accent: false)
        feedbackCancelButton.addTarget(self, action: #selector(handleFeedbackCancel), for: .touchUpInside)

        feedbackStack.addArrangedSubview(feedbackMuteButton)
        feedbackStack.addArrangedSubview(feedbackReportButton)
        feedbackStack.addArrangedSubview(feedbackWhyButton)
        feedbackStack.addArrangedSubview(feedbackDnsButton)
        feedbackStack.addArrangedSubview(feedbackCancelButton)

        feedbackConfirmationLabel.isHidden = true
        feedbackConfirmationLabel.text = "Ad closed · Feedback received ✓"
        feedbackConfirmationLabel.font = UIFont.systemFont(ofSize: 13, weight: .semibold)
        feedbackConfirmationLabel.textColor = .white
        feedbackConfirmationLabel.textAlignment = .center
        feedbackConfirmationLabel.translatesAutoresizingMaskIntoConstraints = false

        feedbackOverlay.addSubview(feedbackStack)
        feedbackOverlay.addSubview(feedbackConfirmationLabel)
        cardContainer.addSubview(feedbackOverlay)

        NSLayoutConstraint.activate([
            feedbackOverlay.topAnchor.constraint(equalTo: cardContainer.topAnchor),
            feedbackOverlay.bottomAnchor.constraint(equalTo: cardContainer.bottomAnchor),
            feedbackOverlay.leadingAnchor.constraint(equalTo: cardContainer.leadingAnchor),
            feedbackOverlay.trailingAnchor.constraint(equalTo: cardContainer.trailingAnchor),
            feedbackStack.centerXAnchor.constraint(equalTo: feedbackOverlay.centerXAnchor),
            feedbackStack.centerYAnchor.constraint(equalTo: feedbackOverlay.centerYAnchor),
            feedbackConfirmationLabel.centerXAnchor.constraint(equalTo: feedbackOverlay.centerXAnchor),
            feedbackConfirmationLabel.centerYAnchor.constraint(equalTo: feedbackOverlay.centerYAnchor),
        ])
    }

    private func configureOverlayButton(_ button: UIButton, title: String, accent: Bool) {
        var cfg = UIButton.Configuration.filled()
        cfg.baseBackgroundColor = UIColor.white.withAlphaComponent(accent ? 0.16 : 0.10)
        cfg.baseForegroundColor = accent
            ? UIColor(red: 0.22, green: 0.74, blue: 0.97, alpha: 1.0)
            : UIColor(red: 0.973, green: 0.98, blue: 0.988, alpha: 1.0)
        cfg.cornerStyle = .capsule
        cfg.contentInsets = NSDirectionalEdgeInsets(top: 6, leading: 14, bottom: 6, trailing: 14)
        cfg.attributedTitle = AttributedString(
            title,
            attributes: AttributeContainer([.font: UIFont.systemFont(ofSize: 12, weight: .semibold)])
        )
        button.configuration = cfg
    }

    public func load(_ input: AdsosClient.AdInput) {
        activeInput = input
        rendered = false
        renderedAt = nil
        adPillView.isHidden = true
        closeButton.isHidden = true
        feedbackOverlay.isHidden = true
        Task { [weak self] in
            guard let self else { return }
            do {
                let result = try await self.client.requestAd(input)
                await MainActor.run {
                    switch result {
                    case .filled(let decision):
                        self.bind(decision)
                        self.onFilled?(decision)
                    case .passback, .noFill:
                        self.activeDecision = nil
                        self.adPillView.isHidden = true
                        self.closeButton.isHidden = true
                        self.onNoFill?()
                    }
                }
            } catch {
                await MainActor.run {
                    self.adPillView.isHidden = true
                    self.closeButton.isHidden = true
                    self.onError?(error)
                }
            }
        }
    }

    public func bind(_ decision: AdsosClient.Decision) {
        activeDecision = decision
        let tokens = AdsosStyleTokens.resolve(for: decision, traitCollection: traitCollection)
        applyStyleTokens(tokens)

        let pack = AdsosClient.complianceI18nLabels[locale] ?? AdsosClient.complianceI18nLabels["en"]!
        let comp = decision.compliance
        let rawLabel = (comp?.ad_label_text ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let badgeBase = !rawLabel.isEmpty ? rawLabel : (pack["adLabel"] ?? "Ad")
        let aiSuffix = (comp?.ai_generated == true) ? " · \(comp?.ai_disclosure_text ?? (pack["aiLabel"] ?? "AI"))" : ""
        adPillLabel.text = "\(badgeBase) · ⓘ\(aiSuffix)"

        sponsorLabel.text = (decision.sponsor?.isEmpty == false) ? decision.sponsor : (pack["adLabel"] ?? "Sponsored")
        titleLabel.text = (decision.title?.isEmpty == false) ? decision.title : "Featured Partner"
        let bodyText = (decision.body ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        bodyLabel.text = bodyText
        bodyLabel.isHidden = bodyText.isEmpty

        let promoText = (decision.promoCode ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        promoLabel.isHidden = promoText.isEmpty
        promoLabel.text = promoText.isEmpty ? nil : "  Code: \(promoText)  "
        promoLabel.textColor = tokens.accentUIColor
        promoLabel.layer.borderColor = tokens.accentUIColor.cgColor
        promoLabel.backgroundColor = tokens.accentUIColor.withAlphaComponent(0.12)

        for v in productsStack.arrangedSubviews {
            productsStack.removeArrangedSubview(v)
            v.removeFromSuperview()
        }
        let prods = decision.products ?? []
        productsStack.isHidden = prods.isEmpty
        for item in prods.prefix(3) {
            let chip = UILabel()
            let pricePart = item.price.map { " · \($0)" } ?? ""
            let discPart = item.discountText.map { " (\($0))" } ?? ""
            chip.text = " \(item.title.isEmpty ? item.skuId : item.title)\(pricePart)\(discPart) "
            chip.font = UIFont.systemFont(ofSize: 10.5, weight: .semibold)
            chip.textColor = tokens.textUIColor
            chip.backgroundColor = tokens.bgUIColor
            chip.layer.cornerRadius = 6
            chip.layer.borderWidth = 1
            chip.layer.borderColor = tokens.borderUIColor.cgColor
            chip.layer.masksToBounds = true
            chip.numberOfLines = 1
            productsStack.addArrangedSubview(chip)
        }

        let ctaTitle = (decision.cta?.isEmpty == false) ? decision.cta! : tokens.ctaLabel
        var cfg = ctaButton.configuration ?? UIButton.Configuration.filled()
        cfg.baseBackgroundColor = tokens.ctaBgUIColor
        cfg.baseForegroundColor = tokens.ctaTextUIColor
        cfg.attributedTitle = AttributedString(
            ctaTitle,
            attributes: AttributeContainer([.font: UIFont.systemFont(ofSize: 13, weight: .semibold)])
        )
        ctaButton.configuration = cfg

        let showClose = (comp?.one_click_close_required == true) || (decision.zoneControls?.closeable == true)
        adPillView.isHidden = false
        closeButton.isHidden = !showClose
        pillTrailingToEdge?.isActive = !showClose
        pillTrailingToClose?.isActive = showClose

        feedbackWhyButton.isHidden = !((comp?.why_this_ad_required == true) && !(comp?.why_this_ad_url ?? "").isEmpty)
        feedbackDnsButton.isHidden = !(comp?.do_not_sell_link == true)
        feedbackOverlay.isHidden = true

        if let dw = decision.width, let dh = decision.height, dw > 0, dh > 0, (Double(dw) / Double(dh)) > 2.2 {
            mediaImageView.contentMode = .scaleAspectFit
            let availW = bounds.width > 24 ? (bounds.width - 24) : 296
            mediaHeightConstraint?.constant = max(48, min(96, (availW * CGFloat(dh) / CGFloat(dw)).rounded()))
        } else {
            mediaImageView.contentMode = .scaleAspectFill
            mediaHeightConstraint?.constant = 96
        }

        if let imgUrl = AdsosMraidBridge.isValidHttpsURL(decision.imageUrl) {
            mediaImageView.isHidden = false
            loadRemoteImage(imgUrl, expectedRequestId: decision.requestId)
        } else {
            mediaImageView.image = nil
            mediaImageView.isHidden = false
        }

        applyBlockOrder(tokens.layout.sanitizedBlockOrder())

        let needsPixelGate = (decision.zoneControls?.appNativeRequireViewport1px == true)
        if !rendered && (!needsPixelGate || window != nil) {
            rendered = true
            renderedAt = Date()
            Task { [client] in
                _ = try? await client.trackImpressionWithAnchor(decision, rendered: true)
            }
        }
    }

    private func applyStyleTokens(_ tokens: AdsosStyleTokens) {
        activeStyleTokens = tokens
        cardContainer.backgroundColor = tokens.bgUIColor
        cardContainer.layer.borderColor = tokens.borderUIColor.cgColor
        cardContainer.layer.cornerRadius = CGFloat(tokens.cornerRadiusPt)
        mainStack.spacing = CGFloat(tokens.layout.gapPt)
        let pad = CGFloat(tokens.paddingPt)
        if paddingConstraints.count == 4 {
            paddingConstraints[0].constant = pad
            paddingConstraints[1].constant = -pad
            paddingConstraints[2].constant = pad
            paddingConstraints[3].constant = -pad
        }
        sponsorLabel.textColor = tokens.mutedTextUIColor
        titleLabel.textColor = tokens.textUIColor
        bodyLabel.textColor = tokens.mutedTextUIColor
        adPillView.backgroundColor = tokens.badgeBgUIColor
        adPillLabel.textColor = tokens.badgeTextUIColor
        mediaImageView.layer.cornerRadius = max(4, CGFloat(tokens.cornerRadiusPt) - 4)
        mediaImageView.backgroundColor = tokens.accentUIColor.withAlphaComponent(0.14)
    }

    private func applyBlockOrder(_ order: [String]) {
        for view in mainStack.arrangedSubviews {
            mainStack.removeArrangedSubview(view)
            view.removeFromSuperview()
        }
        mainStack.addArrangedSubview(headerRow)
        var added = Set<String>()
        for block in order {
            switch block {
            case "media", "image", "video":
                if added.insert("media").inserted { mainStack.addArrangedSubview(mediaImageView) }
            case "title":
                if added.insert("title").inserted { mainStack.addArrangedSubview(titleLabel) }
            case "body", "text":
                if added.insert("body").inserted { mainStack.addArrangedSubview(bodyLabel) }
            case "cta":
                if !promoLabel.isHidden { mainStack.addArrangedSubview(promoLabel) }
                if !productsStack.isHidden { mainStack.addArrangedSubview(productsStack) }
                if added.insert("cta").inserted { mainStack.addArrangedSubview(footerRow) }
            default:
                break
            }
        }
        if !added.contains("title") { mainStack.addArrangedSubview(titleLabel) }
        if !added.contains("body") { mainStack.addArrangedSubview(bodyLabel) }
        if !added.contains("cta") {
            if !promoLabel.isHidden { mainStack.addArrangedSubview(promoLabel) }
            if !productsStack.isHidden { mainStack.addArrangedSubview(productsStack) }
            mainStack.addArrangedSubview(footerRow)
        }
        cardContainer.bringSubviewToFront(adPillView)
        if !closeButton.isHidden {
            cardContainer.bringSubviewToFront(closeButton)
        }
        cardContainer.bringSubviewToFront(feedbackOverlay)
    }

    private func loadRemoteImage(_ url: URL, expectedRequestId: String?) {
        Task { [weak self] in
            let session = AdsosClient.makeDefaultSecureSession(ephemeral: true)
            guard let (data, _) = try? await session.data(from: url),
                  let image = UIImage(data: data) else { return }
            await MainActor.run {
                guard let self, self.activeDecision?.requestId == expectedRequestId else { return }
                let aspect = image.size.width / max(1.0, image.size.height)
                if aspect > 2.2 {
                    self.mediaImageView.contentMode = .scaleAspectFit
                    let availW = self.bounds.width > 24 ? (self.bounds.width - 24) : 296
                    self.mediaHeightConstraint?.constant = max(48, min(120, (availW / aspect).rounded()))
                } else {
                    self.mediaImageView.contentMode = .scaleAspectFill
                }
                self.mediaImageView.image = image
            }
        }
    }

    public func openFeedbackOverlay() {
        feedbackConfirmationLabel.isHidden = true
        feedbackStack.isHidden = false
        feedbackOverlay.isHidden = false
        cardContainer.bringSubviewToFront(feedbackOverlay)
    }

    public func closeFeedbackOverlay() {
        feedbackOverlay.isHidden = true
    }

    @objc private func handlePillTap() {
        if feedbackOverlay.isHidden { openFeedbackOverlay() } else { closeFeedbackOverlay() }
    }

    @objc public func handleCtaTap() {
        guard let decision = activeDecision else { return }
        let elapsedMs: Int64 = renderedAt.map { Int64(max(0, Date().timeIntervalSince($0) * 1000.0)) } ?? 0
        guard let clickPlan = client.resolveDualTrackClick(decision) else { return }
        if clickPlan.shouldPostAsyncClick {
            Task { [client] in
                _ = try? await client.trackClick(decision, timeToClickMs: elapsedMs, visibleRatioBps: 10000, pageVisible: true)
            }
        }
        if let hideSec = decision.hideAfterClickSec, hideSec > 0 {
            hiddenAfterClickUntil = Date().addingTimeInterval(TimeInterval(hideSec))
            isHidden = true
        }
        onOpenURL?(clickPlan.url)
    }

    @objc private func handleFeedbackMute() { submitFeedback(reasonCode: "not_interested", action: "mute") }
    @objc private func handleFeedbackReport() { submitFeedback(reasonCode: "misleading", action: "report") }
    @objc private func handleFeedbackCancel() { closeFeedbackOverlay() }

    @objc private func handleFeedbackWhy() {
        guard let raw = activeDecision?.compliance?.why_this_ad_url,
              let url = URL(string: raw),
              url.scheme?.lowercased() == "https" || url.scheme?.lowercased() == "http" else { return }
        closeFeedbackOverlay()
        onWhyThisAd?(url)
    }

    @objc private func handleFeedbackDns() {
        guard let decision = activeDecision else { return }
        closeFeedbackOverlay()
        onDoNotSell?(decision)
    }

    public func submitFeedback(reasonCode: String, action: String) {
        guard let decision = activeDecision else { return }
        let inp = activeInput
        feedbackStack.isHidden = true
        feedbackConfirmationLabel.isHidden = false
        feedbackOverlay.isHidden = false
        Task { [client] in
            _ = try? await client.reportAdFeedback(
                decision: decision,
                reasonCode: reasonCode,
                action: action,
                siteId: inp?.siteId ?? "",
                zoneId: inp?.zoneId ?? "",
                publisherId: inp?.publisherId ?? ""
            )
        }
        onReportFeedback?(decision, reasonCode, action)
    }

    @objc private func handleCloseTap() {
        isHidden = true
        if let decision = activeDecision, !rendered {
            Task { [client] in
                _ = try? await client.releaseOnNoRender(decision, reason: "user_closed")
            }
        }
        onClose?()
    }

    public var isFeedbackOverlayVisible: Bool { !feedbackOverlay.isHidden }
    public var hasTrackedImpression: Bool { rendered }
    public var isHiddenAfterClick: Bool {
        guard isHidden, let until = hiddenAfterClickUntil else { return false }
        return until > Date()
    }
    public var promoBadgeText: String? { promoLabel.isHidden ? nil : promoLabel.text?.trimmingCharacters(in: .whitespaces) }
    public var renderedProductCount: Int { productsStack.arrangedSubviews.count }
    public var titleFrame: CGRect { convert(titleLabel.bounds, from: titleLabel) }
    public var bodyFrame: CGRect { convert(bodyLabel.bounds, from: bodyLabel) }
    public var ctaFrame: CGRect { convert(ctaButton.bounds, from: ctaButton) }
    public var mediaFrame: CGRect { convert(mediaImageView.bounds, from: mediaImageView) }
    public var adPillFrame: CGRect { convert(adPillView.bounds, from: adPillView) }
    public var closeButtonFrame: CGRect { convert(closeButton.bounds, from: closeButton) }

    public func destroy() {
        if let decision = activeDecision, !rendered {
            Task { [client] in
                _ = try? await client.releaseOnNoRender(decision, reason: "view_destroyed")
            }
        }
        activeDecision = nil
    }
}
#endif
