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
 * AppLovin-grade full-screen Interstitial Ad controller for Android.
 * Displays a dark translucent backdrop (`#D90F172A`), a rounded `16dp` elevated creative card,
 * a countdown indicator that unlocks a `44dp x 44dp` circular close control, and an optional
 * branded End-Card with pill CTA.
 */
class AdsosInterstitialAd(
    private val context: Context,
    private val client: AdsosClient,
    private val locale: String = "en",
) {
    private var loadedDecision: AdsosClient.Decision? = null
    private var activeStyle: AdsosStyleTokens = AdsosStyleTokens.defaults(darkMode = true)
    private var dialog: Dialog? = null
    private var rootOverlay: FrameLayout? = null
    private var closeContainer: FrameLayout? = null
    private var closeLabel: TextView? = null
    private var endCardView: View? = null
    private var creativeContainer: FrameLayout? = null
    private var feedbackOverlayView: View? = null
    private var remainingSeconds: Int = 0
    private var isShowing: Boolean = false
    private var impressionTracked: Boolean = false
    private var shownAtMs: Long = 0L
    private val mainHandler = Handler(Looper.getMainLooper())
    private val ioExecutor = Executors.newSingleThreadExecutor()

    var allowRichMediaMraid: Boolean = true
    var countdownSecondsOverride: Int? = null

    var onAdLoaded: ((AdsosClient.Decision) -> Unit)? = null
    var onAdFailedToLoad: ((String) -> Unit)? = null
    var onAdShown: ((AdsosClient.Decision) -> Unit)? = null
    var onAdClicked: ((String) -> Unit)? = null
    var onWhyThisAd: ((String) -> Unit)? = null
    var onReportFeedback: ((AdsosClient.Decision, String, String) -> Unit)? = null
    var onAdDismissed: (() -> Unit)? = null

    private val countdownRunnable = object : Runnable {
        override fun run() {
            if (!isShowing) return
            tickCountdown()
            if (remainingSeconds > 0) {
                mainHandler.postDelayed(this, 1000L)
            }
        }
    }

    fun isReady(): Boolean = loadedDecision != null
    fun getRemainingCountdownSeconds(): Int = remainingSeconds
    fun isCloseUnlocked(): Boolean = remainingSeconds <= 0
    fun isEndCardVisible(): Boolean = endCardView?.visibility == View.VISIBLE
    internal fun getCloseButtonView(): View? = closeContainer
    internal fun getRootOverlayView(): FrameLayout? = rootOverlay

    fun load(input: AdsosClient.AdInput) {
        loadedDecision = null
        impressionTracked = false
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
        val oneClick = decision.compliance?.oneClickCloseRequired == true
        val zoneDelay = decision.zoneControls?.closeDelaySec?.coerceIn(0, 5)
        val hasExplicitCountdown = countdownSecondsOverride != null || zoneDelay != null
        remainingSeconds = if (hasExplicitCountdown) {
            max(0, countdownSecondsOverride ?: zoneDelay ?: activeStyle.countdownSeconds)
        } else if (oneClick) {
            0
        } else {
            max(0, activeStyle.countdownSeconds)
        }
    }

    fun buildOverlayView(decision: AdsosClient.Decision = loadedDecision ?: throw IllegalStateException("No interstitial loaded")): FrameLayout {
        if (loadedDecision !== decision) {
            bindDecision(decision)
        }
        val style = activeStyle
        val root = FrameLayout(context).apply {
            tag = "adsos-interstitial-overlay"
            setBackgroundColor(0xD90F172A.toInt())
            isClickable = true
        }
        val cardRadius = dpFloat(max(16f, style.cornerRadiusDp))
        val card = FrameLayout(context).apply {
            tag = "adsos-interstitial-card"
            background = GradientDrawable().apply {
                shape = GradientDrawable.RECTANGLE
                cornerRadius = cardRadius
                setColor(style.bgColorInt())
                setStroke(dp(1f), style.borderColorInt())
            }
            outlineProvider = ViewOutlineProvider.BACKGROUND
            clipToOutline = true
        }

        val creativeBox = FrameLayout(context).apply { tag = "adsos-interstitial-creative" }
        val doc = AdsosMraidBridge.buildCreativeDocument(decision, allowRichMediaMraid)
        val wv = WebView(context).apply {
            settings.javaScriptEnabled = doc.mraidEnabled
            settings.allowFileAccess = false
            settings.allowContentAccess = false
            setBackgroundColor(Color.TRANSPARENT)
            webViewClient = object : android.webkit.WebViewClient() {
                override fun onPageFinished(view: WebView?, url: String?) {
                    markImpressionTracked(decision)
                }
                override fun onReceivedError(view: WebView?, request: android.webkit.WebResourceRequest?, error: android.webkit.WebResourceError?) {
                    if (request == null || request.isForMainFrame) {
                        if (!impressionTracked) {
                            ioExecutor.execute {
                                runCatching { client.releaseOnNoRender(decision, "asset_load_error") }
                            }
                        }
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
        creativeBox.addView(wv, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT))
        creativeContainer = creativeBox
        card.addView(creativeBox, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT))

        // Branded End-Card view wrapped in ScrollView so landscape viewports never clip CTA.
        val endCardScroll = android.widget.ScrollView(context).apply {
            tag = "adsos-interstitial-endcard"
            isFillViewport = true
            setBackgroundColor(style.bgColorInt())
            visibility = View.GONE
            addView(buildEndCardView(decision, style), FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.WRAP_CONTENT))
        }
        endCardView = endCardScroll
        card.addView(endCardScroll, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT))

        // Top-left interactive translucent AdChoices pill.
        val strings = client.resolveComplianceUiStrings(decision, locale)
        val adText = decision.compliance?.adLabelText?.takeIf { it.isNotBlank() } ?: (strings["adLabel"] ?: "Ad")
        val badge = TextView(context).apply {
            tag = "adsos-interstitial-badge"
            text = "$adText · ⓘ"
            textSize = 11f
            typeface = Typeface.DEFAULT_BOLD
            setTextColor(style.badgeTextColorInt())
            background = GradientDrawable().apply {
                shape = GradientDrawable.RECTANGLE
                cornerRadius = dpFloat(999f)
                setColor(style.badgeBgColorInt())
            }
            setPadding(dp(10f), dp(4f), dp(10f), dp(4f))
            setOnClickListener { openFeedbackOverlay(card, decision) }
        }
        card.addView(
            badge,
            FrameLayout.LayoutParams(FrameLayout.LayoutParams.WRAP_CONTENT, FrameLayout.LayoutParams.WRAP_CONTENT, Gravity.TOP or Gravity.START).apply {
                topMargin = dp(12f)
                marginStart = dp(12f)
            },
        )

        // Top-right 48dp x 48dp Material 3 touch target circular countdown -> close button.
        val closeSize = dp(48f)
        val closeLbl = TextView(context).apply {
            tag = "adsos-interstitial-close-label"
            gravity = Gravity.CENTER
            textSize = 14f
            typeface = Typeface.DEFAULT_BOLD
            setTextColor(Color.WHITE)
            background = GradientDrawable().apply {
                shape = GradientDrawable.OVAL
                setColor(0xCC0F172A.toInt())
                setStroke(dp(1.5f), 0x66FFFFFF)
            }
        }
        val closeBox = FrameLayout(context).apply {
            tag = "adsos-interstitial-close"
            minimumWidth = closeSize
            minimumHeight = closeSize
            contentDescription = strings["closeAd"] ?: "Close ad"
            setOnClickListener {
                if (isCloseUnlocked()) {
                    dismiss()
                }
            }
        }
        closeBox.addView(closeLbl, FrameLayout.LayoutParams(dp(36f), dp(36f), Gravity.CENTER))
        closeContainer = closeBox
        closeLabel = closeLbl
        updateCloseVisual()
        card.addView(
            closeBox,
            FrameLayout.LayoutParams(closeSize, closeSize, Gravity.TOP or Gravity.END).apply {
                topMargin = dp(6f)
                marginEnd = dp(6f)
            },
        )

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
            tag = "adsos-interstitial-feedback"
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

    private fun buildEndCardView(decision: AdsosClient.Decision, style: AdsosStyleTokens): LinearLayout =
        LinearLayout(context).apply {
            tag = "adsos-interstitial-endcard"
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setBackgroundColor(style.bgColorInt())
            setPadding(dp(24f), dp(24f), dp(24f), dp(24f))
            addView(TextView(context).apply {
                text = decision.sponsor?.takeIf { it.isNotBlank() } ?: "Sponsored"
                textSize = 12f
                setTextColor(style.mutedTextColorInt())
                gravity = Gravity.CENTER
            })
            addView(
                TextView(context).apply {
                    text = decision.title?.takeIf { it.isNotBlank() } ?: "Discover More"
                    textSize = 20f
                    typeface = Typeface.DEFAULT_BOLD
                    setTextColor(style.textColorInt())
                    gravity = Gravity.CENTER
                },
                LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply {
                    topMargin = dp(8f)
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
                        tag = "adsos-interstitial-promo"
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
                    tag = "adsos-interstitial-endcard-cta"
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
        // Impression is strictly render-gated on WebView onPageFinished so onReceivedError can release unrendered holds.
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
        if (remainingSeconds > 0) {
            mainHandler.removeCallbacks(countdownRunnable)
            mainHandler.postDelayed(countdownRunnable, 1000L)
        }
        return true
    }

    fun tickCountdown(): Int {
        if (remainingSeconds > 0) {
            remainingSeconds -= 1
        }
        updateCloseVisual()
        return remainingSeconds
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
            ioExecutor.execute { runCatching { client.releaseOnNoRender(d, "interstitial_dismissed_unrendered") } }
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

    private fun updateCloseVisual() {
        val lbl = closeLabel ?: return
        val box = closeContainer ?: return
        if (remainingSeconds > 0) {
            lbl.text = "${remainingSeconds}s"
            box.isEnabled = false
            box.contentDescription = "Wait $remainingSeconds seconds"
        } else {
            lbl.text = "✕"
            box.isEnabled = true
            box.contentDescription = "Close ad"
        }
    }

    private fun dpFloat(v: Float): Float = v * max(1f, context.resources.displayMetrics.density)
    private fun dp(v: Float): Int = max(1, dpFloat(v).roundToInt())

    companion object {
        fun buildInterstitialHtml(
            decision: AdsosClient.Decision,
            styleOverride: AdsosStyleTokens? = null,
            locale: String = "en",
        ): String {
            val style = styleOverride ?: AdsosStyleTokens.resolve(decision, systemDark = true)
            val pack = AdsosClient.COMPLIANCE_I18N_LABELS[locale] ?: AdsosClient.COMPLIANCE_I18N_LABELS["en"]!!
            val adLabel = decision.compliance?.adLabelText?.takeIf { it.isNotBlank() } ?: (pack["adLabel"] ?: "Ad")
            val title = decision.title?.takeIf { it.isNotBlank() } ?: "Sponsored Offer"
            val body = decision.body?.takeIf { it.isNotBlank() } ?: ""
            val cta = decision.cta?.takeIf { it.isNotBlank() } ?: style.ctaLabel
            val promoHtml = decision.promoCode?.takeIf { it.isNotBlank() }?.let {
                "<div class=\"promo\" data-adsos-promo=\"1\">Code: ${AdsosStyleTokens.escapeHtml(it)}</div>"
            } ?: ""
            val safeImg = decision.imageUrl?.takeIf { AdsosMraidBridge.isValidHttpsUrl(it) }
            val imgBlock = if (safeImg != null) {
                "<img class=\"hero\" src=\"${AdsosStyleTokens.escapeHtml(safeImg)}\" alt=\"${AdsosStyleTokens.escapeHtml(title)}\"/>"
            } else {
                ""
            }
            return "<!DOCTYPE html><html><head><meta charset=\"utf-8\">" +
                "<meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">" +
                "<meta http-equiv=\"Content-Security-Policy\" content=\"${AdsosMraidBridge.STATIC_CSP}\">" +
                "<style>:root{${style.toCssVariables()}}" +
                "*{box-sizing:border-box}html,body{margin:0;padding:0;width:100%;height:100%;background:rgba(15,23,42,.86);display:flex;align-items:center;justify-content:center;font-family:var(--adsos-font,system-ui,-apple-system,sans-serif)}" +
                ".card{position:relative;width:340px;max-width:92vw;max-height:92vh;overflow-y:auto;border-radius:16px;background:var(--adsos-bg);color:var(--adsos-text);box-shadow:0 24px 60px rgba(0,0,0,.45)}" +
                ".badge{position:absolute;top:12px;left:12px;padding:3px 10px;border-radius:999px;background:var(--adsos-badge-bg);color:var(--adsos-badge-text);font:600 11px/1.3 var(--adsos-font,system-ui,sans-serif);z-index:4}" +
                ".close{position:absolute;top:8px;right:8px;width:44px;height:44px;border-radius:999px;display:flex;align-items:center;justify-content:center;background:rgba(15,23,42,.78);color:#fff;font:700 14px/1 system-ui,sans-serif;z-index:4}" +
                ".hero{width:100%;height:220px;object-fit:contain;background:#0F172A;display:block}" +
                ".body-wrap{padding:20px;display:flex;flex-direction:column;gap:10px;text-align:center}" +
                ".title{margin:0;font-size:19px;font-weight:700;color:var(--adsos-text)}" +
                ".desc{margin:0;font-size:13px;color:var(--adsos-muted)}" +
                ".promo{display:inline-flex;align-self:center;padding:3px 10px;border-radius:999px;background:#FEF3C7;border:1px solid #D97706;color:#0F172A;font:700 11px/1.3 var(--adsos-font,system-ui,sans-serif)}" +
                ".cta{display:inline-flex;align-items:center;justify-content:center;margin:6px auto 0;padding:10px 24px;min-height:44px;border-radius:999px;background:var(--adsos-cta-bg);color:var(--adsos-cta-text);font:700 14px/1 var(--adsos-font,system-ui,sans-serif);text-decoration:none}" +
                "</style></head><body><section class=\"card\" data-adsos-interstitial=\"1\">" +
                "<div class=\"badge\" data-adsos-compliance=\"1\">${AdsosStyleTokens.escapeHtml(adLabel)} · ⓘ</div>" +
                "<div class=\"close\" data-adsos-close=\"1\">✕</div>" +
                imgBlock +
                "<div class=\"body-wrap\"><h2 class=\"title\">${AdsosStyleTokens.escapeHtml(title)}</h2>" +
                "<p class=\"desc\">${AdsosStyleTokens.escapeHtml(body)}</p>" +
                promoHtml +
                "<span class=\"cta\">${AdsosStyleTokens.escapeHtml(cta)}</span></div></section></body></html>"
        }
    }
}
