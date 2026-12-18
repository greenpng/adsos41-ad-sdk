package io.adsos.sdk

import android.annotation.SuppressLint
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
import android.webkit.JavascriptInterface
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import java.net.URI
import kotlin.math.max
import kotlin.math.roundToInt

/**
 * Sandboxed MRAID 3.0 bridge generator and strict URL validator for rich-media HTML5/MRAID creatives.
 * Static image/HTML/text banners remain strictly scriptless (`javaScriptEnabled = false`, no-script CSP).
 */
object AdsosMraidBridge {
    const val MRAID_VERSION = "3.0"
    const val STATIC_CSP = "default-src 'none'; style-src 'unsafe-inline'; img-src https: data:; base-uri 'none'"
    const val MRAID_CSP = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src https: data:; media-src https:; base-uri 'none'; form-action 'none'"

    data class CreativeDocument(
        val html: String,
        val mraidEnabled: Boolean,
        val csp: String,
    )

    fun isRichMediaKind(kind: String?): Boolean {
        val norm = kind?.trim()?.lowercase().orEmpty()
        return norm == "html5" || norm == "html5_bundle" || norm == "mraid"
    }

    fun shouldEnableMraid(decision: AdsosClient.Decision, allowRichMediaMraid: Boolean): Boolean =
        allowRichMediaMraid && isRichMediaKind(decision.kind)

    fun resolvePlacementType(decision: AdsosClient.Decision): String =
        if (decision.format.trim().lowercase().contains("interstitial")) "interstitial" else "inline"

    /**
     * Strictly validates that an MRAID open/expand URL is a well-formed `https://` URL
     * without control characters, whitespace, credentials, or dangerous schemes.
     */
    fun isValidHttpsUrl(rawUrl: String?): Boolean {
        val trimmed = rawUrl?.trim().orEmpty()
        if (trimmed.isEmpty() || trimmed.length > 2048) return false
        for (ch in trimmed) {
            if (ch <= ' ' || ch == '\u007f') return false
        }
        if (!trimmed.startsWith("https://", ignoreCase = true)) return false
        return runCatching {
            val uri = URI(trimmed)
            uri.scheme.equals("https", ignoreCase = true) &&
                !uri.host.isNullOrBlank() &&
                uri.userInfo == null
        }.getOrDefault(false)
    }

    fun buildBridgeScript(
        placementType: String,
        width: Int = 320,
        height: Int = 50,
        initiallyViewable: Boolean = false,
    ): String {
        val safePlacement = if (placementType == "interstitial") "interstitial" else "inline"
        val safeW = max(0, width)
        val safeH = max(0, height)
        val initVis = if (initiallyViewable) "true" else "false"
        return """
(function(){
  'use strict';
  if (window.mraid) return;
  var VALID_EVENTS = { ready: true, viewableChange: true, stateChange: true, sizeChange: true, error: true };
  var state = 'loading';
  var placementType = '$safePlacement';
  var viewable = $initVis;
  var customClose = false;
  var curW = $safeW;
  var curH = $safeH;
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
    if (!s || s.length > 2048 || /[\s\u0000-\u001f\u007f]/.test(s)) return false;
    if (!/^https:\/\//i.test(s)) return false;
    try {
      var u = new URL(s);
      return u.protocol === 'https:' && !!u.hostname && !u.username && !u.password;
    } catch (_) {
      return false;
    }
  }

  function nativeBridge() {
    return (typeof window.__adsosMraidNative === 'object' && window.__adsosMraidNative) ? window.__adsosMraidNative : null;
  }

  var mraid = {
    getVersion: function() { return '$MRAID_VERSION'; },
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
      var nb = nativeBridge();
      if (nb && typeof nb.open === 'function') {
        nb.open(String(url).trim());
      }
      return true;
    },
    close: function() {
      var next = state === 'expanded' ? 'default' : (state === 'default' ? 'hidden' : state);
      if (next !== state) {
        state = next;
        emit('stateChange', state);
        if (state === 'default') emit('sizeChange', curW, curH);
      }
      var nb = nativeBridge();
      if (nb && typeof nb.close === 'function') nb.close();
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
      var nb = nativeBridge();
      if (nb && typeof nb.expand === 'function') nb.expand(url ? String(url).trim() : '');
      return true;
    },
    useCustomClose: function(flag) {
      customClose = Boolean(flag);
      expandProps.useCustomClose = customClose;
      var nb = nativeBridge();
      if (nb && typeof nb.useCustomClose === 'function') nb.useCustomClose(customClose);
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
        """.trimIndent()
    }

