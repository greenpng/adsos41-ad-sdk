import Foundation

/// Explicit rewarded ad verification state (`watching -> verifying -> granted | rejected`).
public enum AdsosRewardPhase: String, Equatable {
    case watching
    case verifying
    case granted
    case rejected
}

/// Reward granted upon full rewarded ad completion.
public struct AdsosRewardItem: Equatable {
    public let type: String
    public let amount: Int

    public init(type: String = "coins", amount: Int = 1) {
        self.type = type
        self.amount = amount
    }
}

/// Cross-platform HTML builder for AdsOS commercial Rewarded presentations.
public enum AdsosRewardedHTMLBuilder {
    public static func buildHTML(
        decision: AdsosClient.Decision,
        style: AdsosStyleTokens? = nil,
        locale: String = "en",
        durationSeconds: Int = 15,
        rewardItem: AdsosRewardItem? = nil
    ) -> String {
        let tokens = style ?? AdsosStyleTokens.parse(decision: decision)
        let dur = max(1, durationSeconds)
        let resolvedReward: AdsosRewardItem
        let rewardLabel: String
        if let explicit = rewardItem {
            resolvedReward = explicit
            rewardLabel = (decision.rewardPolicy != nil) ? "+\(explicit.amount) \(explicit.type)" : "Reward"
        } else if let rp = decision.rewardPolicy {
            resolvedReward = AdsosRewardItem(type: rp.rewardItem, amount: rp.rewardAmount)
            rewardLabel = "+\(rp.rewardAmount) \(rp.rewardItem)"
        } else {
            resolvedReward = AdsosRewardItem()
            rewardLabel = "Reward"
        }
        let pack = AdsosClient.complianceI18nLabels[locale] ?? AdsosClient.complianceI18nLabels["en"]!
        let adBadge = AdsosStyleTokens.escapeHTML(
            (decision.compliance?.ad_label_text?.isEmpty == false)
                ? decision.compliance!.ad_label_text!
                : (pack["adLabel"] ?? "Ad")
        )
        let title = AdsosStyleTokens.escapeHTML((decision.title?.isEmpty == false) ? decision.title! : "Rewarded Sponsor")
        let body = AdsosStyleTokens.escapeHTML(decision.body ?? "Complete watching to unlock your reward.")
        let sponsor = AdsosStyleTokens.escapeHTML((decision.sponsor?.isEmpty == false) ? decision.sponsor! : "Sponsor")
        let cta = AdsosStyleTokens.escapeHTML((decision.cta?.isEmpty == false) ? decision.cta! : tokens.ctaLabel)
        let rewardType = AdsosStyleTokens.escapeHTML(resolvedReward.type)
        let escapedRewardLabel = AdsosStyleTokens.escapeHTML(rewardLabel)
        let promoHtml: String = {
            let trimmed = (decision.promoCode ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            guard !trimmed.isEmpty else { return "" }
            return "<div class=\"adsos-promo\" data-adsos-promo=\"1\">Code: \(AdsosStyleTokens.escapeHTML(trimmed))</div>"
        }()

        let safeImg = AdsosMraidBridge.isValidHttpsURL(decision.imageUrl)?.absoluteString ?? ""
        let stageMediaHtml = !safeImg.isEmpty
            ? "<img class=\"adsos-hero-img\" src=\"\(AdsosStyleTokens.escapeHTML(safeImg))\" alt=\"\"/>"
            : "<strong>\(title)</strong>"

        return """
        <!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
        <meta http-equiv="Content-Security-Policy" content="\(AdsosMraidBridge.staticCSP)">
        <style>
        :root{\(tokens.toCssVariables())}
        *{box-sizing:border-box}
        html,body{margin:0;padding:0;width:100%;height:100%;background:#020617;font-family:var(--adsos-font,-apple-system,BlinkMacSystemFont,'SF Pro Display',sans-serif);display:flex;align-items:center;justify-content:center}
        .adsos-stage{position:relative;width:min(360px,92vw);max-height:92vh;overflow-y:auto;border-radius:16px;background:var(--adsos-bg);color:var(--adsos-text);border:1px solid var(--adsos-border);box-shadow:0 24px 64px rgba(0,0,0,0.55)}
        .adsos-topbar{position:absolute;top:12px;left:12px;right:12px;display:flex;align-items:center;justify-content:space-between;gap:8px;z-index:5}
        .adsos-capsule{max-width:196px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;padding:6px 12px;border-radius:999px;background:rgba(15,23,42,0.84);color:#F8FAFC;font-size:11.5px;font-weight:700;border:1px solid rgba(255,255,255,0.20)}
        .adsos-controls{display:flex;align-items:center;gap:6px;flex:0 0 auto}
        .adsos-circle{width:44px;height:44px;border-radius:22px;display:flex;align-items:center;justify-content:center;background:rgba(15,23,42,0.82);color:#F8FAFC;font-size:15px;font-weight:700;border:1px solid rgba(255,255,255,0.22)}
        .adsos-video-stage{height:240px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;background:linear-gradient(135deg,#0F172A,#1E293B);color:#F8FAFC;padding:56px 16px 16px;text-align:center}
        .adsos-hero-img{width:100%;max-height:164px;object-fit:contain;border-radius:10px;display:block}
        .adsos-ad-tag{font-size:10px;font-weight:700;padding:2px 8px;border-radius:999px;background:var(--adsos-badge-bg);color:var(--adsos-badge-text)}
        .adsos-endcard{padding:18px;display:flex;flex-direction:column;gap:8px}
        .adsos-sponsor{font-size:11px;font-weight:600;color:var(--adsos-muted);text-transform:uppercase;letter-spacing:0.05em}
        .adsos-title{margin:0;font-size:18px;font-weight:700;color:var(--adsos-text)}
        .adsos-body{margin:0;font-size:13.5px;line-height:1.45;color:var(--adsos-muted)}
        .adsos-cta{margin-top:8px;display:block;text-align:center;padding:12px 18px;border-radius:999px;background:var(--adsos-cta-bg);color:var(--adsos-cta-text);font-size:15px;font-weight:700}
        </style></head><body>
        <section class="adsos-stage" data-format="rewarded" data-duration="\(dur)" data-reward-type="\(rewardType)" data-reward-amount="\(resolvedReward.amount)">
          <div class="adsos-topbar">
            <span class="adsos-capsule">Watch \(dur)s for \(escapedRewardLabel)</span>
            <div class="adsos-controls">
              <span class="adsos-circle">🔊</span>
              <span class="adsos-circle">✕</span>
            </div>
          </div>
          <div class="adsos-video-stage">
            <span class="adsos-ad-tag">\(adBadge) · ⓘ</span>
            \(stageMediaHtml)
          </div>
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
#if canImport(AVFoundation)
import AVFoundation
#endif

private final class RewardedTimerCleanupBox: @unchecked Sendable {
    private let lock = NSLock()
    private var timer: Timer?
    private var observers: [NSObjectProtocol] = []

    func setTimer(_ newTimer: Timer?) {
        let old: Timer?
        lock.lock()
        old = timer
        timer = newTimer
        lock.unlock()
        old?.invalidate()
    }

    func setObservers(_ newObservers: [NSObjectProtocol]) {
        let old: [NSObjectProtocol]
        lock.lock()
        old = observers
        observers = newObservers
        lock.unlock()
        for obs in old {
            NotificationCenter.default.removeObserver(obs)
        }
    }

    func invalidate() {
        setTimer(nil)
        setObservers([])
    }
}

/// Full-screen rewarded overlay with dynamic top-left reward capsule ("Watch Xs for Reward" -> golden "Reward Unlocked ✓"),
/// circular mute toggle, `44×44pt` close button, and branded post-play End-Card.
@MainActor
public final class AdsosRewardedOverlayView: UIView {
    private let scrimView = UIView()
    private let stageView = UIView()
    private let videoStageView = UIView()
    private let heroImageView = UIImageView()
    private let videoPlaceholderLabel = UILabel()
    private let rewardCapsuleLabel = UILabel()
    private let adPillLabel = UILabel()
    private let muteButton = UIButton(type: .system)
    private let closeButton = UIButton(type: .system)
    private let progressTrack = UIView()
    private let progressFill = UIView()
    private var progressFillWidthConstraint: NSLayoutConstraint?

    private let endCardView = UIView()
    private let endCardScrollView = UIScrollView()
    private let endCardBadgeLabel = UILabel()
    private let endCardSponsorLabel = UILabel()
    private let endCardTitleLabel = UILabel()
    private let endCardBodyLabel = UILabel()
    private let endCardPromoLabel = UILabel()
    private let endCardCtaButton = UIButton(type: .system)
    private let feedbackOverlay = UIView()
    private var activeDecisionRef: AdsosClient.Decision?
    private var rewardTargetLabel: String = "Reward"

    #if canImport(AVFoundation)
    private var player: AVPlayer?
    private var playerLayer: AVPlayerLayer?
    private var playerItemStatusObs: NSKeyValueObservation?
    #endif

    public var onMuteToggle: (() -> Void)?
    public var onCloseTapped: (() -> Void)?
    public var onCtaTapped: (() -> Void)?
    public var onMediaLoadFailed: (() -> Void)?
    public var onReportFeedback: ((AdsosClient.Decision, String, String) -> Void)?
    public var onWhyThisAd: ((URL) -> Void)?

    public override init(frame: CGRect) {
        super.init(frame: frame)
        setupUI()
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) is not supported")
    }

    private func setupUI() {
        scrimView.backgroundColor = UIColor(red: 0.008, green: 0.024, blue: 0.09, alpha: 0.90)
        scrimView.translatesAutoresizingMaskIntoConstraints = false
        addSubview(scrimView)

        stageView.layer.cornerRadius = 16
        stageView.layer.borderWidth = 1
        stageView.clipsToBounds = true
        stageView.translatesAutoresizingMaskIntoConstraints = false
        addSubview(stageView)

        videoStageView.backgroundColor = UIColor(red: 0.059, green: 0.09, blue: 0.165, alpha: 1.0)
        videoStageView.translatesAutoresizingMaskIntoConstraints = false
        stageView.addSubview(videoStageView)

        heroImageView.contentMode = .scaleAspectFit
        heroImageView.clipsToBounds = true
        heroImageView.isHidden = true
        heroImageView.translatesAutoresizingMaskIntoConstraints = false
        videoStageView.addSubview(heroImageView)

        videoPlaceholderLabel.font = UIFont.systemFont(ofSize: 16, weight: .bold)
        videoPlaceholderLabel.textColor = UIColor(red: 0.973, green: 0.98, blue: 0.988, alpha: 1.0)
        videoPlaceholderLabel.textAlignment = .center
        videoPlaceholderLabel.numberOfLines = 2
        videoPlaceholderLabel.translatesAutoresizingMaskIntoConstraints = false
        videoStageView.addSubview(videoPlaceholderLabel)

        progressTrack.backgroundColor = UIColor.white.withAlphaComponent(0.18)
        progressTrack.translatesAutoresizingMaskIntoConstraints = false
        videoStageView.addSubview(progressTrack)

        progressFill.backgroundColor = UIColor(red: 0.016, green: 0.471, blue: 0.341, alpha: 1.0)
        progressFill.translatesAutoresizingMaskIntoConstraints = false
        progressTrack.addSubview(progressFill)

        endCardView.isHidden = true
        endCardView.translatesAutoresizingMaskIntoConstraints = false
        stageView.addSubview(endCardView)

        endCardScrollView.showsVerticalScrollIndicator = false
        endCardScrollView.translatesAutoresizingMaskIntoConstraints = false
        endCardView.addSubview(endCardScrollView)

        let endStack = UIStackView()
        endStack.axis = .vertical
        endStack.spacing = 10
        endStack.alignment = .fill
        endStack.translatesAutoresizingMaskIntoConstraints = false
        endCardScrollView.addSubview(endStack)

        endCardBadgeLabel.font = UIFont.systemFont(ofSize: 12, weight: .bold)
        endCardBadgeLabel.textColor = .white
        endCardBadgeLabel.backgroundColor = UIColor(red: 0.016, green: 0.471, blue: 0.341, alpha: 1.0)
        endCardBadgeLabel.textAlignment = .center
        endCardBadgeLabel.layer.cornerRadius = 12
        endCardBadgeLabel.layer.masksToBounds = true
        endCardBadgeLabel.text = "  Reward Unlocked ✓  "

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

        endStack.addArrangedSubview(endCardBadgeLabel)
        endStack.addArrangedSubview(endCardSponsorLabel)
        endStack.addArrangedSubview(endCardTitleLabel)
        endStack.addArrangedSubview(endCardBodyLabel)
        endStack.addArrangedSubview(endCardPromoLabel)
        endStack.addArrangedSubview(endCardCtaButton)

        rewardCapsuleLabel.font = UIFont.systemFont(ofSize: 11.5, weight: .bold)
        rewardCapsuleLabel.textColor = UIColor(red: 0.973, green: 0.98, blue: 0.988, alpha: 1.0)
        rewardCapsuleLabel.backgroundColor = UIColor(red: 0.059, green: 0.09, blue: 0.165, alpha: 0.84)
        rewardCapsuleLabel.textAlignment = .center
        rewardCapsuleLabel.layer.cornerRadius = 14
        rewardCapsuleLabel.layer.masksToBounds = true
        rewardCapsuleLabel.layer.borderWidth = 1
        rewardCapsuleLabel.layer.borderColor = UIColor.white.withAlphaComponent(0.20).cgColor
        rewardCapsuleLabel.translatesAutoresizingMaskIntoConstraints = false
        stageView.addSubview(rewardCapsuleLabel)

        adPillLabel.font = UIFont.systemFont(ofSize: 10, weight: .semibold)
        adPillLabel.textColor = UIColor(red: 0.973, green: 0.98, blue: 0.988, alpha: 1.0)
        adPillLabel.backgroundColor = UIColor(red: 0.059, green: 0.09, blue: 0.165, alpha: 0.72)
        adPillLabel.textAlignment = .center
        adPillLabel.layer.cornerRadius = 9
        adPillLabel.layer.masksToBounds = true
        adPillLabel.isUserInteractionEnabled = true
        adPillLabel.translatesAutoresizingMaskIntoConstraints = false
        adPillLabel.addGestureRecognizer(UITapGestureRecognizer(target: self, action: #selector(handlePillTap)))
        stageView.addSubview(adPillLabel)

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
        stageView.addSubview(feedbackOverlay)

        var muteCfg = UIButton.Configuration.filled()
        muteCfg.baseBackgroundColor = UIColor(red: 0.059, green: 0.09, blue: 0.165, alpha: 0.80)
        muteCfg.baseForegroundColor = .white
        muteCfg.cornerStyle = .capsule
        muteCfg.attributedTitle = AttributedString("🔊", attributes: AttributeContainer([.font: UIFont.systemFont(ofSize: 15)]))
        muteButton.configuration = muteCfg
        muteButton.accessibilityLabel = "Toggle audio mute"
        muteButton.translatesAutoresizingMaskIntoConstraints = false
        muteButton.addTarget(self, action: #selector(handleMuteTap), for: .touchUpInside)
        stageView.addSubview(muteButton)

        var closeCfg = UIButton.Configuration.filled()
        closeCfg.baseBackgroundColor = UIColor(red: 0.059, green: 0.09, blue: 0.165, alpha: 0.80)
        closeCfg.baseForegroundColor = .white
        closeCfg.cornerStyle = .capsule
        closeCfg.attributedTitle = AttributedString("✕", attributes: AttributeContainer([.font: UIFont.systemFont(ofSize: 16, weight: .bold)]))
        closeButton.configuration = closeCfg
        closeButton.accessibilityLabel = "Close rewarded ad"
        closeButton.translatesAutoresizingMaskIntoConstraints = false
        closeButton.addTarget(self, action: #selector(handleCloseTap), for: .touchUpInside)
        stageView.addSubview(closeButton)

        let stageW = stageView.widthAnchor.constraint(equalToConstant: 344)
        stageW.priority = .defaultHigh
        let stageH = stageView.heightAnchor.constraint(equalToConstant: 480)
        stageH.priority = .defaultHigh

        let fillW = progressFill.widthAnchor.constraint(equalTo: progressTrack.widthAnchor, multiplier: 0.001)
        progressFillWidthConstraint = fillW

        NSLayoutConstraint.activate([
            scrimView.topAnchor.constraint(equalTo: topAnchor),
            scrimView.bottomAnchor.constraint(equalTo: bottomAnchor),
            scrimView.leadingAnchor.constraint(equalTo: leadingAnchor),
            scrimView.trailingAnchor.constraint(equalTo: trailingAnchor),

            stageView.centerXAnchor.constraint(equalTo: safeAreaLayoutGuide.centerXAnchor),
            stageView.centerYAnchor.constraint(equalTo: safeAreaLayoutGuide.centerYAnchor),
            stageView.widthAnchor.constraint(lessThanOrEqualTo: safeAreaLayoutGuide.widthAnchor, constant: -24),
            stageView.heightAnchor.constraint(lessThanOrEqualTo: safeAreaLayoutGuide.heightAnchor, constant: -24),
            stageW,
            stageH,

            videoStageView.topAnchor.constraint(equalTo: stageView.topAnchor),
            videoStageView.bottomAnchor.constraint(equalTo: stageView.bottomAnchor),
            videoStageView.leadingAnchor.constraint(equalTo: stageView.leadingAnchor),
            videoStageView.trailingAnchor.constraint(equalTo: stageView.trailingAnchor),

            heroImageView.topAnchor.constraint(equalTo: videoStageView.topAnchor, constant: 60),
            heroImageView.bottomAnchor.constraint(equalTo: progressTrack.topAnchor, constant: -36),
            heroImageView.leadingAnchor.constraint(equalTo: videoStageView.leadingAnchor, constant: 12),
            heroImageView.trailingAnchor.constraint(equalTo: videoStageView.trailingAnchor, constant: -12),

            videoPlaceholderLabel.centerXAnchor.constraint(equalTo: videoStageView.centerXAnchor),
            videoPlaceholderLabel.centerYAnchor.constraint(equalTo: videoStageView.centerYAnchor),
            videoPlaceholderLabel.leadingAnchor.constraint(greaterThanOrEqualTo: videoStageView.leadingAnchor, constant: 20),
            videoPlaceholderLabel.trailingAnchor.constraint(lessThanOrEqualTo: videoStageView.trailingAnchor, constant: -20),

            progressTrack.leadingAnchor.constraint(equalTo: videoStageView.leadingAnchor),
            progressTrack.trailingAnchor.constraint(equalTo: videoStageView.trailingAnchor),
            progressTrack.bottomAnchor.constraint(equalTo: videoStageView.bottomAnchor),
            progressTrack.heightAnchor.constraint(equalToConstant: 4),

            progressFill.leadingAnchor.constraint(equalTo: progressTrack.leadingAnchor),
            progressFill.topAnchor.constraint(equalTo: progressTrack.topAnchor),
            progressFill.bottomAnchor.constraint(equalTo: progressTrack.bottomAnchor),
            fillW,

            endCardView.topAnchor.constraint(equalTo: stageView.topAnchor),
            endCardView.bottomAnchor.constraint(equalTo: stageView.bottomAnchor),
            endCardView.leadingAnchor.constraint(equalTo: stageView.leadingAnchor),
            endCardView.trailingAnchor.constraint(equalTo: stageView.trailingAnchor),

            endCardScrollView.topAnchor.constraint(equalTo: endCardView.topAnchor, constant: 56),
            endCardScrollView.bottomAnchor.constraint(equalTo: endCardView.bottomAnchor, constant: -36),
            endCardScrollView.leadingAnchor.constraint(equalTo: endCardView.leadingAnchor),
            endCardScrollView.trailingAnchor.constraint(equalTo: endCardView.trailingAnchor),

            endStack.topAnchor.constraint(equalTo: endCardScrollView.contentLayoutGuide.topAnchor, constant: 8),
            endStack.bottomAnchor.constraint(equalTo: endCardScrollView.contentLayoutGuide.bottomAnchor, constant: -8),
            endStack.leadingAnchor.constraint(equalTo: endCardScrollView.frameLayoutGuide.leadingAnchor, constant: 20),
            endStack.trailingAnchor.constraint(equalTo: endCardScrollView.frameLayoutGuide.trailingAnchor, constant: -20),
            endCardBadgeLabel.heightAnchor.constraint(equalToConstant: 26),

            feedbackOverlay.topAnchor.constraint(equalTo: stageView.topAnchor),
            feedbackOverlay.bottomAnchor.constraint(equalTo: stageView.bottomAnchor),
            feedbackOverlay.leadingAnchor.constraint(equalTo: stageView.leadingAnchor),
            feedbackOverlay.trailingAnchor.constraint(equalTo: stageView.trailingAnchor),
            fbStack.centerXAnchor.constraint(equalTo: feedbackOverlay.centerXAnchor),
            fbStack.centerYAnchor.constraint(equalTo: feedbackOverlay.centerYAnchor),

            rewardCapsuleLabel.topAnchor.constraint(equalTo: stageView.topAnchor, constant: 12),
            rewardCapsuleLabel.leadingAnchor.constraint(equalTo: stageView.leadingAnchor, constant: 12),
            rewardCapsuleLabel.trailingAnchor.constraint(lessThanOrEqualTo: muteButton.leadingAnchor, constant: -8),
            rewardCapsuleLabel.heightAnchor.constraint(equalToConstant: 28),

            adPillLabel.bottomAnchor.constraint(equalTo: stageView.bottomAnchor, constant: -14),
            adPillLabel.leadingAnchor.constraint(equalTo: stageView.leadingAnchor, constant: 12),
            adPillLabel.heightAnchor.constraint(equalToConstant: 20),
            adPillLabel.widthAnchor.constraint(greaterThanOrEqualToConstant: 56),

            closeButton.topAnchor.constraint(equalTo: stageView.topAnchor, constant: 10),
            closeButton.trailingAnchor.constraint(equalTo: stageView.trailingAnchor, constant: -10),
            closeButton.widthAnchor.constraint(equalToConstant: 44),
            closeButton.heightAnchor.constraint(equalToConstant: 44),

            muteButton.topAnchor.constraint(equalTo: stageView.topAnchor, constant: 10),
            muteButton.trailingAnchor.constraint(equalTo: closeButton.leadingAnchor, constant: -6),
            muteButton.widthAnchor.constraint(equalToConstant: 44),
            muteButton.heightAnchor.constraint(equalToConstant: 44),
        ])
    }

    public override func layoutSubviews() {
        super.layoutSubviews()
        #if canImport(AVFoundation)
        playerLayer?.frame = videoStageView.bounds
        #endif
    }

    public func configure(decision: AdsosClient.Decision, tokens: AdsosStyleTokens, locale: String, remainingSeconds: Int, totalSeconds: Int, muted: Bool, rewardLabel: String = "Reward") {
        activeDecisionRef = decision
        feedbackOverlay.isHidden = true
        self.rewardTargetLabel = rewardLabel
        endCardBadgeLabel.text = "  \(rewardLabel) Unlocked ✓  "
        let pack = AdsosClient.complianceI18nLabels[locale] ?? AdsosClient.complianceI18nLabels["en"]!
        let adText = (decision.compliance?.ad_label_text?.isEmpty == false) ? decision.compliance!.ad_label_text! : (pack["adLabel"] ?? "Ad")
        adPillLabel.text = "  \(adText) · ⓘ  "
        adPillLabel.backgroundColor = tokens.badgeBgUIColor
        adPillLabel.textColor = tokens.badgeTextUIColor

        stageView.backgroundColor = tokens.bgUIColor
        stageView.layer.borderColor = tokens.borderUIColor.cgColor
        endCardView.backgroundColor = tokens.bgUIColor
        endCardSponsorLabel.textColor = tokens.mutedTextUIColor
        endCardTitleLabel.textColor = tokens.textUIColor
        endCardBodyLabel.textColor = tokens.mutedTextUIColor

        videoPlaceholderLabel.text = (decision.title?.isEmpty == false) ? decision.title : "Rewarded Video"
        endCardSponsorLabel.text = (decision.sponsor?.isEmpty == false) ? decision.sponsor : (pack["adLabel"] ?? "Sponsored")
        endCardTitleLabel.text = (decision.title?.isEmpty == false) ? decision.title : "Reward Unlocked"
        endCardBodyLabel.text = (decision.body?.isEmpty == false) ? decision.body : "Explore our sponsor to continue."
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

        #if canImport(AVFoundation)
        playerItemStatusObs?.invalidate()
        playerItemStatusObs = nil
        playerLayer?.removeFromSuperlayer()
        player?.pause()
        player = nil
        playerLayer = nil
        if let vUrl = AdsosMraidBridge.isValidHttpsURL(decision.videoUrl) {
            let item = AVPlayerItem(url: vUrl)
            let avp = AVPlayer(playerItem: item)
            avp.isMuted = muted
            let layer = AVPlayerLayer(player: avp)
            layer.videoGravity = .resizeAspect
            layer.frame = videoStageView.bounds
            videoStageView.layer.insertSublayer(layer, at: 0)
            player = avp
            playerLayer = layer
            playerItemStatusObs = item.observe(\.status, options: [.new]) { [weak self] observed, _ in
                if observed.status == .failed {
                    Task { @MainActor [weak self] in
                        self?.onMediaLoadFailed?()
                    }
                }
            }
            heroImageView.isHidden = true
            videoPlaceholderLabel.isHidden = true
            avp.play()
        } else if let imgUrl = AdsosMraidBridge.isValidHttpsURL(decision.imageUrl) {
            heroImageView.isHidden = false
            videoPlaceholderLabel.isHidden = true
            let expectedReq = decision.requestId
            Task { [weak self] in
                let session = AdsosClient.makeDefaultSecureSession(ephemeral: true)
                guard let (data, _) = try? await session.data(from: imgUrl), let img = UIImage(data: data) else {
                    await MainActor.run {
                        guard let self, self.activeDecisionRef?.requestId == expectedReq else { return }
                        self.onMediaLoadFailed?()
                    }
                    return
                }
                await MainActor.run {
                    guard let self, self.activeDecisionRef?.requestId == expectedReq else { return }
                    self.heroImageView.image = img
                }
            }
        } else {
            heroImageView.isHidden = true
            videoPlaceholderLabel.isHidden = false
        }
        #endif

        endCardView.isHidden = true
        updateMuteState(muted)
        updateRewardState(remainingSeconds: remainingSeconds, totalSeconds: totalSeconds, unlocked: remainingSeconds <= 0)
    }

    public func updateMuteState(_ muted: Bool) {
        #if canImport(AVFoundation)
        player?.isMuted = muted
        #endif
        var cfg = muteButton.configuration ?? UIButton.Configuration.filled()
        cfg.attributedTitle = AttributedString(
            muted ? "🔇" : "🔊",
            attributes: AttributeContainer([.font: UIFont.systemFont(ofSize: 15)])
        )
        muteButton.configuration = cfg
    }

    public func updateRewardState(remainingSeconds: Int, totalSeconds: Int, unlocked: Bool, phase: AdsosRewardPhase? = nil) {
        let resolvedPhase: AdsosRewardPhase = phase ?? (unlocked ? .granted : .watching)
        if resolvedPhase == .verifying {
            rewardCapsuleLabel.text = "  Verifying \(rewardTargetLabel)…  "
            rewardCapsuleLabel.backgroundColor = UIColor(red: 0.059, green: 0.09, blue: 0.165, alpha: 0.88)
            rewardCapsuleLabel.textColor = UIColor(red: 0.973, green: 0.98, blue: 0.988, alpha: 1.0)
            rewardCapsuleLabel.layer.borderColor = UIColor.white.withAlphaComponent(0.24).cgColor
        } else if resolvedPhase == .rejected {
            rewardCapsuleLabel.text = "  \(rewardTargetLabel) Unavailable  "
            rewardCapsuleLabel.backgroundColor = UIColor(red: 0.863, green: 0.149, blue: 0.149, alpha: 0.96)
            rewardCapsuleLabel.textColor = .white
            rewardCapsuleLabel.layer.borderColor = UIColor.white.withAlphaComponent(0.28).cgColor
            #if canImport(AVFoundation)
            player?.pause()
            #endif
        } else if resolvedPhase == .granted || unlocked {
            rewardCapsuleLabel.text = "  \(rewardTargetLabel) Unlocked ✓  "
            rewardCapsuleLabel.backgroundColor = UIColor(red: 0.016, green: 0.471, blue: 0.341, alpha: 0.96)
            rewardCapsuleLabel.textColor = .white
            rewardCapsuleLabel.layer.borderColor = UIColor.white.withAlphaComponent(0.28).cgColor
            endCardView.isHidden = false
            #if canImport(AVFoundation)
            player?.pause()
            #endif
        } else {
            rewardCapsuleLabel.text = "  Watch \(remainingSeconds)s for \(rewardTargetLabel)  "
            rewardCapsuleLabel.backgroundColor = UIColor(red: 0.059, green: 0.09, blue: 0.165, alpha: 0.84)
            rewardCapsuleLabel.textColor = UIColor(red: 0.973, green: 0.98, blue: 0.988, alpha: 1.0)
            rewardCapsuleLabel.layer.borderColor = UIColor.white.withAlphaComponent(0.20).cgColor
        }
        let denom = max(1, totalSeconds)
        let frac = max(0.001, min(1.0, CGFloat(denom - max(0, remainingSeconds)) / CGFloat(denom)))
        progressFillWidthConstraint?.isActive = false
        let next = progressFill.widthAnchor.constraint(equalTo: progressTrack.widthAnchor, multiplier: frac)
        next.isActive = true
        progressFillWidthConstraint = next
    }

    public func stopPlayback() {
        #if canImport(AVFoundation)
        playerItemStatusObs?.invalidate()
        playerItemStatusObs = nil
        player?.pause()
        playerLayer?.removeFromSuperlayer()
        player = nil
        playerLayer = nil
        #endif
    }

    public var rewardCapsuleText: String { (rewardCapsuleLabel.text ?? "").trimmingCharacters(in: .whitespaces) }
    public var isEndCardVisible: Bool { !endCardView.isHidden }
    public var closeButtonFrame: CGRect { convert(closeButton.bounds, from: closeButton) }
    public var muteButtonFrame: CGRect { convert(muteButton.bounds, from: muteButton) }

    @objc private func handleMuteTap() { onMuteToggle?() }
    @objc private func handleCloseTap() { onCloseTapped?() }
    @objc private func handleCtaTap() { onCtaTapped?() }
    @objc private func handlePillTap() {
        feedbackOverlay.isHidden = !feedbackOverlay.isHidden
        if !feedbackOverlay.isHidden { stageView.bringSubviewToFront(feedbackOverlay) }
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
        if let u = AdsosMraidBridge.isValidHttpsURL(activeDecisionRef?.compliance?.why_this_ad_url) { onWhyThisAd?(u) }
    }
    @objc private func handleFbCancel() { feedbackOverlay.isHidden = true }
}

/// Commercial iOS Rewarded Ad controller with dynamic reward capsule, mute toggle, post-play End-Card,
/// and strict single-fire `onUserEarnedReward`.
@MainActor
public final class AdsosRewardedAd {
    private let client: AdsosClient
    private nonisolated let cleanupBox = RewardedTimerCleanupBox()
    private var decision: AdsosClient.Decision?
    private var overlayView: AdsosRewardedOverlayView?
    private var shownAt: Date?
    private var rendered = false
    private var rewardItem = AdsosRewardItem()
    private var hasDecisionRewardPolicy = false
    public var locale: String = "en"

    public private(set) var totalDurationSeconds: Int = 15
    public private(set) var remainingSeconds: Int = 15
    public private(set) var isMuted: Bool = false
    public private(set) var rewardPhase: AdsosRewardPhase = .watching
    public private(set) var hasEarnedReward: Bool = false
    public private(set) var isShowing: Bool = false
    public private(set) var isForeground: Bool = true
    public private(set) var mediaFailed: Bool = false
    public var verifyRewardWithServer: Bool = true
    private var resignObserver: NSObjectProtocol?
    private var activeObserver: NSObjectProtocol?

    public var rewardCapsuleText: String { overlayView?.rewardCapsuleText ?? "" }
    public var isEndCardVisible: Bool { overlayView?.isEndCardVisible ?? false }
    public var closeButtonFrame: CGRect { overlayView?.closeButtonFrame ?? .zero }
    public var muteButtonFrame: CGRect { overlayView?.muteButtonFrame ?? .zero }
    public var currentOverlayView: AdsosRewardedOverlayView? { overlayView }

    public var onLoaded: ((AdsosClient.Decision) -> Void)?
    public var onShown: (() -> Void)?
    public var onUserEarnedReward: ((AdsosRewardItem) -> Void)?
    public var onRewardRejected: ((String) -> Void)?
    public var onClicked: ((URL) -> Void)?
    public var onDismissed: (() -> Void)?
    public var onError: ((Error) -> Void)?

    public init(client: AdsosClient) {
        self.client = client
    }

    public func load(_ input: AdsosClient.AdInput, durationSeconds: Int = 15, rewardItem: AdsosRewardItem? = nil) {
        self.totalDurationSeconds = max(1, durationSeconds)
        if let explicit = rewardItem {
            self.rewardItem = explicit
        }
        Task { [weak self] in
            guard let self else { return }
            do {
                let res = try await self.client.requestAd(input)
                await MainActor.run {
                    switch res {
                    case .filled(let dec):
                        self.loadDecision(dec, durationSeconds: self.totalDurationSeconds, rewardItem: rewardItem)
                    case .passback, .noFill:
                        self.decision = nil
                    }
                }
            } catch {
                await MainActor.run { self.onError?(error) }
            }
        }
    }

    public func loadDecision(_ decision: AdsosClient.Decision, durationSeconds: Int? = nil, rewardItem: AdsosRewardItem? = nil) {
        self.decision = decision
        if let explicit = rewardItem {
            self.rewardItem = explicit
            self.hasDecisionRewardPolicy = (decision.rewardPolicy != nil)
        } else if let rp = decision.rewardPolicy {
            self.rewardItem = AdsosRewardItem(type: rp.rewardItem, amount: rp.rewardAmount)
            self.hasDecisionRewardPolicy = true
        } else {
            self.rewardItem = AdsosRewardItem()
            self.hasDecisionRewardPolicy = false
        }
        if let startMuted = decision.zoneControls?.videoStartMuted {
            self.isMuted = startMuted
        }
        self.rendered = false
        self.hasEarnedReward = false
        let tokens = AdsosStyleTokens.parse(decision: decision)
        let dur = max(1, durationSeconds ?? max(1, tokens.countdownSeconds))
        self.totalDurationSeconds = dur
        self.remainingSeconds = dur
        onLoaded?(decision)
    }

    public func show(in hostView: UIView) {
        guard let dec = decision, !isShowing else { return }
        let tokens = AdsosStyleTokens.resolve(for: dec, traitCollection: hostView.traitCollection)
        hasEarnedReward = false
        remainingSeconds = totalDurationSeconds
        let rLabel = hasDecisionRewardPolicy ? "+\(rewardItem.amount) \(rewardItem.type)" : "Reward"

        let stage = AdsosRewardedOverlayView(frame: hostView.bounds)
        stage.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        stage.configure(
            decision: dec,
            tokens: tokens,
            locale: locale,
            remainingSeconds: remainingSeconds,
            totalSeconds: totalDurationSeconds,
            muted: isMuted,
            rewardLabel: rLabel
        )
        stage.onMuteToggle = { [weak self] in self?.toggleMute() }
        stage.onCloseTapped = { [weak self] in self?.dismiss() }
        stage.onCtaTapped = { [weak self] in self?.handleClick() }
        stage.onMediaLoadFailed = { [weak self] in self?.handleMediaError(posterOnly: false) }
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
        isForeground = true
        mediaFailed = false
        rewardPhase = .watching
        shownAt = Date()
        rendered = true

        let rObs = NotificationCenter.default.addObserver(
            forName: UIApplication.willResignActiveNotification,
            object: nil,
            queue: .main
        ) { [weak self] _ in
            Task { @MainActor [weak self] in self?.setForeground(false) }
        }
        let aObs = NotificationCenter.default.addObserver(
            forName: UIApplication.didBecomeActiveNotification,
            object: nil,
            queue: .main
        ) { [weak self] _ in
            Task { @MainActor [weak self] in self?.setForeground(true) }
        }
        resignObserver = rObs
        activeObserver = aObs
        cleanupBox.setObservers([rObs, aObs])

        Task { [client] in
            _ = try? await client.trackImpressionWithAnchor(dec, rendered: true)
        }
        onShown?()

        let timer = Timer.scheduledTimer(withTimeInterval: 1.0, repeats: true) { [weak self] _ in
            Task { @MainActor [weak self] in
                self?.tickSecond()
            }
        }
        cleanupBox.setTimer(timer)
    }

    public func setForeground(_ active: Bool) {
        isForeground = active
    }

    public func handleMediaError(posterOnly: Bool = false) {
        guard !hasEarnedReward else { return }
        mediaFailed = true
        rewardPhase = .rejected
        cleanupBox.invalidate()
        overlayView?.updateRewardState(remainingSeconds: remainingSeconds, totalSeconds: totalDurationSeconds, unlocked: false, phase: .rejected)
        onRewardRejected?(posterOnly ? "poster_only" : "media_error")
    }

    public func toggleMute() {
        isMuted.toggle()
        overlayView?.updateMuteState(isMuted)
    }

    public func tickSecond() {
        guard isShowing else {
            cleanupBox.invalidate()
            return
        }
        guard isForeground && !mediaFailed && rewardPhase == .watching else {
            return
        }
        if remainingSeconds > 0 {
            remainingSeconds -= 1
        }
        let finished = remainingSeconds <= 0
        if finished {
            cleanupBox.invalidate()
            if verifyRewardWithServer, let dec = decision {
                verifyServerRewardCompletion(dec)
                return
            }
            overlayView?.updateRewardState(remainingSeconds: 0, totalSeconds: totalDurationSeconds, unlocked: true)
            if !hasEarnedReward {
                rewardPhase = .granted
                hasEarnedReward = true
                if let dec = decision {
                    Task { [client] in _ = try? await client.trackRewardComplete(dec) }
                }
                onUserEarnedReward?(rewardItem)
            }
        } else {
            overlayView?.updateRewardState(remainingSeconds: remainingSeconds, totalSeconds: totalDurationSeconds, unlocked: false)
        }
    }

    /// Retries server-side reward verification after a transient 503 or network error
    /// (never permanently locked into `.rejected` on transient failures).
    public func retryVerifyReward() {
        guard isShowing && !mediaFailed && !hasEarnedReward && remainingSeconds <= 0 && rewardPhase == .watching else {
            return
        }
        guard let dec = decision else { return }
        verifyServerRewardCompletion(dec)
    }

    private func verifyServerRewardCompletion(_ dec: AdsosClient.Decision) {
        guard rewardPhase == .watching && !hasEarnedReward else { return }
        let activeReqId = dec.requestId
        rewardPhase = .verifying
        overlayView?.updateRewardState(remainingSeconds: 0, totalSeconds: totalDurationSeconds, unlocked: false, phase: .verifying)
        Task { [weak self, client] in
            guard let self else { return }
            do {
                let res = try await client.trackRewardComplete(dec)
                await MainActor.run {
                    guard self.isShowing && !self.mediaFailed && !self.hasEarnedReward && self.decision?.requestId == activeReqId else {
                        return
                    }
                    if res.rewardClaimed {
                        self.rewardPhase = .granted
                        self.hasEarnedReward = true
                        self.overlayView?.updateRewardState(remainingSeconds: 0, totalSeconds: self.totalDurationSeconds, unlocked: true, phase: .granted)
                        self.onUserEarnedReward?(self.rewardItem)
                    } else {
                        let transient = res.status == 0 || res.status >= 500 || res.rewardStatus == "failed"
                        self.rewardPhase = transient ? .watching : .rejected
                        self.overlayView?.updateRewardState(remainingSeconds: 0, totalSeconds: self.totalDurationSeconds, unlocked: false, phase: self.rewardPhase)
                        self.onRewardRejected?(res.rewardStatus.isEmpty ? "server_rejected" : res.rewardStatus)
                    }
                }
            } catch {
                await MainActor.run {
                    guard self.isShowing && !self.mediaFailed && self.decision?.requestId == activeReqId else {
                        return
                    }
                    self.rewardPhase = .watching
                    self.overlayView?.updateRewardState(remainingSeconds: 0, totalSeconds: self.totalDurationSeconds, unlocked: false, phase: .watching)
                    self.onRewardRejected?("network_error")
                }
            }
        }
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
        resignObserver = nil
        activeObserver = nil
        overlayView?.stopPlayback()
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
