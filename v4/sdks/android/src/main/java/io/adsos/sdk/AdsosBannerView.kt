package io.adsos.sdk

import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.graphics.Rect
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.util.AttributeSet
import android.view.Gravity
import android.view.View
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import kotlin.math.max
import kotlin.math.roundToInt

/**
 * AdsOS 4.0 Android lifecycle-aware banner container.
 * Gates impression emission strictly on WebView load completion (calling releaseOnNoRender on
 * load failure or early destroy), renders sanitized passback HTML with zero billing beacons,
 * measures real Rect intersection against window bounds, tracks clicks + safe landing URLs,
 * and exposes localized Ad / Why this ad / Do Not Sell / Report-Mute / Close controls.
 */
class AdsosBannerView @JvmOverloads constructor(
    context: Context,
    attrs: AttributeSet? = null,
) : FrameLayout(context, attrs) {
    private var client: AdsosClient? = null
    private var activeDecision: AdsosClient.Decision? = null
    private var activeInput: AdsosClient.AdInput? = null
    private var foreground = true
    private var assetLoaded = false
    private var rendered = false
    private var renderFailed = false
    private var passbackActive = false
    private var anchored = false
    private var viewAnchorSig: String = ""
    private var firstViewableAt: String = ""
    private var continuousVisibleMs = 0L
    private var renderedAtMs = 0L
    private var lastTickAtMs = 0L
    var requireViewportPixelForImpression: Boolean = false
    private val mainHandler = Handler(Looper.getMainLooper())
    private var webView: WebView? = null
    private var locale: String = "en"
    private val ioExecutor = java.util.concurrent.Executors.newSingleThreadExecutor()

    var onWhyThisAd: ((String) -> Unit)? = null
    var onDoNotSell: ((AdsosClient.Decision) -> Unit)? = null
    var onReportFeedback: ((AdsosClient.Decision, String, String) -> Unit)? = null
    var onOpenLanding: ((String) -> Unit)? = null
    var onPassback: ((String) -> Unit)? = null
    var onClose: (() -> Unit)? = null

    private fun requiresPixelGate(decision: AdsosClient.Decision): Boolean =
        requireViewportPixelForImpression || decision.format.equals("native_feed", ignoreCase = true)

    fun hasAtLeastOneVisiblePixel(): Boolean = computeVisibleRatioBps() > 0

    private val viewabilityPoller = object : Runnable {
        override fun run() {
            val d = activeDecision ?: return
            val c = client ?: return
            if (!assetLoaded || renderFailed || passbackActive) return

            val ratioBps = computeVisibleRatioBps()
            if (!rendered) {
                if (foreground && isShown && hasWindowFocus() && ratioBps > 0) {
                    emitGatedImpression(c, d)
                } else {
                    mainHandler.postDelayed(this, 100L)
                    return
                }
            }

            val minBps = if (d.width * d.height >= 242_500) 3000 else 5000
            val minVisibleMs = if (d.kind.equals("video", ignoreCase = true) || !d.videoUrl.isNullOrEmpty()) 2050L else 1050L
            val visibleNow = foreground && isShown && hasWindowFocus() && ratioBps >= minBps
            val nowMs = System.currentTimeMillis()
            if (visibleNow) {
                if (!anchored) {
                    anchored = true
                    lastTickAtMs = nowMs
                    val sig = viewAnchorSig.ifEmpty { d.viewAnchorToken.orEmpty() }
                    ioExecutor.execute {
                        runCatching {
                            val res = c.trackViewabilityWithAnchor(d, ratioBps, 0L, true, sig, firstViewableAt)
                            if (res.viewAnchorSig.isNotEmpty()) {
                                viewAnchorSig = res.viewAnchorSig
                                firstViewableAt = res.firstViewableAt
                            }
                        }
                    }
                } else {
                    continuousVisibleMs += max(0L, nowMs - lastTickAtMs)
                    lastTickAtMs = nowMs
                    if (continuousVisibleMs >= minVisibleMs) {
                        val elapsed = continuousVisibleMs
                        val sig = viewAnchorSig.ifEmpty { d.viewAnchorToken.orEmpty() }
                        val firstAt = firstViewableAt
                        ioExecutor.execute {
                            runCatching { c.trackViewabilityWithAnchor(d, ratioBps, elapsed, true, sig, firstAt) }
                        }
                        return
                    }
                }
            } else {
                continuousVisibleMs = 0L
                lastTickAtMs = nowMs
            }
            mainHandler.postDelayed(this, 100L)
        }
    }

    private fun emitGatedImpression(c: AdsosClient, d: AdsosClient.Decision) {
        if (rendered || renderFailed || passbackActive) return
        rendered = true
        renderedAtMs = System.currentTimeMillis()
        ioExecutor.execute {
            runCatching {
                val res = c.trackImpressionWithAnchor(d, rendered = true)
                if (res.viewAnchorSig.isNotEmpty()) {
                    viewAnchorSig = res.viewAnchorSig
                    firstViewableAt = res.firstViewableAt
                }
            }
        }
    }

    fun configure(endpoint: String, brandId: String = "", locale: String = "en") {
        client = AdsosClient(endpoint, brandId = brandId)
        this.locale = locale
    }

    fun load(input: AdsosClient.AdInput, onNoFill: (() -> Unit)? = null, onError: ((Throwable) -> Unit)? = null) {
        val c = client ?: return
        activeInput = input
        assetLoaded = false
        rendered = false
        renderFailed = false
        passbackActive = false
        anchored = false
        viewAnchorSig = ""
        firstViewableAt = ""
        continuousVisibleMs = 0L
        renderedAtMs = 0L
        mainHandler.removeCallbacks(viewabilityPoller)

        ioExecutor.execute {
            runCatching { c.requestAd(input) }.onSuccess { res ->
                mainHandler.post {
                    when (res) {
                        is AdsosClient.AdResult.NoFill -> {
                            activeDecision = null
                            onNoFill?.invoke()
                        }
                        is AdsosClient.AdResult.Passback -> {
                            activeDecision = null
                            passbackActive = true
                            renderPassbackIntoWebView(res.passbackHtml)
                            onPassback?.invoke(res.passbackHtml)
                        }
                        is AdsosClient.AdResult.Filled -> {
                            activeDecision = res.decision
                            renderIntoWebView(res.decision)
                        }
                    }
                }
            }.onFailure { err ->
                mainHandler.post { onError?.invoke(err) }
            }
        }
    }

    private fun renderPassbackIntoWebView(passbackHtml: String) {
        removeAllViews()
        val wv = WebView(context).apply {
            settings.javaScriptEnabled = false
            settings.allowFileAccess = false
            settings.allowContentAccess = false
            tag = "adsos-passback"
        }
        webView = wv
        addView(wv, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
        val safeDoc = "<!DOCTYPE html><html><head><meta charset=\"utf-8\">" +
            "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; style-src 'unsafe-inline'; img-src https: data:; base-uri 'none'\">" +
            "<style>html,body{margin:0;padding:0;overflow:hidden}</style></head><body>" +
            AdsosClient.sanitizePassbackHtml(passbackHtml) + "</body></html>"
        wv.loadDataWithBaseURL(null, safeDoc, "text/html", "utf-8", null)
    }

    private fun handleCreativeTap(decision: AdsosClient.Decision) {
        val c = client ?: return
        if (passbackActive) return
        val elapsed = if (renderedAtMs > 0L) max(0L, System.currentTimeMillis() - renderedAtMs) else 0L
        val ratio = computeVisibleRatioBps()
        val pageVis = foreground
        val clickPlan = c.resolveDualTrackClick(decision) ?: return
        if (clickPlan.shouldPostAsyncClick) {
            ioExecutor.execute {
                runCatching { c.trackClick(decision, elapsed, ratio, pageVis) }
            }
        }
        val safeUrl = clickPlan.url
        if (onOpenLanding != null) {
            onOpenLanding?.invoke(safeUrl)
        } else {
            runCatching {
                val intent = Intent(Intent.ACTION_VIEW, Uri.parse(safeUrl))
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                context.startActivity(intent)
            }
        }
    }

    private fun renderIntoWebView(decision: AdsosClient.Decision) {
        removeAllViews()
        viewAnchorSig = decision.viewAnchorToken.orEmpty()
        val wv = WebView(context).apply {
            settings.javaScriptEnabled = false
            settings.allowFileAccess = false
            settings.allowContentAccess = false
            setOnClickListener { handleCreativeTap(decision) }
            webViewClient = object : WebViewClient() {
                override fun onPageFinished(view: WebView?, url: String?) {
                    if (renderFailed || assetLoaded || passbackActive || activeDecision != decision) return
                    assetLoaded = true
                    val c = client
                    if (c != null && (!requiresPixelGate(decision) || hasAtLeastOneVisiblePixel())) {
                        emitGatedImpression(c, decision)
                    }
                    mainHandler.post(viewabilityPoller)
                }

                override fun onReceivedError(view: WebView?, request: WebResourceRequest?, error: WebResourceError?) {
                    if (request == null || request.isForMainFrame) {
                        failRender(decision, "asset_load_error")
                    }
                }

                override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                    handleCreativeTap(decision)
                    return true
                }
            }
        }
        webView = wv
        addView(wv, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
        renderComplianceOverlay(decision)
        val bodyHtml = decision.html ?: if (!decision.imageUrl.isNullOrEmpty()) {
            "<img src=\"${decision.imageUrl}\" style=\"width:100%;height:100%;object-fit:contain;display:block\"/>"
        } else {
            ""
        }
        val safeDoc = "<!DOCTYPE html><html><head><meta charset=\"utf-8\">" +
            "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; style-src 'unsafe-inline'; img-src https: data:; base-uri 'none'\">" +
            "<style>html,body{margin:0;padding:0;overflow:hidden}</style></head><body>" +
            bodyHtml + "</body></html>"
        wv.loadDataWithBaseURL(null, safeDoc, "text/html", "utf-8", null)
    }

    private fun renderComplianceOverlay(decision: AdsosClient.Decision) {
        val comp = decision.compliance ?: return
        val c = client ?: return
        val strings = c.resolveComplianceUiStrings(decision, locale)
        val bar = LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setBackgroundColor(Color.argb(200, 15, 23, 42))
            setPadding(8, 4, 8, 4)
        }
        if (comp.adLabelRequired || comp.adLabelText.isNotEmpty()) {
            bar.addView(TextView(context).apply {
                text = strings["adLabel"] ?: comp.adLabelText
                setTextColor(Color.WHITE)
                textSize = 10f
                setPadding(0, 0, 12, 0)
            })
        }
        if (comp.aiGenerated) {
            bar.addView(TextView(context).apply {
                text = strings["aiLabel"] ?: comp.aiDisclosureText
                setTextColor(Color.LTGRAY)
                textSize = 10f
                setPadding(0, 0, 12, 0)
            })
        }
        if (comp.whyThisAdRequired && comp.whyThisAdUrl.isNotEmpty()) {
            bar.addView(TextView(context).apply {
                text = strings["whyThisAd"] ?: "Why this ad"
                setTextColor(Color.CYAN)
                textSize = 10f
                setPadding(0, 0, 12, 0)
                setOnClickListener {
                    if (comp.whyThisAdUrl.startsWith("https://") || comp.whyThisAdUrl.startsWith("http://")) {
                        onWhyThisAd?.invoke(comp.whyThisAdUrl)
                    }
                }
            })
        }
        if (comp.doNotSellLink) {
            bar.addView(TextView(context).apply {
                text = strings["doNotSell"] ?: "Do Not Sell My Info"
                setTextColor(Color.LTGRAY)
                textSize = 10f
                setPadding(0, 0, 12, 0)
                setOnClickListener {
                    onDoNotSell?.invoke(decision)
                }
            })
        }
        bar.addView(TextView(context).apply {
            text = strings["reportOrMute"] ?: "Report / Mute"
            setTextColor(Color.LTGRAY)
            textSize = 10f
            setPadding(0, 0, 12, 0)
            setOnClickListener {
                submitAdFeedback(decision, "misleading", "report")
            }
        })
        if (comp.oneClickCloseRequired) {
            bar.addView(Button(context).apply {
                text = "×"
                textSize = 11f
                contentDescription = "Close ad"
                setOnClickListener {
                    visibility = View.GONE
                    if (!rendered && !renderFailed && !passbackActive) {
                        ioExecutor.execute { runCatching { c.releaseOnNoRender(decision, "user_closed") } }
                    }
                    onClose?.invoke()
                }
            })
        }
        if (bar.childCount > 0) {
            addView(bar, LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT, Gravity.TOP or Gravity.END))
        }
    }

    fun submitAdFeedback(
        decision: AdsosClient.Decision? = activeDecision,
        reasonCode: String = "misleading",
        action: String = "report",
        comment: String = "",
    ) {
        val d = decision ?: return
        val c = client ?: return
        val inp = activeInput
        visibility = View.GONE
        mainHandler.removeCallbacks(viewabilityPoller)
        ioExecutor.execute {
            runCatching {
                c.reportAdFeedback(
                    decision = d,
                    reasonCode = reasonCode,
                    action = action,
                    comment = comment,
                    siteId = inp?.siteId ?: "",
                    zoneId = inp?.zoneId ?: "",
                    publisherId = inp?.publisherId ?: "",
                    userKey = inp?.userKey ?: "",
                )
            }
        }
        onReportFeedback?.invoke(d, reasonCode, action)
    }

    private fun failRender(decision: AdsosClient.Decision, reason: String) {
        if (renderFailed || rendered || passbackActive) return
        renderFailed = true
        mainHandler.removeCallbacks(viewabilityPoller)
        ioExecutor.execute {
            runCatching { client?.releaseOnNoRender(decision, reason) }
        }
    }

    fun computeVisibleRatioBps(): Int {
        if (width <= 0 || height <= 0 || !isAttachedToWindow || visibility != View.VISIBLE) {
            return 0
        }
        val visibleRect = Rect()
        if (!getGlobalVisibleRect(visibleRect)) {
            return 0
        }
        val totalArea = width.toDouble() * height.toDouble()
        val visibleArea = max(0, visibleRect.width()).toDouble() * max(0, visibleRect.height()).toDouble()
        if (totalArea <= 0.0) return 0
        return ((visibleArea / totalArea) * 10000.0).roundToInt().coerceIn(0, 10000)
    }

    override fun onWindowVisibilityChanged(visibility: Int) {
        super.onWindowVisibilityChanged(visibility)
        if (visibility != View.VISIBLE) {
            onBackground()
        } else {
            onForeground()
        }
    }

    fun onForeground() {
        foreground = true
        lastTickAtMs = System.currentTimeMillis()
        if (rendered && !renderFailed && !passbackActive && activeDecision != null) {
            mainHandler.removeCallbacks(viewabilityPoller)
            mainHandler.post(viewabilityPoller)
        }
    }

    fun onBackground() {
        foreground = false
        continuousVisibleMs = 0L
        mainHandler.removeCallbacks(viewabilityPoller)
    }

    fun onDestroy() {
        mainHandler.removeCallbacks(viewabilityPoller)
        val d = activeDecision
        val c = client
        if (d != null && c != null && !rendered && !passbackActive) {
            ioExecutor.execute {
                runCatching { c.releaseOnNoRender(d, "view_destroyed") }
            }
        }
        webView?.destroy()
        webView = null
        activeDecision = null
    }

    fun isForeground(): Boolean = foreground
}
