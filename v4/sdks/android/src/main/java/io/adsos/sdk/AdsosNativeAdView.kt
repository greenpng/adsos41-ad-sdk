package io.adsos.sdk

import android.content.Context
import android.content.Intent
import android.content.res.Configuration
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.text.TextUtils
import android.util.AttributeSet
import android.view.Gravity
import android.view.View
import android.view.ViewOutlineProvider
import android.webkit.WebView
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import java.util.concurrent.Executors
import kotlin.math.max
import kotlin.math.roundToInt

/**
 * Material-grade commercial Native Editorial Ad card for Android.
 * Applies `adsos.ad-style/v1` L1/L2 tokens (light/dark colors, corner radius, CTA styling,
 * block ordering), renders a sleek translucent top-right AdChoices pill (`Ad · ⓘ`) with
 * an in-card feedback sheet, and exposes [buildNativeCardHtml] for rich WebView rendering.
 */
class AdsosNativeAdView @JvmOverloads constructor(
    context: Context,
    attrs: AttributeSet? = null,
) : FrameLayout(context, attrs) {
    private var client: AdsosClient? = null
    private var activeDecision: AdsosClient.Decision? = null
    private var activeInput: AdsosClient.AdInput? = null
    private var activeStyle: AdsosStyleTokens = AdsosStyleTokens.defaults()
    private var locale: String = "en"
    private var rendered = false
    private var renderedAtMs = 0L
    private val mainHandler = Handler(Looper.getMainLooper())
    private val ioExecutor = Executors.newSingleThreadExecutor()

    private var cardContainer: LinearLayout? = null
    private var titleView: TextView? = null
    private var bodyView: TextView? = null
    private var sponsorView: TextView? = null
    private var promoView: TextView? = null
    private var productsContainer: LinearLayout? = null
    private var ctaView: TextView? = null
    private var mediaView: View? = null
    private var compliancePillView: View? = null
    private var feedbackOverlayView: View? = null
    private var hiddenAfterClickUntilMs: Long = 0L

    fun isHiddenAfterClick(): Boolean = hiddenAfterClickUntilMs > System.currentTimeMillis() && visibility == View.GONE

    var onFilled: ((AdsosClient.Decision) -> Unit)? = null
    var onNoFill: (() -> Unit)? = null
    var onError: ((Throwable) -> Unit)? = null
    var onOpenLanding: ((String) -> Unit)? = null
    var onWhyThisAd: ((String) -> Unit)? = null
    var onReportFeedback: ((AdsosClient.Decision, String, String) -> Unit)? = null
    var onClose: (() -> Unit)? = null

    fun configure(endpoint: String, brandId: String = "", locale: String = "en") {
        client = AdsosClient(endpoint, brandId = brandId)
        this.locale = locale
    }

    fun configure(client: AdsosClient, locale: String = "en") {
        this.client = client
        this.locale = locale
    }

    fun load(input: AdsosClient.AdInput) {
        val c = client ?: return
        activeInput = input
        rendered = false
        ioExecutor.execute {
            runCatching { c.requestAd(input) }.onSuccess { res ->
                mainHandler.post {
                    when (res) {
                        is AdsosClient.AdResult.Filled -> {
                            bindDecision(res.decision)
                            onFilled?.invoke(res.decision)
                        }
                        is AdsosClient.AdResult.NoFill -> {
                            activeDecision = null
                            onNoFill?.invoke()
                        }
                        is AdsosClient.AdResult.Passback -> {
                            activeDecision = null
                            onNoFill?.invoke()
                        }
                    }
                }
            }.onFailure { err ->
                mainHandler.post { onError?.invoke(err) }
            }
        }
    }

    fun bindDecision(decision: AdsosClient.Decision, styleOverride: AdsosStyleTokens? = null) {
        activeDecision = decision
        val systemDark = (context.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES
        val style = styleOverride ?: AdsosStyleTokens.resolve(decision, systemDark)
        activeStyle = style

        removeAllViews()
        feedbackOverlayView = null
        promoView = null
        productsContainer = null
        sponsorView = null
        titleView = null
        bodyView = null
        ctaView = null
        mediaView = null

        val radiusPx = dpFloat(style.cornerRadiusDp)
        val padPx = dp(style.paddingDp)
        val gapPx = dp(style.layout.gapDp)

        background = GradientDrawable().apply {
            shape = GradientDrawable.RECTANGLE
            cornerRadius = radiusPx
            setColor(style.bgColorInt())
            setStroke(dp(1f), style.borderColorInt())
        }
        outlineProvider = ViewOutlineProvider.BACKGROUND
        clipToOutline = true

        val isRowLayout = style.layout.direction == "row"
        val card = LinearLayout(context).apply {
            tag = "adsos-native-card"
            orientation = if (isRowLayout) LinearLayout.HORIZONTAL else LinearLayout.VERTICAL
            gravity = if (isRowLayout) Gravity.CENTER_VERTICAL else Gravity.NO_GRAVITY
            setPadding(padPx, padPx, padPx, padPx)
        }
        cardContainer = card

        val copyColumn: LinearLayout = if (isRowLayout) {
            LinearLayout(context).apply {
                orientation = LinearLayout.VERTICAL
            }
        } else {
            card
        }

        val c = client
        val strings = c?.resolveComplianceUiStrings(decision, locale)
            ?: (AdsosClient.COMPLIANCE_I18N_LABELS[locale] ?: AdsosClient.COMPLIANCE_I18N_LABELS["en"]!!)
        val adLabel = decision.compliance?.adLabelText?.takeIf { it.isNotBlank() }
            ?: strings["adLabel"] ?: "Sponsored"
        val sponsorText = decision.sponsor?.takeIf { it.isNotBlank() }
            ?.let { "$adLabel · $it" } ?: adLabel
        val isWideMedia = decision.width > 0 && decision.height > 0 && (decision.width.toDouble() / decision.height.toDouble()) > 2.2
        val mediaFit = if (isWideMedia) "contain" else "cover"
        val mediaBgHex = if (style.darkMode) "#1E293B" else "#F1F5F9"

        val orderedBlocks = style.layout.sanitizedBlockOrder()
        for (block in orderedBlocks) {
            when (block) {
                "media", "image", "video" -> {
                    val imgUrl = decision.imageUrl?.takeIf { AdsosMraidBridge.isValidHttpsUrl(it) }
                    if (imgUrl != null) {
                        val wv = WebView(context).apply {
                            tag = "adsos-native-media"
                            settings.javaScriptEnabled = false
                            settings.allowFileAccess = false
                            settings.allowContentAccess = false
                            setBackgroundColor(Color.TRANSPARENT)
                            val safeImg = AdsosStyleTokens.escapeHtml(imgUrl)
                            val mediaDoc = "<!DOCTYPE html><html><head><meta charset=\"utf-8\">" +
                                "<meta http-equiv=\"Content-Security-Policy\" content=\"${AdsosMraidBridge.STATIC_CSP}\">" +
                                "<style>html,body{margin:0;padding:0;width:100%;height:100%;overflow:hidden;background:$mediaBgHex}" +
                                "img{width:100%;height:100%;object-fit:$mediaFit;display:block;border-radius:${max(0, (style.cornerRadiusDp - 4f).toInt())}px}</style>" +
                                "</head><body><img src=\"$safeImg\" alt=\"\"/></body></html>"
                            loadDataWithBaseURL(null, mediaDoc, "text/html", "utf-8", null)
                        }
                        mediaView = wv
                        if (isRowLayout) {
                            card.addView(
                                wv,
                                LinearLayout.LayoutParams(dp(108f), dp(108f)).apply {
                                    marginEnd = gapPx
                                },
                            )
                        } else {
                            card.addView(
                                wv,
                                LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(if (isWideMedia) 92f else 156f)).apply {
                                    bottomMargin = gapPx
                                },
                            )
                        }
                    }
                }
                "sponsor", "badge" -> {
                    if (sponsorView == null) {
                        val sv = buildSponsorTextView(sponsorText, style)
                        sponsorView = sv
                        copyColumn.addView(
                            sv,
                            LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply {
                                bottomMargin = dp(4f)
                            },
                        )
                    }
                }
                "title" -> {
                    if (sponsorView == null) {
                        val sv = buildSponsorTextView(sponsorText, style)
                        sponsorView = sv
                        copyColumn.addView(
                            sv,
                            LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply {
                                bottomMargin = dp(4f)
                            },
                        )
                    }
                    val tv = TextView(context).apply {
                        tag = "adsos-native-title"
                        text = decision.title?.takeIf { it.isNotBlank() } ?: "Featured Offer"
                        textSize = 15f
                        typeface = Typeface.DEFAULT_BOLD
                        setTextColor(style.textColorInt())
                        maxLines = 2
                        ellipsize = TextUtils.TruncateAt.END
                    }
                    titleView = tv
                    copyColumn.addView(
                        tv,
                        LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply {
                            bottomMargin = dp(4f)
                        },
                    )
                }
                "body", "text" -> {
                    val bodyCopy = decision.body?.takeIf { it.isNotBlank() }
                    if (bodyCopy != null) {
                        val bv = TextView(context).apply {
                            tag = "adsos-native-body"
                            text = bodyCopy
                            textSize = 13f
                            setTextColor(style.mutedTextColorInt())
                            maxLines = 2
                            ellipsize = TextUtils.TruncateAt.END
                        }
                        bodyView = bv
                        copyColumn.addView(
                            bv,
                            LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply {
                                bottomMargin = gapPx
                            },
                        )
                    }
                }
                "cta" -> {
                    val ctaLabel = decision.cta?.takeIf { it.isNotBlank() } ?: style.ctaLabel
                    val btn = TextView(context).apply {
                        tag = "adsos-native-cta"
                        text = ctaLabel
                        textSize = 13f
                        typeface = Typeface.DEFAULT_BOLD
                        gravity = Gravity.CENTER
                        setTextColor(style.ctaTextColorInt())
                        background = GradientDrawable().apply {
                            shape = GradientDrawable.RECTANGLE
                            cornerRadius = dpFloat(999f)
                            setColor(style.ctaBgColorInt())
                        }
                        minimumHeight = dp(36f)
                        setPadding(dp(16f), dp(8f), dp(16f), dp(8f))
                        setOnClickListener { handleClick() }
                    }
                    ctaView = btn
                    copyColumn.addView(
                        btn,
                        LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT),
                    )
                }
            }
        }

        if (!decision.promoCode.isNullOrBlank()) {
            val pv = TextView(context).apply {
                tag = "adsos-native-promo"
                text = "Code: ${decision.promoCode}"
                textSize = 11f
                typeface = Typeface.DEFAULT_BOLD
                setTextColor(style.accentColorInt())
                background = GradientDrawable().apply {
                    shape = GradientDrawable.RECTANGLE
                    cornerRadius = dpFloat(999f)
                    setColor(0x1A2563EB)
                    setStroke(dp(1f), style.accentColorInt())
                }
                setPadding(dp(10f), dp(4f), dp(10f), dp(4f))
            }
            promoView = pv
            copyColumn.addView(
                pv,
                LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply {
                    topMargin = dp(6f)
                },
            )
        }

        val visibleProducts = decision.products.filter { !it.availability.equals("out_of_stock", ignoreCase = true) }
        if (visibleProducts.isNotEmpty()) {
            val prodRow = LinearLayout(context).apply {
                tag = "adsos-native-products"
                orientation = LinearLayout.HORIZONTAL
            }
            for (item in visibleProducts.take(6)) {
                val itemCard = LinearLayout(context).apply {
                    orientation = LinearLayout.VERTICAL
                    background = GradientDrawable().apply {
                        shape = GradientDrawable.RECTANGLE
                        cornerRadius = dpFloat(10f)
                        setColor(style.bgColorInt())
                        setStroke(dp(1f), style.borderColorInt())
                    }
                    setPadding(dp(8f), dp(7f), dp(8f), dp(7f))
                }
                itemCard.addView(TextView(context).apply {
                    text = item.title.ifEmpty { item.skuId }
                    textSize = 11.5f
                    typeface = Typeface.DEFAULT_BOLD
                    setTextColor(style.textColorInt())
                    maxLines = 2
                    ellipsize = TextUtils.TruncateAt.END
                })
                if (!item.price.isNullOrBlank()) {
                    itemCard.addView(TextView(context).apply {
                        text = item.price
                        textSize = 12f
                        typeface = Typeface.DEFAULT_BOLD
                        setTextColor(if (style.darkMode) 0xFF93C5FD.toInt() else 0xFF1D4ED8.toInt())
                        setPadding(0, dp(3f), 0, 0)
                    })
                }
                if (!item.discountText.isNullOrBlank()) {
                    itemCard.addView(TextView(context).apply {
                        text = item.discountText
                        textSize = 10f
                        typeface = Typeface.DEFAULT_BOLD
                        setTextColor(if (style.darkMode) 0xFF6EE7B7.toInt() else 0xFF047857.toInt())
                        setPadding(0, dp(2f), 0, 0)
                    })
                }
                val skuTarget = item.landingUrl?.takeIf { AdsosMraidBridge.isValidHttpsUrl(it) }
                itemCard.setOnClickListener {
                    handleClick(skuTarget)
                }
                prodRow.addView(
                    itemCard,
                    LinearLayout.LayoutParams(dp(128f), LinearLayout.LayoutParams.WRAP_CONTENT).apply {
                        marginEnd = dp(8f)
                    },
                )
            }
            productsContainer = prodRow
            val scroller = android.widget.HorizontalScrollView(context).apply {
                isHorizontalScrollBarEnabled = false
                addView(prodRow)
            }
            copyColumn.addView(
                scroller,
                LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply {
                    topMargin = dp(8f)
                },
            )
        }

        if (isRowLayout) {
            card.addView(copyColumn, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f))
        }

        card.setOnClickListener { handleClick() }
        addView(card, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT))

        // In-frame translucent corner AdChoices pill (#B30F172A, 12dp radius).
        val badgeText = decision.compliance?.adLabelText?.takeIf { it.isNotBlank() } ?: (strings["adLabel"] ?: "Ad")
        val pill = LinearLayout(context).apply {
            tag = "adsos-native-compliance-pill"
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            background = GradientDrawable().apply {
                shape = GradientDrawable.RECTANGLE
                cornerRadius = dpFloat(12f)
                setColor(style.badgeBgColorInt())
            }
            setPadding(dp(8f), dp(2f), dp(8f), dp(2f))
            setOnClickListener { openFeedbackOverlay() }
        }
        pill.addView(TextView(context).apply {
            text = badgeText
            textSize = 10f
            typeface = Typeface.DEFAULT_BOLD
            setTextColor(style.badgeTextColorInt())
            setPadding(0, 0, dp(4f), 0)
        })
        pill.addView(TextView(context).apply {
            text = "ⓘ"
            textSize = 11f
            setTextColor(style.badgeTextColorInt())
            contentDescription = strings["reportOrMute"] ?: "Report / Mute"
        })
        compliancePillView = pill
        addView(
            pill,
            LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT, Gravity.TOP or Gravity.END).apply {
                topMargin = dp(6f)
                marginEnd = dp(6f)
            },
        )

        val needsPixelGate = decision.zoneControls?.appNativeRequireViewport1px == true
        val visibleRect = android.graphics.Rect()
        val hasViewportPixel = isAttachedToWindow && visibility == View.VISIBLE && (width <= 0 || getGlobalVisibleRect(visibleRect))
        if (!rendered && !decision.passback && (!needsPixelGate || hasViewportPixel)) {
            rendered = true
            renderedAtMs = System.currentTimeMillis()
            if (c != null) {
                ioExecutor.execute { runCatching { c.trackImpression(decision, rendered = true) } }
            }
        }
    }

    fun isImpressionTracked(): Boolean = rendered

    private fun buildSponsorTextView(text: String, style: AdsosStyleTokens): TextView =
        TextView(context).apply {
            tag = "adsos-native-sponsor"
            this.text = text
            textSize = 11f
            typeface = Typeface.DEFAULT_BOLD
            setTextColor(style.mutedTextColorInt())
            maxLines = 1
            ellipsize = TextUtils.TruncateAt.END
        }

    fun handleClick(overrideTarget: String? = null) {
        val d = activeDecision ?: return
        val c = client
        val elapsed = if (renderedAtMs > 0L) max(0L, System.currentTimeMillis() - renderedAtMs) else 0L
        val plan = c?.resolveDualTrackClick(d)
        val safeOverride = overrideTarget?.takeIf { AdsosMraidBridge.isValidHttpsUrl(it) }
        val target = safeOverride ?: plan?.url ?: c?.resolveSafeLanding(d) ?: d.resolvedLandingUrl ?: d.landingUrl
        val bypassesRedirect = safeOverride != null && plan != null && !plan.shouldPostAsyncClick
        if (c != null && (plan == null || plan.shouldPostAsyncClick || bypassesRedirect)) {
            ioExecutor.execute { runCatching { c.trackClick(d, elapsed, 10000, true) } }
        }
        if (d.hideAfterClickSec > 0) {
            hiddenAfterClickUntilMs = System.currentTimeMillis() + d.hideAfterClickSec * 1000L
            visibility = View.GONE
        }
        if (!target.isNullOrBlank()) {
            if (onOpenLanding != null) {
                onOpenLanding?.invoke(target)
            } else {
                runCatching {
                    val intent = Intent(Intent.ACTION_VIEW, Uri.parse(target)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    context.startActivity(intent)
                }
            }
        }
    }

    fun openFeedbackOverlay() {
        val d = activeDecision ?: return
        closeFeedbackOverlay()
        val panel = LinearLayout(context).apply {
            tag = "adsos-native-feedback-overlay"
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            background = GradientDrawable().apply {
                shape = GradientDrawable.RECTANGLE
                cornerRadius = dpFloat(activeStyle.cornerRadiusDp)
                setColor(0xEB0F172A.toInt())
            }
            setPadding(dp(12f), dp(12f), dp(12f), dp(12f))
            isClickable = true
        }
        panel.addView(TextView(context).apply {
            text = "Ad feedback"
            textSize = 12f
            typeface = Typeface.DEFAULT_BOLD
            setTextColor(0xFFF8FAFC.toInt())
            setPadding(0, 0, 0, dp(8f))
        })
        val row = LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER
        }
        for ((label, reason, action) in listOf(
            Triple("Mute ad", "repetitive", "mute"),
            Triple("Misleading", "misleading", "report"),
            Triple("Irrelevant", "irrelevant", "report"),
        )) {
            row.addView(
                TextView(context).apply {
                    tag = "adsos-native-feedback-$reason"
                    text = label
                    textSize = 11f
                    typeface = Typeface.DEFAULT_BOLD
                    setTextColor(0xFFF8FAFC.toInt())
                    background = GradientDrawable().apply {
                        shape = GradientDrawable.RECTANGLE
                        cornerRadius = dpFloat(999f)
                        setColor(0xFF1E293B.toInt())
                        setStroke(dp(1f), 0xFF475569.toInt())
                    }
                    setPadding(dp(10f), dp(6f), dp(10f), dp(6f))
                    setOnClickListener { submitFeedback(d, reason, action) }
                },
                LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.WRAP_CONTENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT,
                ).apply { marginEnd = dp(6f) },
            )
        }
        panel.addView(row)
        feedbackOverlayView = panel
        addView(panel, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
    }

    fun closeFeedbackOverlay() {
        val existing = feedbackOverlayView ?: return
        removeView(existing)
        feedbackOverlayView = null
    }

    fun submitFeedback(decision: AdsosClient.Decision? = activeDecision, reasonCode: String = "misleading", action: String = "report") {
        val targetDecision = decision ?: return
        val c = client
        val inp = activeInput
        if (c != null) {
            ioExecutor.execute {
                runCatching {
                    c.reportAdFeedback(
                        decision = targetDecision,
                        reasonCode = reasonCode,
                        action = action,
                        siteId = inp?.siteId ?: "",
                        zoneId = inp?.zoneId ?: "",
                        publisherId = inp?.publisherId ?: "",
                        userKey = inp?.userKey ?: "",
                    )
                }
            }
        }
        visibility = View.GONE
        onReportFeedback?.invoke(targetDecision, reasonCode, action)
        onClose?.invoke()
    }

    fun onDestroy() {
        val d = activeDecision
        val c = client
        if (d != null && c != null && !rendered && !d.passback) {
            ioExecutor.execute { runCatching { c.releaseOnNoRender(d, "native_view_destroyed") } }
        }
        activeDecision = null
    }

    internal fun getTitleView(): TextView? = titleView
    internal fun getBodyView(): TextView? = bodyView
    internal fun getSponsorView(): TextView? = sponsorView
    internal fun getPromoView(): TextView? = promoView
    internal fun getProductsContainer(): LinearLayout? = productsContainer
    internal fun getCtaView(): TextView? = ctaView
    internal fun getCompliancePillView(): View? = compliancePillView
    internal fun getFeedbackOverlayView(): View? = feedbackOverlayView
    internal fun getActiveStyle(): AdsosStyleTokens = activeStyle

    private fun dpFloat(v: Float): Float = v * max(1f, context.resources.displayMetrics.density)
    private fun dp(v: Float): Int = max(1, dpFloat(v).roundToInt())

    companion object {
        /**
         * Renders a crisp, scriptless commercial editorial Native Ad HTML document conforming to
         * `adsos.ad-style/v1` L1/L2 tokens for sandboxed WebView presentation and visual verification.
         */
        fun buildNativeCardHtml(
            decision: AdsosClient.Decision,
            styleOverride: AdsosStyleTokens? = null,
            locale: String = "en",
        ): String {
            val style = styleOverride ?: AdsosStyleTokens.resolve(decision)
            val pack = AdsosClient.COMPLIANCE_I18N_LABELS[locale] ?: AdsosClient.COMPLIANCE_I18N_LABELS["en"]!!
            val adLabel = decision.compliance?.adLabelText?.takeIf { it.isNotBlank() } ?: (pack["adLabel"] ?: "Sponsored")
            val sponsor = decision.sponsor?.takeIf { it.isNotBlank() }?.let { "$adLabel · $it" } ?: adLabel
            val title = decision.title?.takeIf { it.isNotBlank() } ?: "Featured Offer"
            val body = decision.body?.takeIf { it.isNotBlank() } ?: ""
            val cta = decision.cta?.takeIf { it.isNotBlank() } ?: style.ctaLabel
            val promoHtml = decision.promoCode?.takeIf { it.isNotBlank() }?.let {
                "<div class=\"promo\" data-adsos-promo=\"1\">Code: ${AdsosStyleTokens.escapeHtml(it)}</div>"
            } ?: ""
            val productsHtml = run {
                val activeProds = decision.products.filter { !it.availability.equals("out_of_stock", ignoreCase = true) }
                if (activeProds.isNotEmpty()) {
                    val cards = activeProds.take(6).joinToString("") { p ->
                        val pTitle = AdsosStyleTokens.escapeHtml(p.title.ifEmpty { p.skuId })
                        val pImg = p.imageUrl?.takeIf { AdsosMraidBridge.isValidHttpsUrl(it) }?.let {
                            "<img class=\"p-img\" src=\"${AdsosStyleTokens.escapeHtml(it)}\" alt=\"$pTitle\"/>"
                        } ?: ""
                        val pPrice = p.price?.let { "<span class=\"p-price\">${AdsosStyleTokens.escapeHtml(it)}</span>" } ?: ""
                        val pDisc = p.discountText?.let { "<span class=\"p-disc\">${AdsosStyleTokens.escapeHtml(it)}</span>" } ?: ""
                        "<div class=\"p-item\" data-sku=\"${AdsosStyleTokens.escapeHtml(p.skuId)}\">$pImg<div class=\"p-title\">$pTitle</div><div class=\"p-meta\">$pPrice$pDisc</div></div>"
                    }
                    "<div class=\"products\" data-adsos-products=\"1\">$cards</div>"
                } else {
                    ""
                }
            }
            val safeImg = decision.imageUrl?.takeIf { AdsosMraidBridge.isValidHttpsUrl(it) }
            val safeHref = (decision.clickRedirectUrl ?: decision.resolvedLandingUrl ?: decision.landingUrl)
                .takeIf { AdsosMraidBridge.isValidHttpsUrl(it) }
            val dir = if (style.layout.direction == "row") "row" else "column"
            val isWideBanner = decision.width > 0 && decision.height > 0 && (decision.width.toDouble() / decision.height.toDouble()) > 2.2
            val mediaBg = if (style.darkMode) "#1E293B" else "#F1F5F9"
            val imgFit = if (isWideBanner) "contain" else "cover"
            val imgHeightCss = if (dir == "row") "112px" else if (isWideBanner) "auto" else "156px"

            val mediaHtml = if (safeImg != null) {
                "<div class=\"media\"><img src=\"${AdsosStyleTokens.escapeHtml(safeImg)}\" alt=\"${AdsosStyleTokens.escapeHtml(title)}\"/></div>"
            } else {
                ""
            }
            val bodyHtml = if (body.isNotEmpty()) {
                "<p class=\"body\">${AdsosStyleTokens.escapeHtml(body)}</p>"
            } else {
                ""
            }
            val ctaInner = AdsosStyleTokens.escapeHtml(cta)
            val ctaHtml = if (safeHref != null) {
                "<a class=\"cta\" href=\"${AdsosStyleTokens.escapeHtml(safeHref)}\" target=\"_blank\" rel=\"noopener noreferrer\">$ctaInner</a>"
            } else {
                "<span class=\"cta\">$ctaInner</span>"
            }
            return "<!DOCTYPE html><html><head><meta charset=\"utf-8\">" +
                "<meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">" +
                "<meta http-equiv=\"Content-Security-Policy\" content=\"${AdsosMraidBridge.STATIC_CSP}\">" +
                "<style>:root{${style.toCssVariables()}}" +
                "*{box-sizing:border-box}html,body{margin:0;padding:0;background:transparent;font-family:var(--adsos-font,system-ui,-apple-system,sans-serif)}" +
                ".card{position:relative;display:flex;flex-direction:$dir;gap:${style.layout.gapDp.toInt()}px;" +
                "background:var(--adsos-bg);color:var(--adsos-text);border:1px solid var(--adsos-border);" +
                "border-radius:var(--adsos-radius);padding:var(--adsos-pad);overflow:hidden}" +
                ".badge{position:absolute;top:6px;right:6px;background:var(--adsos-badge-bg);color:var(--adsos-badge-text);" +
                "border-radius:999px;padding:2px 8px;font:600 10px/1.3 var(--adsos-font,system-ui,sans-serif);z-index:5}" +
                ".media{flex:0 0 auto;${if (dir == "row") "width:124px;" else ""}border-radius:${max(0, style.cornerRadiusDp.toInt() - 4)}px;overflow:hidden;background:$mediaBg}" +
                ".media img{width:100%;height:$imgHeightCss;object-fit:$imgFit;display:block}" +
                ".content{display:flex;flex-direction:column;gap:6px;min-width:0;flex:1}" +
                ".sponsor{font-size:11px;font-weight:600;color:var(--adsos-muted);padding-right:56px}" +
                ".title{margin:0;font-size:15px;font-weight:700;line-height:1.3;color:var(--adsos-text)}" +
                ".body{margin:0;font-size:13px;line-height:1.4;color:var(--adsos-muted)}" +
                ".cta{display:inline-flex;align-items:center;justify-content:center;align-self:flex-start;padding:8px 16px;" +
                "border-radius:999px;background:var(--adsos-cta-bg);color:var(--adsos-cta-text);font:700 13px/1.2 var(--adsos-font,system-ui,sans-serif);text-decoration:none}" +
                ".promo{display:inline-flex;align-self:flex-start;padding:3px 10px;border-radius:999px;background:#FEF3C7;border:1px solid #D97706;color:#0F172A;font:700 11px/1.3 var(--adsos-font,system-ui,sans-serif)}" +
                ".products{display:flex;gap:8px;overflow-x:auto;padding-bottom:2px}.p-item{flex:0 0 124px;padding:6px;border-radius:10px;border:1px solid var(--adsos-border);background:var(--adsos-bg);font-size:11px;display:flex;flex-direction:column;gap:4px}.p-img{width:100%;height:68px;object-fit:contain;border-radius:6px;background:$mediaBg;display:block}.p-title{font-weight:700;color:var(--adsos-text);line-height:1.25}.p-meta{display:flex;gap:6px;align-items:center}.p-price{font-weight:700;color:${if (style.darkMode) "#93C5FD" else "#1D4ED8"}}.p-disc{color:${if (style.darkMode) "#6EE7B7" else "#047857"};font-weight:700}" +
                "</style></head><body><article class=\"card\" data-adsos-native=\"1\" data-dir=\"$dir\">" +
                "<div class=\"badge\" data-adsos-compliance=\"1\">${AdsosStyleTokens.escapeHtml(adLabel)} · ⓘ</div>" +
                mediaHtml +
                "<div class=\"content\"><div class=\"sponsor\">${AdsosStyleTokens.escapeHtml(sponsor)}</div>" +
                "<h3 class=\"title\">${AdsosStyleTokens.escapeHtml(title)}</h3>" +
                bodyHtml + promoHtml + productsHtml + ctaHtml + "</div></article></body></html>"
        }
    }
}