    fun buildCreativeDocument(decision: AdsosClient.Decision, allowRichMediaMraid: Boolean): CreativeDocument {
        val mraidEnabled = shouldEnableMraid(decision, allowRichMediaMraid)
        val csp = if (mraidEnabled) MRAID_CSP else STATIC_CSP
        val bodyHtml = decision.html ?: if (!decision.imageUrl.isNullOrEmpty()) {
            "<img src=\"${decision.imageUrl}\" style=\"width:100%;height:100%;object-fit:contain;display:block\"/>"
        } else {
            ""
        }
        val bridgeTag = if (mraidEnabled) {
            "<script>${buildBridgeScript(resolvePlacementType(decision), decision.width, decision.height)}</script>"
        } else {
            ""
        }
        val doc = "<!DOCTYPE html><html><head><meta charset=\"utf-8\">" +
            "<meta http-equiv=\"Content-Security-Policy\" content=\"$csp\">" +
            "<style>html,body{margin:0;padding:0;overflow:hidden}</style>" +
            bridgeTag +
            "</head><body>" + bodyHtml + "</body></html>"
        return CreativeDocument(html = doc, mraidEnabled = mraidEnabled, csp = csp)
    }
}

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
    /**
     * Opt-in sandboxed MRAID 3.0 JS bridge toggle.
     * Even when true (default), JavaScript & MRAID 3.0 are strictly enabled ONLY for rich-media
     * creatives (`kind` in `html5`, `html5_bundle`, `mraid`). Static banner/image/HTML/text
     * creatives ALWAYS render with `javaScriptEnabled = false` and strict no-script CSP.
     */
    var allowRichMediaMraid: Boolean = true
    private var mraidEnabledForActiveCreative = false
    private var lastMraidViewable: Boolean? = null
    var mraidState: String = "loading"
        private set
    var useCustomClose: Boolean = false
        private set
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
    var onMraidExpand: ((String?) -> Unit)? = null
    var onMraidStateChange: ((String) -> Unit)? = null

    fun shouldEnableMraid(decision: AdsosClient.Decision): Boolean =
        AdsosMraidBridge.shouldEnableMraid(decision, allowRichMediaMraid)

    fun isMraidActive(): Boolean = mraidEnabledForActiveCreative

    internal fun handleMraidOpenUrl(rawUrl: String): Boolean {
        if (!AdsosMraidBridge.isValidHttpsUrl(rawUrl)) return false
        val safeUrl = rawUrl.trim()
        val d = activeDecision
        val c = client
        if (d != null && c != null && !passbackActive) {
            val elapsed = if (renderedAtMs > 0L) max(0L, System.currentTimeMillis() - renderedAtMs) else 0L
            val ratio = computeVisibleRatioBps()
            val pageVis = foreground
            ioExecutor.execute {
                runCatching { c.trackClick(d, elapsed, ratio, pageVis) }
            }
        }
        if (onOpenLanding != null) {
            onOpenLanding?.invoke(safeUrl)
        } else {
            runCatching {
                val intent = Intent(Intent.ACTION_VIEW, Uri.parse(safeUrl))
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                context.startActivity(intent)
            }
        }
        return true
    }

    internal fun handleMraidClose() {
        if (mraidState == "expanded") {
            mraidState = "default"
            onMraidStateChange?.invoke(mraidState)
            return
        }
        mraidState = "hidden"
        onMraidStateChange?.invoke(mraidState)
        visibility = View.GONE
        val d = activeDecision
        val c = client
        if (d != null && c != null && !rendered && !renderFailed && !passbackActive) {
            ioExecutor.execute { runCatching { c.releaseOnNoRender(d, "user_closed") } }
        }
        onClose?.invoke()
    }

    internal fun handleMraidExpand(rawUrl: String?): Boolean {
        val trimmed = rawUrl?.trim().orEmpty()
        if (trimmed.isNotEmpty() && !AdsosMraidBridge.isValidHttpsUrl(trimmed)) return false
        mraidState = "expanded"
        onMraidStateChange?.invoke(mraidState)
        onMraidExpand?.invoke(trimmed.takeIf { it.isNotEmpty() })
        return true
    }

    internal fun handleMraidUseCustomClose(flag: Boolean) {
        useCustomClose = flag
    }

    private inner class MraidNativeInterface {
        @JavascriptInterface
        fun open(url: String?) {
            val raw = url ?: return
            if (!AdsosMraidBridge.isValidHttpsUrl(raw)) return
            mainHandler.post { handleMraidOpenUrl(raw) }
        }

        @JavascriptInterface
        fun close() {
            mainHandler.post { handleMraidClose() }
        }

        @JavascriptInterface
        fun expand(url: String?) {
            val trimmed = url?.trim().orEmpty()
            if (trimmed.isNotEmpty() && !AdsosMraidBridge.isValidHttpsUrl(trimmed)) return
            mainHandler.post { handleMraidExpand(trimmed.takeIf { it.isNotEmpty() }) }
        }

        @JavascriptInterface
        fun useCustomClose(flag: Boolean) {
            mainHandler.post { handleMraidUseCustomClose(flag) }
        }
    }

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
            if (mraidEnabledForActiveCreative && lastMraidViewable != visibleNow) {
                lastMraidViewable = visibleNow
                webView?.evaluateJavascript(
                    "window.__adsosMraidHost && window.__adsosMraidHost.setViewable(${if (visibleNow) "true" else "false"});",
                    null,
                )
            }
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

    @SuppressLint("SetJavaScriptEnabled")
    private fun renderIntoWebView(decision: AdsosClient.Decision) {
        removeAllViews()
        viewAnchorSig = decision.viewAnchorToken.orEmpty()
        val doc = AdsosMraidBridge.buildCreativeDocument(decision, allowRichMediaMraid)
        mraidEnabledForActiveCreative = doc.mraidEnabled
        lastMraidViewable = null
        useCustomClose = false
        mraidState = if (doc.mraidEnabled) "loading" else "default"

        val wv = WebView(context).apply {
            settings.javaScriptEnabled = doc.mraidEnabled
            settings.allowFileAccess = false
            settings.allowContentAccess = false
            settings.domStorageEnabled = false
            if (doc.mraidEnabled) {
                addJavascriptInterface(MraidNativeInterface(), "__adsosMraidNative")
            }
            setOnClickListener { handleCreativeTap(decision) }
            webViewClient = object : WebViewClient() {
                override fun onPageFinished(view: WebView?, url: String?) {
                    if (renderFailed || assetLoaded || passbackActive || activeDecision != decision) return
                    assetLoaded = true
                    if (doc.mraidEnabled) {
                        mraidState = "default"
                        onMraidStateChange?.invoke(mraidState)
                        view?.evaluateJavascript("window.__adsosMraidHost && window.__adsosMraidHost.setReady();", null)
                    }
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
        wv.loadDataWithBaseURL(null, doc.html, "text/html", "utf-8", null)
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
