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
    private var endCardView: View? = null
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
        val zoneDelay = decision.zoneControls?.closeDelaySec?.coerceIn(0, 5)
        remainingSeconds = max(1, countdownSecondsOverride ?: zoneDelay ?: activeStyle.countdownSeconds)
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
        val wv = WebView(context).apply {
            settings.javaScriptEnabled = doc.mraidEnabled
            settings.allowFileAccess = false
            settings.allowContentAccess = false
            setBackgroundColor(Color.TRANSPARENT)
            loadDataWithBaseURL(null, doc.html, "text/html", "utf-8", null)
            setOnClickListener { handleAdClick() }
        }
        creativeBox.addView(wv, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT))
        creativeContainer = creativeBox
        card.addView(creativeBox, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT))

        val endCard = buildEndCardView(decision, style).apply { visibility = View.GONE }
        endCardView = endCard
        card.addView(endCard, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT))

        // Top-left reward status capsule.
        val pill = TextView(context).apply {
            tag = "adsos-rewarded-pill"
            textSize = 11f
            typeface = Typeface.DEFAULT_BOLD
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

        // Top-right mute toggle + 44dp x 44dp close button.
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
            LinearLayout.LayoutParams(dp(36f), dp(36f)).apply { marginEnd = dp(4f) },
        )

        val closeSize = dp(44f)
        val closeBox = FrameLayout(context).apply {
            tag = "adsos-rewarded-close"
            minimumWidth = closeSize
            minimumHeight = closeSize
            contentDescription = "Close rewarded ad"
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
                topMargin = dp(8f)
                marginEnd = dp(8f)
            },
        )

        updateRewardPillVisual()
        updateMuteVisual()

        val cardLp = FrameLayout.LayoutParams(dp(340f), dp(540f), Gravity.CENTER).apply {
            val m = dp(16f)
            setMargins(m, m, m, m)
        }
        root.addView(card, cardLp)
        rootOverlay = root
        return root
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
                setTextColor(0xFF0F172A.toInt())
                background = GradientDrawable().apply {
                    shape = GradientDrawable.RECTANGLE
                    cornerRadius = dpFloat(999f)
                    setColor(0xFFFACC15.toInt())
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
        markImpressionTracked(decision)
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
            pill.setTextColor(0xFF0F172A.toInt())
            pill.background = GradientDrawable().apply {
                shape = GradientDrawable.RECTANGLE
                cornerRadius = dpFloat(999f)
                setColor(0xFFFACC15.toInt())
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
            val pillBg = if (rewardUnlocked) "#FACC15" else AdsosStyleTokens.toCssColor(style.badgeBgColor, AdsosStyleTokens.DEFAULT_BADGE_BG)
            val pillFg = if (rewardUnlocked) "#0F172A" else AdsosStyleTokens.toCssColor(style.badgeTextColor, AdsosStyleTokens.DEFAULT_BADGE_TEXT)
            return "<!DOCTYPE html><html><head><meta charset=\"utf-8\">" +
                "<meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">" +
                "<meta http-equiv=\"Content-Security-Policy\" content=\"${AdsosMraidBridge.STATIC_CSP}\">" +
                "<style>:root{${style.toCssVariables()}}" +
                "*{box-sizing:border-box}html,body{margin:0;padding:0;width:100%;height:100%;background:rgba(11,17,32,.9);display:flex;align-items:center;justify-content:center;font-family:system-ui,-apple-system,sans-serif}" +
                ".card{position:relative;width:340px;max-width:92vw;border-radius:16px;background:var(--adsos-bg);color:var(--adsos-text);padding:64px 20px 24px;text-align:center;box-shadow:0 24px 60px rgba(0,0,0,.5)}" +
                ".pill{position:absolute;top:12px;left:12px;padding:4px 12px;border-radius:999px;background:$pillBg;color:$pillFg;font:700 11px/1.3 system-ui,sans-serif}" +
                ".close{position:absolute;top:8px;right:8px;width:44px;height:44px;border-radius:999px;display:flex;align-items:center;justify-content:center;background:rgba(15,23,42,.78);color:#fff;font:700 14px/1 system-ui,sans-serif}" +
                ".title{margin:8px 0;font-size:20px;font-weight:700;color:var(--adsos-text)}" +
                ".desc{margin:0 0 18px;font-size:14px;color:var(--adsos-muted)}" +
                ".cta{display:inline-flex;align-items:center;justify-content:center;padding:10px 24px;min-height:44px;border-radius:999px;background:var(--adsos-cta-bg);color:var(--adsos-cta-text);font:700 14px/1 system-ui,sans-serif}" +
                "</style></head><body><section class=\"card\" data-adsos-rewarded=\"1\">" +
                "<div class=\"pill\" data-adsos-reward-pill=\"1\">${AdsosStyleTokens.escapeHtml(pillText)}</div>" +
                "<div class=\"close\" data-adsos-close=\"1\">✕</div>" +
                "<h2 class=\"title\">${AdsosStyleTokens.escapeHtml(title)}</h2>" +
                "<p class=\"desc\">${AdsosStyleTokens.escapeHtml(body)}</p>" +
                promoHtml +
                "<span class=\"cta\">${AdsosStyleTokens.escapeHtml(cta)}</span></section></body></html>"
        }
    }
}
