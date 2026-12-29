package io.adsos.sdk

import android.app.Dialog
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.ColorDrawable
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.ViewOutlineProvider
import android.view.Window
import android.webkit.WebView
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import java.util.concurrent.Executors
import kotlin.math.max
import kotlin.math.roundToInt

/**
 * AppLovin-grade Rewarded Ad controller for Android.
 * Renders a video/MRAID creative viewport with a dynamic top-left reward capsule
 * (`"Watch Xs for Reward"` -> golden `"Reward Unlocked ✓"`), circular mute toggle,
 * `44dp x 44dp` close control, branded post-play End-Card, and single-fire
 * [onUserEarnedReward] delivery.
 */
class AdsosRewardedAd(
    private val context: Context,
    private val client: AdsosClient,
    private val locale: String = "en",
) {
    enum class RewardPhase { WATCHING, VERIFYING, GRANTED, REJECTED }

    data class RewardItem(
        val type: String = "coins",
        val amount: Int = 1,
    )

    private var loadedDecision: AdsosClient.Decision? = null
    private var activeStyle: AdsosStyleTokens = AdsosStyleTokens.defaults(darkMode = true)
    private var dialog: Dialog? = null
    private var rootOverlay: FrameLayout? = null
    private var rewardPillView: TextView? = null
    private var muteButtonView: TextView? = null
    private var closeContainer: FrameLayout? = null
    private var creativeContainer: FrameLayout? = null
    private var creativeWebView: WebView? = null
    private var endCardView: View? = null
    private var feedbackOverlayView: View? = null
    private var progressFillView: View? = null
    private var totalSeconds: Int = 5
    private var remainingSeconds: Int = 5
    private var rewardPhase: RewardPhase = RewardPhase.WATCHING
    private var rewardUnlocked: Boolean = false
    private var rewardDispatched: Boolean = false
    private val rewardVerifyInFlight = java.util.concurrent.atomic.AtomicBoolean(false)
    private var foreground: Boolean = true
    private var mediaFailed: Boolean = false
    private var muted: Boolean = true
    private var isShowing: Boolean = false
    private var impressionTracked: Boolean = false
    private var shownAtMs: Long = 0L
    private val mainHandler = Handler(Looper.getMainLooper())
    private val ioExecutor = Executors.newSingleThreadExecutor()

    var allowRichMediaMraid: Boolean = true
    var verifyRewardWithServer: Boolean = true
    var rewardItem: RewardItem = RewardItem(type = "coins", amount = 100)
    private var hasDecisionRewardPolicy: Boolean = false
    var countdownSecondsOverride: Int? = null

    var onAdLoaded: ((AdsosClient.Decision) -> Unit)? = null
    var onAdFailedToLoad: ((String) -> Unit)? = null
    var onAdShown: ((AdsosClient.Decision) -> Unit)? = null
    var onAdClicked: ((String) -> Unit)? = null
    var onUserEarnedReward: ((RewardItem) -> Unit)? = null
    var onRewardRejected: ((String) -> Unit)? = null
    var onWhyThisAd: ((String) -> Unit)? = null
    var onReportFeedback: ((AdsosClient.Decision, String, String) -> Unit)? = null
    var onAdDismissed: (() -> Unit)? = null

    private val countdownRunnable = object : Runnable {
        override fun run() {
            if (!isShowing || rewardUnlocked) return
            tickCountdown()
            if (!rewardUnlocked) {
                mainHandler.postDelayed(this, 1000L)
            }
        }
    }

    fun isReady(): Boolean = loadedDecision != null
    fun isMuted(): Boolean = muted
    fun getRewardPhase(): RewardPhase = rewardPhase
    fun isRewardUnlocked(): Boolean = rewardUnlocked
    fun getRemainingSeconds(): Int = remainingSeconds
    fun setForeground(active: Boolean) { foreground = active }
    fun onMediaError(posterOnly: Boolean = false) {
        if (rewardUnlocked) return
        mediaFailed = true
        rewardPhase = RewardPhase.REJECTED
        mainHandler.removeCallbacks(countdownRunnable)
        updateRewardPillVisual()
        onRewardRejected?.invoke(if (posterOnly) "poster_only" else "media_error")
    }
    fun isEndCardVisible(): Boolean = endCardView?.visibility == View.VISIBLE
    internal fun getRewardPillView(): TextView? = rewardPillView
    internal fun getMuteButtonView(): TextView? = muteButtonView
    internal fun getCloseButtonView(): View? = closeContainer
    internal fun getRootOverlayView(): FrameLayout? = rootOverlay

    fun load(input: AdsosClient.AdInput) {
        loadedDecision = null
        impressionTracked = false
        rewardUnlocked = false
        rewardDispatched = false
        ioExecutor.execute {
            runCatching { client.requestAd(input) }.onSuccess { res ->
                mainHandler.post {
                    when (res) {
                        is AdsosClient.AdResult.Filled -> {
                            bindDecision(res.decision)
                            onAdLoaded?.invoke(res.decision)
                        }
                        is AdsosClient.AdResult.NoFill -> onAdFailedToLoad?.invoke("no_fill")
                        is AdsosClient.AdResult.Passback -> onAdFailedToLoad?.invoke("passback")
                    }
                }
            }.onFailure { err ->
                mainHandler.post { onAdFailedToLoad?.invoke(err.message ?: "load_error") }
            }
        }
    }

    fun bindDecision(decision: AdsosClient.Decision, styleOverride: AdsosStyleTokens? = null) {
        loadedDecision = decision
        activeStyle = styleOverride ?: AdsosStyleTokens.resolve(decision, systemDark = true)
        impressionTracked = false
        rewardPhase = RewardPhase.WATCHING
        rewardUnlocked = false
        rewardDispatched = false
        foreground = true
        mediaFailed = false
        decision.zoneControls?.videoStartMuted?.let { muted = it }
        val rp = decision.rewardPolicy
        if (rp != null) {
            hasDecisionRewardPolicy = true
            rewardItem = RewardItem(type = rp.rewardItem, amount = rp.rewardAmount)
        } else {
            hasDecisionRewardPolicy = false
        }
        val zoneDelay = decision.zoneControls?.closeDelaySec?.coerceIn(0, 60)
        remainingSeconds = max(1, countdownSecondsOverride ?: zoneDelay ?: activeStyle.countdownSeconds)
        totalSeconds = remainingSeconds
    }

    private fun rewardTargetLabel(): String =
        if (hasDecisionRewardPolicy) "+${rewardItem.amount} ${rewardItem.type}" else "Reward"

    fun buildOverlayView(decision: AdsosClient.Decision = loadedDecision ?: throw IllegalStateException("No rewarded ad loaded")): FrameLayout {
        if (loadedDecision !== decision) {
            bindDecision(decision)
        }
        val style = activeStyle
        val root = FrameLayout(context).apply {
            tag = "adsos-rewarded-overlay"
            setBackgroundColor(0xE60B1120.toInt())
            isClickable = true
        }
        val card = FrameLayout(context).apply {
            tag = "adsos-rewarded-card"
            background = GradientDrawable().apply {
                shape = GradientDrawable.RECTANGLE
                cornerRadius = dpFloat(max(16f, style.cornerRadiusDp))
                setColor(style.bgColorInt())
                setStroke(dp(1f), style.borderColorInt())
            }
            outlineProvider = ViewOutlineProvider.BACKGROUND
            clipToOutline = true
        }

        val creativeBox = FrameLayout(context).apply { tag = "adsos-rewarded-creative" }
        val doc = AdsosMraidBridge.buildCreativeDocument(decision, allowRichMediaMraid)
        val hasVideo = !decision.videoUrl.isNullOrBlank() && AdsosMraidBridge.isValidHttpsUrl(decision.videoUrl)
        val wv = WebView(context).apply {
            settings.javaScriptEnabled = doc.mraidEnabled || hasVideo
            settings.mediaPlaybackRequiresUserGesture = false
            settings.allowFileAccess = false
            settings.allowContentAccess = false
            setBackgroundColor(Color.TRANSPARENT)
            webViewClient = object : android.webkit.WebViewClient() {
                override fun onPageFinished(view: WebView?, url: String?) {
                    markImpressionTracked(decision)
                    syncWebViewMute()
                }
                override fun onReceivedError(view: WebView?, request: android.webkit.WebResourceRequest?, error: android.webkit.WebResourceError?) {
                    if (request == null || request.isForMainFrame) {
                        onMediaError(posterOnly = false)
                    }
                }
            }
            loadDataWithBaseURL(null, doc.html, "text/html", "utf-8", null)
            var downX = 0f
            var downY = 0f
            setOnTouchListener { _, ev ->
                when (ev.action) {
                    android.view.MotionEvent.ACTION_DOWN -> { downX = ev.x; downY = ev.y }
                    android.view.MotionEvent.ACTION_UP -> {
                        if (kotlin.math.abs(ev.x - downX) < dp(12f) && kotlin.math.abs(ev.y - downY) < dp(12f)) {
                            handleAdClick()
                        }
                    }
                }
                false
            }
        }
        creativeWebView = wv
        creativeBox.addView(wv, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT))

        // Bottom 4dp linear reward watch progress bar.
        val track = FrameLayout(context).apply { setBackgroundColor(0x33FFFFFF) }
        val fill = View(context).apply { setBackgroundColor(0xFF10B981.toInt()) }
        progressFillView = fill
        track.addView(fill, FrameLayout.LayoutParams(0, FrameLayout.LayoutParams.MATCH_PARENT))
        creativeBox.addView(track, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, dp(4f), Gravity.BOTTOM))

        creativeContainer = creativeBox
        card.addView(creativeBox, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT))

        val endCardScroll = android.widget.ScrollView(context).apply {
            tag = "adsos-rewarded-endcard"
            isFillViewport = true
            setBackgroundColor(style.bgColorInt())
            visibility = View.GONE
            addView(buildEndCardView(decision, style), FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.WRAP_CONTENT))
        }
        endCardView = endCardScroll
        card.addView(endCardScroll, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT))

        // Top-left reward status capsule (maxWidth constrained so it never overlaps mute/close).
        val pill = TextView(context).apply {
            tag = "adsos-rewarded-pill"
            textSize = 11f
            typeface = Typeface.DEFAULT_BOLD
            maxLines = 1
            ellipsize = android.text.TextUtils.TruncateAt.END
            maxWidth = dp(196f)
            setPadding(dp(10f), dp(5f), dp(10f), dp(5f))
        }
        rewardPillView = pill
        card.addView(
            pill,
            FrameLayout.LayoutParams(FrameLayout.LayoutParams.WRAP_CONTENT, FrameLayout.LayoutParams.WRAP_CONTENT, Gravity.TOP or Gravity.START).apply {
                topMargin = dp(12f)
                marginStart = dp(12f)
            },
        )

        // Bottom-left interactive AdChoices badge.
        val strings = client.resolveComplianceUiStrings(decision, locale)
        val adText = decision.compliance?.adLabelText?.takeIf { it.isNotBlank() } ?: (strings["adLabel"] ?: "Ad")
        card.addView(
            TextView(context).apply {
                tag = "adsos-rewarded-badge"
                text = "$adText · ⓘ"
                textSize = 10.5f
                typeface = Typeface.DEFAULT_BOLD
                setTextColor(style.badgeTextColorInt())
                background = GradientDrawable().apply {
                    shape = GradientDrawable.RECTANGLE
                    cornerRadius = dpFloat(999f)
                    setColor(style.badgeBgColorInt())
                }
                setPadding(dp(9f), dp(3f), dp(9f), dp(3f))
                setOnClickListener { openFeedbackOverlay(card, decision) }
            },
            FrameLayout.LayoutParams(FrameLayout.LayoutParams.WRAP_CONTENT, FrameLayout.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM or Gravity.START).apply {
                bottomMargin = dp(12f)
                marginStart = dp(12f)
            },
        )

        // Top-right 44dp mute toggle + 48dp close button.
        val controls = LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        val muteBtn = TextView(context).apply {
            tag = "adsos-rewarded-mute"
            gravity = Gravity.CENTER
            textSize = 14f
            setTextColor(Color.WHITE)
            background = GradientDrawable().apply {
                shape = GradientDrawable.OVAL
                setColor(0xB30F172A.toInt())
            }
            contentDescription = "Toggle audio mute"
            setOnClickListener { toggleMute() }
        }
        muteButtonView = muteBtn
        controls.addView(
            muteBtn,
            LinearLayout.LayoutParams(dp(44f), dp(44f)).apply { marginEnd = dp(4f) },
        )

        val closeSize = dp(48f)
        val closeBox = FrameLayout(context).apply {
            tag = "adsos-rewarded-close"
            minimumWidth = closeSize
            minimumHeight = closeSize
            contentDescription = strings["closeAd"] ?: "Close rewarded ad"
            setOnClickListener { dismiss() }
        }
        closeBox.addView(
            TextView(context).apply {
                text = "✕"
                textSize = 14f
                typeface = Typeface.DEFAULT_BOLD
                gravity = Gravity.CENTER
                setTextColor(Color.WHITE)
                background = GradientDrawable().apply {
                    shape = GradientDrawable.OVAL
                    setColor(0xCC0F172A.toInt())
                    setStroke(dp(1.5f), 0x66FFFFFF)
                }
            },
            FrameLayout.LayoutParams(dp(36f), dp(36f), Gravity.CENTER),
        )
        closeContainer = closeBox
        controls.addView(closeBox, LinearLayout.LayoutParams(closeSize, closeSize))

        card.addView(
            controls,
            FrameLayout.LayoutParams(FrameLayout.LayoutParams.WRAP_CONTENT, FrameLayout.LayoutParams.WRAP_CONTENT, Gravity.TOP or Gravity.END).apply {
                topMargin = dp(6f)
                marginEnd = dp(6f)
            },
        )

        updateRewardPillVisual()
        updateMuteVisual()

        val dm = context.resources.displayMetrics
        val cardW = kotlin.math.min(max(dp(280f), dm.widthPixels - dp(32f)), dp(360f))
        val cardH = kotlin.math.min(max(dp(260f), dm.heightPixels - dp(64f)), dp(540f))
        val cardLp = FrameLayout.LayoutParams(cardW, cardH, Gravity.CENTER).apply {
            val m = dp(16f)
            setMargins(m, m, m, m)
        }
        root.fitsSystemWindows = true
        root.addView(card, cardLp)
        rootOverlay = root
        return root
    }

    private fun openFeedbackOverlay(card: FrameLayout, decision: AdsosClient.Decision) {
        feedbackOverlayView?.let { card.removeView(it) }
        val strings = client.resolveComplianceUiStrings(decision, locale)
        val panel = LinearLayout(context).apply {
            tag = "adsos-rewarded-feedback"
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setBackgroundColor(0xEE0F172A.toInt())
            setPadding(dp(20f), dp(20f), dp(20f), dp(20f))
            isClickable = true
        }
        for ((label, reason, action) in listOf(
            Triple(strings["reportOrMute"] ?: "Mute this ad", "repetitive", "mute"),
            Triple("Report misleading ad", "misleading", "report"),
        )) {
            panel.addView(
                TextView(context).apply {
                    text = label
                    textSize = 13f
                    typeface = Typeface.DEFAULT_BOLD
                    gravity = Gravity.CENTER
                    setTextColor(0xFFF8FAFC.toInt())
                    background = GradientDrawable().apply {
                        shape = GradientDrawable.RECTANGLE
                        cornerRadius = dpFloat(999f)
                        setColor(0xFF1E293B.toInt())
                        setStroke(dp(1f), 0xFF475569.toInt())
                    }
                    setPadding(dp(16f), dp(10f), dp(16f), dp(10f))
                    setOnClickListener {
                        ioExecutor.execute { runCatching { client.reportAdFeedback(decision = decision, reasonCode = reason, action = action) } }
                        onReportFeedback?.invoke(decision, reason, action)
                        dismiss()
                    }
                },
                LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply { bottomMargin = dp(8f) },
            )
        }
        val whyUrl = decision.compliance?.whyThisAdUrl.orEmpty()
        if (decision.compliance?.whyThisAdRequired == true && (whyUrl.startsWith("https://") || whyUrl.startsWith("http://"))) {
            panel.addView(
                TextView(context).apply {
                    text = strings["whyThisAd"] ?: "Why this ad"
                    textSize = 13f
                    setTextColor(0xFF38BDF8.toInt())
                    setPadding(dp(12f), dp(8f), dp(12f), dp(8f))
                    setOnClickListener {
                        card.removeView(panel)
                        feedbackOverlayView = null
                        onWhyThisAd?.invoke(whyUrl)
                    }
                },
            )
        }
        panel.addView(
            TextView(context).apply {
                text = "Cancel"
                textSize = 13f
                setTextColor(0xFFCBD5E1.toInt())
                setPadding(dp(12f), dp(8f), dp(12f), dp(8f))
                setOnClickListener {
                    card.removeView(panel)
                    feedbackOverlayView = null
                }
            },
        )
        feedbackOverlayView = panel
        card.addView(panel, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT))
    }

    private fun syncWebViewMute() {
        val m = if (muted) "true" else "false"
        creativeWebView?.evaluateJavascript(
            "(function(){document.querySelectorAll('video,audio').forEach(function(el){el.muted=$m;});})();",
            null,
        )
    }

    private fun buildEndCardView(decision: AdsosClient.Decision, style: AdsosStyleTokens): LinearLayout =
        LinearLayout(context).apply {
            tag = "adsos-rewarded-endcard"
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setBackgroundColor(style.bgColorInt())
            setPadding(dp(24f), dp(24f), dp(24f), dp(24f))
            addView(TextView(context).apply {
                text = "${rewardTargetLabel()} Unlocked ✓"
                textSize = 12f
                typeface = Typeface.DEFAULT_BOLD
                setTextColor(Color.WHITE)
                background = GradientDrawable().apply {
                    shape = GradientDrawable.RECTANGLE
                    cornerRadius = dpFloat(999f)
                    setColor(0xFF047857.toInt())
                }
                setPadding(dp(12f), dp(4f), dp(12f), dp(4f))
            })
            addView(
                TextView(context).apply {
                    text = decision.title?.takeIf { it.isNotBlank() } ?: "Thanks for Watching"
                    textSize = 20f
                    typeface = Typeface.DEFAULT_BOLD
                    setTextColor(style.textColorInt())
                    gravity = Gravity.CENTER
                },
                LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply {
                    topMargin = dp(12f)
                    bottomMargin = dp(8f)
                },
            )
            if (!decision.body.isNullOrBlank()) {
                addView(
                    TextView(context).apply {
                        text = decision.body
                        textSize = 14f
                        setTextColor(style.mutedTextColorInt())
                        gravity = Gravity.CENTER
                    },
                    LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply {
                        bottomMargin = dp(18f)
                    },
                )
            }
            if (!decision.promoCode.isNullOrBlank()) {
                addView(
                    TextView(context).apply {
                        tag = "adsos-rewarded-promo"
                        text = "Code: ${decision.promoCode}"
                        textSize = 12f
                        typeface = Typeface.DEFAULT_BOLD
                        setTextColor(style.accentColorInt())
                        background = GradientDrawable().apply {
                            shape = GradientDrawable.RECTANGLE
                            cornerRadius = dpFloat(999f)
                            setColor(0x1A2563EB)
                            setStroke(dp(1f), style.accentColorInt())
                        }
                        setPadding(dp(12f), dp(4f), dp(12f), dp(4f))
                    },
                    LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply {
                        bottomMargin = dp(12f)
                    },
                )
            }
            addView(
                TextView(context).apply {
                    tag = "adsos-rewarded-endcard-cta"
                    text = decision.cta?.takeIf { it.isNotBlank() } ?: style.ctaLabel
                    textSize = 14f
                    typeface = Typeface.DEFAULT_BOLD
                    gravity = Gravity.CENTER
                    setTextColor(style.ctaTextColorInt())
                    background = GradientDrawable().apply {
                        shape = GradientDrawable.RECTANGLE
                        cornerRadius = dpFloat(999f)
                        setColor(style.ctaBgColorInt())
                    }
                    minimumHeight = dp(44f)
                    setPadding(dp(24f), dp(10f), dp(24f), dp(10f))
                    setOnClickListener { handleAdClick() }
                },
            )
        }

    fun show(): Boolean {
        val decision = loadedDecision ?: return false
        val overlay = buildOverlayView(decision)
        isShowing = true
        shownAtMs = System.currentTimeMillis()
        // Impression is strictly render-gated on WebView onPageFinished so failed renders release instead of billing.
        runCatching {
            val d = Dialog(context)
            d.requestWindowFeature(Window.FEATURE_NO_TITLE)
            d.setCancelable(false)
            d.setContentView(overlay, ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
            d.window?.setBackgroundDrawable(ColorDrawable(Color.TRANSPARENT))
            d.window?.setLayout(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
            d.show()
            dialog = d
        }
        onAdShown?.invoke(decision)
        if (!rewardUnlocked && remainingSeconds > 0) {
            mainHandler.removeCallbacks(countdownRunnable)
            mainHandler.postDelayed(countdownRunnable, 1000L)
        }
        return true
    }

    fun toggleMute(): Boolean {
        muted = !muted
        updateMuteVisual()
        syncWebViewMute()
        return muted
    }

    fun tickCountdown(): Int {
        if (!foreground || mediaFailed || rewardPhase != RewardPhase.WATCHING) {
            return remainingSeconds
        }
        if (remainingSeconds > 0) {
            remainingSeconds -= 1
        }
        if (remainingSeconds <= 0 && !rewardUnlocked) {
            completeReward()
        } else {
            updateRewardPillVisual()
        }
        return remainingSeconds
    }

    fun completeReward() {
        if (mediaFailed || rewardUnlocked || rewardPhase == RewardPhase.VERIFYING || rewardPhase == RewardPhase.GRANTED) return
        if (!rewardVerifyInFlight.compareAndSet(false, true)) return
        remainingSeconds = 0
        val d = loadedDecision
        if (verifyRewardWithServer && d != null) {
            val activeReqId = d.requestId
            rewardPhase = RewardPhase.VERIFYING
            updateRewardPillVisual()
            ioExecutor.execute {
                val res = runCatching { client.trackRewardComplete(d) }.getOrNull()
                mainHandler.post {
                    rewardVerifyInFlight.set(false)
                    if (!isShowing || mediaFailed || loadedDecision?.requestId != activeReqId) {
                        return@post
                    }
                    if (res != null && res.rewardClaimed) {
                        rewardPhase = RewardPhase.GRANTED
                        rewardUnlocked = true
                        updateRewardPillVisual()
                        showEndCard()
                        if (!rewardDispatched) {
                            rewardDispatched = true
                            onUserEarnedReward?.invoke(rewardItem)
                        }
                    } else {
                        rewardPhase = RewardPhase.REJECTED
                        updateRewardPillVisual()
                        onRewardRejected?.invoke(res?.rewardStatus?.ifEmpty { "server_rejected" } ?: "network_error")
                    }
                }
            }
            return
        }
        rewardVerifyInFlight.set(false)
        if (!isShowing || mediaFailed) return
        rewardPhase = RewardPhase.GRANTED
        rewardUnlocked = true
        updateRewardPillVisual()
        showEndCard()
        if (d != null) {
            ioExecutor.execute { runCatching { client.trackRewardComplete(d) } }
        }
        if (!rewardDispatched) {
            rewardDispatched = true
            onUserEarnedReward?.invoke(rewardItem)
        }
    }

    fun showEndCard() {
        creativeContainer?.visibility = View.GONE
        endCardView?.visibility = View.VISIBLE
    }

    fun handleAdClick() {
        val d = loadedDecision ?: return
        val elapsed = if (shownAtMs > 0L) max(0L, System.currentTimeMillis() - shownAtMs) else 0L
        val plan = client.resolveDualTrackClick(d)
        val target = plan?.url ?: client.resolveSafeLanding(d) ?: d.resolvedLandingUrl ?: d.landingUrl
        if (plan == null || plan.shouldPostAsyncClick) {
            ioExecutor.execute { runCatching { client.trackClick(d, elapsed, 10000, true) } }
        }
        if (!target.isNullOrBlank()) {
            if (onAdClicked != null) {
                onAdClicked?.invoke(target)
            } else {
                runCatching {
                    val intent = Intent(Intent.ACTION_VIEW, Uri.parse(target)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    context.startActivity(intent)
                }
            }
        }
    }

    fun dismiss() {
        mainHandler.removeCallbacks(countdownRunnable)
        val wasShowing = isShowing
        isShowing = false
        val d = loadedDecision
        if (d != null && !impressionTracked && !d.passback) {
            ioExecutor.execute { runCatching { client.releaseOnNoRender(d, "rewarded_dismissed_unrendered") } }
        }
        runCatching { dialog?.dismiss() }
        dialog = null
        if (wasShowing) {
            onAdDismissed?.invoke()
        }
    }

    private fun markImpressionTracked(decision: AdsosClient.Decision) {
        if (impressionTracked || decision.passback) return
        impressionTracked = true
        ioExecutor.execute { runCatching { client.trackImpression(decision, rendered = true) } }
    }

    private fun updateRewardPillVisual() {
        val pill = rewardPillView ?: return
        val label = rewardTargetLabel()
        if (rewardPhase == RewardPhase.VERIFYING) {
            pill.text = "Verifying $label…"
            pill.setTextColor(activeStyle.badgeTextColorInt())
            pill.background = GradientDrawable().apply {
                shape = GradientDrawable.RECTANGLE
                cornerRadius = dpFloat(999f)
                setColor(activeStyle.badgeBgColorInt())
            }
        } else if (rewardPhase == RewardPhase.REJECTED) {
            pill.text = "$label Unavailable"
            pill.setTextColor(Color.WHITE)
            pill.background = GradientDrawable().apply {
                shape = GradientDrawable.RECTANGLE
                cornerRadius = dpFloat(999f)
                setColor(0xFFDC2626.toInt())
            }
        } else if (rewardUnlocked) {
            pill.text = "$label Unlocked ✓"
            pill.setTextColor(Color.WHITE)
            pill.background = GradientDrawable().apply {
                shape = GradientDrawable.RECTANGLE
                cornerRadius = dpFloat(999f)
                setColor(0xFF047857.toInt())
            }
        } else {
            pill.text = "Watch ${remainingSeconds}s for $label"
            pill.setTextColor(activeStyle.badgeTextColorInt())
            pill.background = GradientDrawable().apply {
                shape = GradientDrawable.RECTANGLE
                cornerRadius = dpFloat(999f)
                setColor(activeStyle.badgeBgColorInt())
            }
        }
        val fill = progressFillView
        val parentW = (fill?.parent as? View)?.width ?: 0
        if (fill != null && parentW > 0) {
            val denom = max(1, totalSeconds)
            val frac = ((denom - max(0, remainingSeconds)).toFloat() / denom.toFloat()).coerceIn(0f, 1f)
            val lp = fill.layoutParams
            lp.width = (parentW * frac).roundToInt()
            fill.layoutParams = lp
        }
    }

    private fun updateMuteVisual() {
        muteButtonView?.text = if (muted) "🔇" else "🔊"
    }

    private fun dpFloat(v: Float): Float = v * max(1f, context.resources.displayMetrics.density)
    private fun dp(v: Float): Int = max(1, dpFloat(v).roundToInt())

    companion object {
        fun buildRewardedHtml(
            decision: AdsosClient.Decision,
            styleOverride: AdsosStyleTokens? = null,
            rewardUnlocked: Boolean = false,
            remainingSeconds: Int = 5,
        ): String {
            val style = styleOverride ?: AdsosStyleTokens.resolve(decision, systemDark = true)
            val title = decision.title?.takeIf { it.isNotBlank() } ?: "Rewarded Offer"
            val body = decision.body?.takeIf { it.isNotBlank() } ?: ""
            val cta = decision.cta?.takeIf { it.isNotBlank() } ?: style.ctaLabel
            val rewardLabel = decision.rewardPolicy?.let { "+${it.rewardAmount} ${it.rewardItem}" } ?: "Reward"
            val pillText = if (rewardUnlocked) "$rewardLabel Unlocked ✓" else "Watch ${max(0, remainingSeconds)}s for $rewardLabel"
            val promoHtml = decision.promoCode?.takeIf { it.isNotBlank() }?.let {
                "<div class=\"promo\" data-adsos-promo=\"1\">Code: ${AdsosStyleTokens.escapeHtml(it)}</div>"
            } ?: ""
            val pillBg = if (rewardUnlocked) "#047857" else AdsosStyleTokens.toCssColor(style.badgeBgColor, AdsosStyleTokens.DEFAULT_BADGE_BG)
            val pillFg = if (rewardUnlocked) "#FFFFFF" else AdsosStyleTokens.toCssColor(style.badgeTextColor, AdsosStyleTokens.DEFAULT_BADGE_TEXT)
            val safeImg = decision.imageUrl?.takeIf { AdsosMraidBridge.isValidHttpsUrl(it) }
            val heroBlock = if (safeImg != null) {
                "<img class=\"hero\" src=\"${AdsosStyleTokens.escapeHtml(safeImg)}\" alt=\"${AdsosStyleTokens.escapeHtml(title)}\"/>"
            } else {
                ""
            }
            val adLabel = decision.compliance?.adLabelText?.takeIf { it.isNotBlank() } ?: "Ad"
            return "<!DOCTYPE html><html><head><meta charset=\"utf-8\">" +
                "<meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">" +
                "<meta http-equiv=\"Content-Security-Policy\" content=\"${AdsosMraidBridge.STATIC_CSP}\">" +
                "<style>:root{${style.toCssVariables()}}" +
                "*{box-sizing:border-box}html,body{margin:0;padding:0;width:100%;height:100%;background:rgba(11,17,32,.9);display:flex;align-items:center;justify-content:center;font-family:var(--adsos-font,system-ui,-apple-system,sans-serif)}" +
                ".card{position:relative;width:340px;max-width:92vw;max-height:92vh;overflow-y:auto;border-radius:16px;background:var(--adsos-bg);color:var(--adsos-text);padding:64px 20px 24px;text-align:center;box-shadow:0 24px 60px rgba(0,0,0,.5)}" +
                ".pill{position:absolute;top:12px;left:12px;max-width:196px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;padding:4px 12px;border-radius:999px;background:$pillBg;color:$pillFg;font:700 11px/1.3 var(--adsos-font,system-ui,sans-serif)}" +
                ".controls{position:absolute;top:8px;right:8px;display:flex;gap:4px;align-items:center}" +
                ".mute,.close{width:44px;height:44px;border-radius:999px;display:flex;align-items:center;justify-content:center;background:rgba(15,23,42,.78);color:#fff;font:700 14px/1 system-ui,sans-serif}" +
                ".badge{display:inline-block;margin-bottom:8px;padding:2px 8px;border-radius:999px;background:var(--adsos-badge-bg);color:var(--adsos-badge-text);font:600 10px/1.3 system-ui,sans-serif}" +
                ".hero{width:100%;max-height:190px;object-fit:contain;border-radius:10px;background:#0F172A;margin-bottom:12px;display:block}" +
                ".title{margin:8px 0;font-size:20px;font-weight:700;color:var(--adsos-text)}" +
                ".desc{margin:0 0 18px;font-size:14px;color:var(--adsos-muted)}" +
                ".promo{display:inline-flex;margin:0 auto 12px;padding:3px 10px;border-radius:999px;background:#FEF3C7;border:1px solid #D97706;color:#0F172A;font:700 11px/1.3 var(--adsos-font,system-ui,sans-serif)}" +
                ".cta{display:inline-flex;align-items:center;justify-content:center;padding:10px 24px;min-height:44px;border-radius:999px;background:var(--adsos-cta-bg);color:var(--adsos-cta-text);font:700 14px/1 var(--adsos-font,system-ui,sans-serif)}" +
                "</style></head><body><section class=\"card\" data-adsos-rewarded=\"1\">" +
                "<div class=\"pill\" data-adsos-reward-pill=\"1\">${AdsosStyleTokens.escapeHtml(pillText)}</div>" +
                "<div class=\"controls\"><div class=\"mute\" data-adsos-mute=\"1\">🔇</div><div class=\"close\" data-adsos-close=\"1\">✕</div></div>" +
                "<div class=\"badge\" data-adsos-compliance=\"1\">${AdsosStyleTokens.escapeHtml(adLabel)} · ⓘ</div>" +
                heroBlock +
                "<h2 class=\"title\">${AdsosStyleTokens.escapeHtml(title)}</h2>" +
                "<p class=\"desc\">${AdsosStyleTokens.escapeHtml(body)}</p>" +
                promoHtml +
                "<span class=\"cta\">${AdsosStyleTokens.escapeHtml(cta)}</span></section></body></html>"
        }
    }
}
