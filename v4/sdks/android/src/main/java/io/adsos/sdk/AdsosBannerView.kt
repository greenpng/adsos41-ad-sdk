package io.adsos.sdk

import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.content.res.Configuration
import android.graphics.Color
import android.graphics.Rect
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.media.AudioManager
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
    const val SDK_NAME = "AdsOS-Android"
    const val SDK_VERSION = "4.1.0"
    const val STATIC_CSP = "default-src 'none'; style-src 'unsafe-inline'; img-src https: data:; media-src https: data: blob:; base-uri 'none'"
    // IR-15: Blocks http:/unsafe schemes while permitting https: creative scripts, styles, images, media, and connect beacons.
    const val MRAID_CSP = "default-src 'none'; script-src 'unsafe-inline' https:; style-src 'unsafe-inline' https:; img-src https: data:; media-src https:; connect-src https:; font-src https: data:; base-uri 'none'; form-action 'none'"

    data class MraidEnv(
        val version: String = MRAID_VERSION,
        val sdk: String = SDK_NAME,
        val sdkVersion: String = SDK_VERSION,
        val appId: String = "",
        val ifa: String = "",
        val limitAdTracking: Boolean = true,
        val coppa: Boolean = false,
    )

    data class MraidMetrics(
        val width: Int = 320,
        val height: Int = 50,
        val defaultX: Int = 0,
        val defaultY: Int = 0,
        val screenWidth: Int = 390,
        val screenHeight: Int = 844,
        val maxWidth: Int = 390,
        val maxHeight: Int = 844,
        val appOrientation: String = "portrait",
        val orientationLocked: Boolean = false,
        val audioVolumePercentage: Double? = null,
    )

    data class ResizeProperties(
        val width: Int,
        val height: Int,
        val offsetX: Int = 0,
        val offsetY: Int = 0,
        val allowOffscreen: Boolean = true,
    )

    data class OrientationProperties(
        val allowOrientationChange: Boolean = true,
        val forceOrientation: String = "none",
    )

    data class CreativeDocument(
        val html: String,
        val mraidEnabled: Boolean,
        val csp: String,
    )

    private fun jsQuote(raw: String): String {
        val sb = StringBuilder(raw.length + 2)
        sb.append('\'')
        for (ch in raw) {
            when (ch) {
                '\\' -> sb.append("\\\\")
                '\'' -> sb.append("\\'")
                '\n' -> sb.append("\\n")
                '\r' -> sb.append("\\r")
                '<' -> sb.append("\\u003c")
                '>' -> sb.append("\\u003e")
                '&' -> sb.append("\\u0026")
                else -> sb.append(ch)
            }
        }
        sb.append('\'')
        return sb.toString()
    }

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
        env: MraidEnv = MraidEnv(),
        metrics: MraidMetrics? = null,
    ): String {
        val safePlacement = if (placementType == "interstitial") "interstitial" else "inline"
        val safeW = max(0, metrics?.width ?: width)
        val safeH = max(0, metrics?.height ?: height)
        val defX = max(0, metrics?.defaultX ?: 0)
        val defY = max(0, metrics?.defaultY ?: 0)
        val screenW = max(safeW, metrics?.screenWidth ?: max(390, safeW))
        val screenH = max(safeH, metrics?.screenHeight ?: max(844, safeH))
        val maxW = max(safeW, metrics?.maxWidth ?: screenW)
        val maxH = max(safeH, metrics?.maxHeight ?: screenH)
        val orientRaw = metrics?.appOrientation?.lowercase() ?: if (screenW > screenH) "landscape" else "portrait"
        val safeOrient = if (orientRaw == "landscape" || orientRaw == "portrait" || orientRaw == "none") orientRaw else "portrait"
        val initLocked = if (metrics?.orientationLocked == true) "true" else "false"
        val initVis = if (initiallyViewable) "true" else "false"
        val initVol = metrics?.audioVolumePercentage?.let { String.format(java.util.Locale.US, "%.1f", it.coerceIn(0.0, 100.0)) } ?: "null"
        return """
(function(){
  'use strict';
  if (!window.MRAID_ENV) {
    Object.defineProperty(window, 'MRAID_ENV', {
      value: Object.freeze({
        version: ${jsQuote(env.version)},
        sdk: ${jsQuote(env.sdk)},
        sdkVersion: ${jsQuote(env.sdkVersion)},
        appId: ${jsQuote(env.appId)},
        ifa: ${jsQuote(env.ifa)},
        limitAdTracking: ${if (env.limitAdTracking) "true" else "false"},
        coppa: ${if (env.coppa) "true" else "false"}
      }),
      writable: false,
      configurable: false
    });
  }
  if (window.mraid) return;
  var VALID_EVENTS = {
    ready: true,
    viewableChange: true,
    exposureChange: true,
    audioVolumeChange: true,
    stateChange: true,
    sizeChange: true,
    error: true
  };
  var state = 'loading';
  var placementType = '$safePlacement';
  var viewable = $initVis;
  var customClose = false;
  var defaultX = $defX;
  var defaultY = $defY;
  var defaultW = $safeW;
  var defaultH = $safeH;
  var curX = defaultX;
  var curY = defaultY;
  var curW = defaultW;
  var curH = defaultH;
  var screenW = $screenW;
  var screenH = $screenH;
  var maxW = $maxW;
  var maxH = $maxH;
  var appOrientation = '$safeOrient';
  var appOrientationLocked = $initLocked;
  var lastExposedPct = viewable ? 100.0 : 0.0;
  var lastVisibleRect = viewable ? { x: curX, y: curY, width: curW, height: curH } : null;
  var lastAudioVol = $initVol;
  var expandProps = { width: maxW, height: maxH, useCustomClose: false, isModal: true };
  var resizeProps = { width: 0, height: 0, offsetX: 0, offsetY: 0, customClosePosition: 'top-right', allowOffscreen: true };
  var resizePropsSet = false;
  var orientationProps = { allowOrientationChange: true, forceOrientation: 'none' };
  var listeners = {
    ready: [],
    viewableChange: [],
    exposureChange: [],
    audioVolumeChange: [],
    stateChange: [],
    sizeChange: [],
    error: []
  };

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
      } else if (event === 'exposureChange' && state !== 'loading') {
        try { listener(lastExposedPct, lastVisibleRect, null); } catch (_) {}
      } else if (event === 'audioVolumeChange' && state !== 'loading') {
        try { listener(lastAudioVol); } catch (_) {}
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
      var next = (state === 'expanded' || state === 'resized') ? 'default' : (state === 'default' ? 'hidden' : state);
      if (next !== state) {
        state = next;
        if (state === 'default') {
          curX = defaultX;
          curY = defaultY;
          curW = defaultW;
          curH = defaultH;
        }
        emit('stateChange', state);
        if (state === 'default') emit('sizeChange', curW, curH);
      }
      var nb = nativeBridge();
      if (nb && typeof nb.close === 'function') nb.close();
    },
    unload: function() {
      if (state !== 'hidden') {
        state = 'hidden';
        emit('stateChange', state);
      }
      var nb = nativeBridge();
      if (nb && typeof nb.unload === 'function') nb.unload();
      return true;
    },
    expand: function(url) {
      if (url !== undefined && url !== null && String(url).trim() !== '') {
        if (!isValidHttps(String(url))) {
          emit('error', 'Invalid MRAID expand URL: https required', 'expand');
          return false;
        }
      }
      if (state !== 'default' && state !== 'resized') {
        emit('error', 'MRAID expand only allowed from default or resized state', 'expand');
        return false;
      }
      state = 'expanded';
      curX = 0;
      curY = 0;
      curW = expandProps.width || maxW;
      curH = expandProps.height || maxH;
      emit('stateChange', state);
      emit('sizeChange', curW, curH);
      var nb = nativeBridge();
      if (nb && typeof nb.expand === 'function') nb.expand(url ? String(url).trim() : '');
      return true;
    },
    resize: function() {
      if (placementType === 'interstitial') {
        emit('error', 'MRAID resize not allowed for interstitial placement', 'resize');
        return false;
      }
      if (state !== 'default' && state !== 'resized') {
        emit('error', 'MRAID resize only allowed from default or resized state', 'resize');
        return false;
      }
      if (!resizePropsSet || resizeProps.width <= 0 || resizeProps.height <= 0) {
        emit('error', 'MRAID resizeProperties must be set with positive width and height before resize()', 'resize');
        return false;
      }
      if (!resizeProps.allowOffscreen && (resizeProps.width > maxW || resizeProps.height > maxH)) {
        emit('error', 'MRAID resize exceeds maxSize with allowOffscreen=false', 'resize');
        return false;
      }
      state = 'resized';
      curX = defaultX + resizeProps.offsetX;
      curY = defaultY + resizeProps.offsetY;
      curW = resizeProps.width;
      curH = resizeProps.height;
      emit('stateChange', state);
      emit('sizeChange', curW, curH);
      var nb = nativeBridge();
      if (nb && typeof nb.resize === 'function') {
        nb.resize(curW, curH, resizeProps.offsetX, resizeProps.offsetY, Boolean(resizeProps.allowOffscreen));
      }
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
    getResizeProperties: function() {
      return {
        width: resizeProps.width,
        height: resizeProps.height,
        offsetX: resizeProps.offsetX,
        offsetY: resizeProps.offsetY,
        customClosePosition: resizeProps.customClosePosition,
        allowOffscreen: resizeProps.allowOffscreen
      };
    },
    setResizeProperties: function(props) {
      if (!props || typeof props !== 'object') {
        emit('error', 'Invalid resizeProperties', 'setResizeProperties');
        return false;
      }
      var w = Number(props.width);
      var h = Number(props.height);
      var ox = Number(props.offsetX || 0);
      var oy = Number(props.offsetY || 0);
      if (!isFinite(w) || !isFinite(h) || w <= 0 || h <= 0) {
        emit('error', 'resizeProperties requires positive width and height', 'setResizeProperties');
        return false;
      }
      resizeProps.width = Math.floor(w);
      resizeProps.height = Math.floor(h);
      resizeProps.offsetX = isFinite(ox) ? Math.floor(ox) : 0;
      resizeProps.offsetY = isFinite(oy) ? Math.floor(oy) : 0;
      if (typeof props.customClosePosition === 'string' && props.customClosePosition) {
        resizeProps.customClosePosition = props.customClosePosition;
      }
      if (typeof props.allowOffscreen === 'boolean') {
        resizeProps.allowOffscreen = props.allowOffscreen;
      }
      resizePropsSet = true;
      return true;
    },
    getOrientationProperties: function() {
      return {
        allowOrientationChange: orientationProps.allowOrientationChange,
        forceOrientation: orientationProps.forceOrientation
      };
    },
    setOrientationProperties: function(props) {
      if (!props || typeof props !== 'object') return;
      if (typeof props.allowOrientationChange === 'boolean') {
        orientationProps.allowOrientationChange = props.allowOrientationChange;
      }
      if (props.forceOrientation === 'portrait' || props.forceOrientation === 'landscape' || props.forceOrientation === 'none') {
        orientationProps.forceOrientation = props.forceOrientation;
      }
      var nb = nativeBridge();
      if (nb && typeof nb.setOrientationProperties === 'function') {
        nb.setOrientationProperties(orientationProps.allowOrientationChange, orientationProps.forceOrientation);
      }
    },
    getCurrentAppOrientation: function() {
      return {
        orientation: appOrientation,
        locked: Boolean(appOrientationLocked || orientationProps.allowOrientationChange === false)
      };
    },
    getCurrentPosition: function() { return { x: curX, y: curY, width: curW, height: curH }; },
    getDefaultPosition: function() { return { x: defaultX, y: defaultY, width: defaultW, height: defaultH }; },
    getMaxSize: function() { return { width: maxW, height: maxH }; },
    getScreenSize: function() { return { width: screenW, height: screenH }; },
    getLocation: function() { return -1; },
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
    setExposure: function(exposedPct, visibleRect, occlusionRects) {
      var pct = Math.max(0, Math.min(100, Number(exposedPct) || 0));
      var rect = (pct > 0 && visibleRect && typeof visibleRect === 'object') ? {
        x: Math.floor(Number(visibleRect.x) || 0),
        y: Math.floor(Number(visibleRect.y) || 0),
        width: Math.max(0, Math.floor(Number(visibleRect.width) || 0)),
        height: Math.max(0, Math.floor(Number(visibleRect.height) || 0))
      } : null;
      var occ = Array.isArray(occlusionRects) && occlusionRects.length ? occlusionRects : null;
      var changed = pct !== lastExposedPct || JSON.stringify(rect) !== JSON.stringify(lastVisibleRect);
      lastExposedPct = pct;
      lastVisibleRect = rect;
      if (changed) {
        emit('exposureChange', lastExposedPct, lastVisibleRect, occ);
      }
      var nv = pct >= 50;
      if (nv !== viewable) {
        viewable = nv;
        emit('viewableChange', viewable);
      }
    },
    setAudioVolume: function(volPct) {
      var nv = (volPct === null || volPct === undefined) ? null : Math.max(0, Math.min(100, Number(volPct) || 0));
      if (nv !== lastAudioVol) {
        lastAudioVol = nv;
        emit('audioVolumeChange', lastAudioVol);
      }
    },
    setMetrics: function(m) {
      if (!m || typeof m !== 'object') return;
      if (typeof m.screenWidth === 'number' && m.screenWidth > 0) screenW = Math.floor(m.screenWidth);
      if (typeof m.screenHeight === 'number' && m.screenHeight > 0) screenH = Math.floor(m.screenHeight);
      if (typeof m.maxWidth === 'number' && m.maxWidth > 0) maxW = Math.floor(m.maxWidth);
      if (typeof m.maxHeight === 'number' && m.maxHeight > 0) maxH = Math.floor(m.maxHeight);
      if (typeof m.defaultX === 'number') defaultX = Math.floor(m.defaultX);
      if (typeof m.defaultY === 'number') defaultY = Math.floor(m.defaultY);
      if (typeof m.defaultWidth === 'number' && m.defaultWidth > 0) defaultW = Math.floor(m.defaultWidth);
      if (typeof m.defaultHeight === 'number' && m.defaultHeight > 0) defaultH = Math.floor(m.defaultHeight);
      if (m.orientation === 'portrait' || m.orientation === 'landscape' || m.orientation === 'none') {
        appOrientation = m.orientation;
      }
      if (typeof m.locked === 'boolean') appOrientationLocked = m.locked;
    },
    setState: function(next) {
      if ((next === 'loading' || next === 'default' || next === 'expanded' || next === 'resized' || next === 'hidden') && next !== state) {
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

    /**
     * Resolves and validates a safe `html5_bundle` entry URL (`https://` or loopback `http://`),
     * appending `/index.html` when needed and injecting `clickTag` + `#adsos_click` parameters.
     */
    fun resolveBundleEntryUrl(rawBundleUrl: String?, clickTargetUrl: String? = null): String? {
        val trimmed = rawBundleUrl?.trim().orEmpty()
        if (trimmed.isEmpty() || trimmed.length > 2048) return null
        for (ch in trimmed) {
            if (ch <= ' ' || ch == '\u007f') return null
        }
        if (!AdsosClient.isSecurePlatformUrl(trimmed)) return null
        val parsed = runCatching { URI(trimmed) }.getOrNull() ?: return null
        if (parsed.userInfo != null) return null
        val pathPart = parsed.path.orEmpty()
        val baseEntry = if (pathPart.endsWith(".html", ignoreCase = true) || pathPart.endsWith(".htm", ignoreCase = true)) {
            trimmed
        } else {
            val qIdx = trimmed.indexOf('?')
            val hIdx = trimmed.indexOf('#')
            val cutIdx = listOf(qIdx, hIdx).filter { it >= 0 }.minOrNull() ?: trimmed.length
            val prefix = trimmed.substring(0, cutIdx).trimEnd('/')
            val suffix = trimmed.substring(cutIdx)
            "$prefix/index.html$suffix"
        }
        val safeClick = clickTargetUrl?.trim()?.takeIf { AdsosClient.isSecurePlatformUrl(it) } ?: return baseEntry
        val encodedClick = runCatching { java.net.URLEncoder.encode(safeClick, "UTF-8") }.getOrDefault("")
        if (encodedClick.isEmpty()) return baseEntry
        val hashIdx = baseEntry.indexOf('#')
        val withoutHash = if (hashIdx >= 0) baseEntry.substring(0, hashIdx) else baseEntry
        val existingHash = if (hashIdx >= 0) baseEntry.substring(hashIdx + 1) else ""
        val withQuery = if (withoutHash.contains("clickTag=")) {
            withoutHash
        } else {
            val sep = if (withoutHash.contains('?')) "&" else "?"
            "${withoutHash}${sep}clickTag=$encodedClick"
        }
        val withHash = if (existingHash.contains("adsos_click=")) {
            existingHash
        } else if (existingHash.isEmpty()) {
            "adsos_click=$encodedClick"
        } else {
            "$existingHash&adsos_click=$encodedClick"
        }
        return "$withQuery#$withHash"
    }

    fun buildCreativeDocument(
        decision: AdsosClient.Decision,
        allowRichMediaMraid: Boolean,
        env: MraidEnv = MraidEnv(),
        metrics: MraidMetrics? = null,
    ): CreativeDocument {
        val mraidEnabled = shouldEnableMraid(decision, allowRichMediaMraid)
        val csp = if (mraidEnabled) MRAID_CSP else STATIC_CSP
        val resolvedBundle = resolveBundleEntryUrl(decision.bundleUrl, decision.clickRedirectUrl ?: decision.clickUrl)
        val safeVideo = decision.videoUrl?.takeIf { isValidHttpsUrl(it) }
        val safeImage = decision.imageUrl?.takeIf { isValidHttpsUrl(it) }
        val bodyHtml = decision.html ?: if (safeVideo != null) {
            val posterAttr = safeImage?.let { " poster=\"${AdsosStyleTokens.escapeHtml(it)}\"" } ?: ""
            "<video src=\"${AdsosStyleTokens.escapeHtml(safeVideo)}\"$posterAttr playsinline muted autoplay loop style=\"width:100%;height:100%;object-fit:contain;display:block;background:#020617\"></video>"
        } else if (safeImage != null) {
            "<img src=\"${AdsosStyleTokens.escapeHtml(safeImage)}\" style=\"width:100%;height:100%;object-fit:contain;display:block\"/>"
        } else if (resolvedBundle != null) {
            "<iframe src=\"${AdsosStyleTokens.escapeHtml(resolvedBundle)}\" style=\"border:0;width:100%;height:100%;display:block\" sandbox=\"allow-scripts allow-popups allow-popups-to-escape-sandbox\" referrerpolicy=\"no-referrer\"></iframe>"
        } else {
            ""
        }
        val bridgeTag = if (mraidEnabled) {
            "<script>${buildBridgeScript(resolvePlacementType(decision), decision.width, decision.height, false, env, metrics)}</script>"
        } else {
            ""
        }
        val doc = "<!DOCTYPE html><html><head><meta charset=\"utf-8\">" +
            "<meta http-equiv=\"Content-Security-Policy\" content=\"$csp\">" +
            "<style>html,body{margin:0;padding:0;width:100%;height:100%;overflow:hidden}</style>" +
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
    var mraidResizeProperties: AdsosMraidBridge.ResizeProperties? = null
        private set
    var mraidOrientationProperties: AdsosMraidBridge.OrientationProperties = AdsosMraidBridge.OrientationProperties()
        private set
    private var lastMraidExposedPct: Double? = null
    private var defaultLayoutWidth: Int? = null
    private var defaultLayoutHeight: Int? = null
    private var mraidResizeCloseView: View? = null
    private var compliancePillView: View? = null
    private var complianceCloseView: View? = null
    private var feedbackOverlayView: View? = null
    private var activeBundleEntryUrl: String? = null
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
    var onMraidResize: ((AdsosMraidBridge.ResizeProperties) -> Unit)? = null
    var onMraidUnload: (() -> Unit)? = null
    var onMraidOrientationChange: ((AdsosMraidBridge.OrientationProperties) -> Unit)? = null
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

    internal fun getMraidResizeCloseRegion(): View? = mraidResizeCloseView
    internal fun getCompliancePillView(): View? = compliancePillView
    internal fun getComplianceCloseView(): View? = complianceCloseView
    internal fun getFeedbackOverlayView(): View? = feedbackOverlayView
    internal fun hasRenderedImpression(): Boolean = rendered
    internal fun hasRenderFailed(): Boolean = renderFailed
    internal fun getActiveBundleEntryUrl(): String? = activeBundleEntryUrl

    private fun dp(value: Float): Int =
        max(1, (value * max(1f, context.resources.displayMetrics.density)).roundToInt())

    private fun buildPillDrawable(fillColor: Int, radiusDp: Float, strokeColor: Int? = null): GradientDrawable =
        GradientDrawable().apply {
            shape = GradientDrawable.RECTANGLE
            cornerRadius = radiusDp * max(1f, context.resources.displayMetrics.density)
            setColor(fillColor)
            if (strokeColor != null) {
                setStroke(max(1, dp(1f)), strokeColor)
            }
        }

    private fun removeMraidResizeCloseRegion() {
        val closeView = mraidResizeCloseView
        if (closeView != null) {
            removeView(closeView)
            mraidResizeCloseView = null
        }
    }

    private fun restoreDefaultMraidLayout() {
        removeMraidResizeCloseRegion()
        val origW = defaultLayoutWidth
        val origH = defaultLayoutHeight
        if (origW != null && origH != null) {
            val lp = layoutParams ?: FrameLayout.LayoutParams(origW, origH)
            lp.width = origW
            lp.height = origH
            layoutParams = lp
        }
        translationX = 0f
        translationY = 0f
        defaultLayoutWidth = null
        defaultLayoutHeight = null
        requestLayout()
    }

    internal fun handleMraidClose() {
        if (mraidState == "expanded" || mraidState == "resized") {
            restoreDefaultMraidLayout()
            mraidResizeProperties = null
            mraidState = "default"
            onMraidStateChange?.invoke(mraidState)
            webView?.evaluateJavascript(
                "window.__adsosMraidHost && window.__adsosMraidHost.setState('default');",
                null,
            )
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

    internal fun handleMraidUnload() {
        restoreDefaultMraidLayout()
        mraidState = "hidden"
        onMraidStateChange?.invoke(mraidState)
        visibility = View.GONE
        mainHandler.removeCallbacks(viewabilityPoller)
        val d = activeDecision
        val c = client
        if (d != null && c != null && !rendered && !renderFailed && !passbackActive) {
            ioExecutor.execute { runCatching { c.releaseOnNoRender(d, "mraid_unload") } }
        }
        webView?.loadUrl("about:blank")
        onMraidUnload?.invoke()
        onClose?.invoke()
    }

    internal fun handleMraidResize(width: Int, height: Int, offsetX: Int, offsetY: Int, allowOffscreen: Boolean): Boolean {
        if (width <= 0 || height <= 0) return false
        val dm = context.resources.displayMetrics
        val density = max(1f, dm.density)
        val screenW = max(1, (dm.widthPixels / density).roundToInt())
        val screenH = max(1, (dm.heightPixels / density).roundToInt())
        if (!allowOffscreen && (width > screenW || height > screenH)) {
            return false
        }
        if (defaultLayoutWidth == null && defaultLayoutHeight == null) {
            defaultLayoutWidth = layoutParams?.width ?: if (this.width > 0) this.width else LayoutParams.WRAP_CONTENT
            defaultLayoutHeight = layoutParams?.height ?: if (this.height > 0) this.height else LayoutParams.WRAP_CONTENT
        }
        val wPx = max(1, (width * density).roundToInt())
        val hPx = max(1, (height * density).roundToInt())
        var oxPx = (offsetX * density).roundToInt()
        var oyPx = (offsetY * density).roundToInt()
        if (!allowOffscreen) {
            oxPx = oxPx.coerceIn(0, max(0, dm.widthPixels - wPx))
            oyPx = oyPx.coerceIn(0, max(0, dm.heightPixels - hPx))
        }
        val lp = layoutParams ?: FrameLayout.LayoutParams(wPx, hPx)
        lp.width = wPx
        lp.height = hPx
        layoutParams = lp
        translationX = oxPx.toFloat()
        translationY = oyPx.toFloat()

        // MRAID 3.0 spec: host MUST always render an active >=50x50dp close tap target on resize().
        removeMraidResizeCloseRegion()
        val closeSizePx = max(50, (50f * density).roundToInt())
        val closeRegion = TextView(context).apply {
            tag = "adsos-mraid-resize-close"
            text = if (useCustomClose) "" else "×"
            textSize = 16f
            typeface = Typeface.DEFAULT_BOLD
            gravity = Gravity.CENTER
            setTextColor(Color.WHITE)
            background = if (useCustomClose) {
                null
            } else {
                GradientDrawable().apply {
                    shape = GradientDrawable.OVAL
                    setColor(0xB30F172A.toInt())
                }
            }
            contentDescription = "Close resized ad"
            minimumWidth = closeSizePx
            minimumHeight = closeSizePx
            setPadding(0, 0, 0, 0)
            setOnClickListener { handleMraidClose() }
        }
        val closeLp = LayoutParams(closeSizePx, closeSizePx, Gravity.TOP or Gravity.END)
        addView(closeRegion, closeLp)
        mraidResizeCloseView = closeRegion
        requestLayout()

        val props = AdsosMraidBridge.ResizeProperties(width, height, offsetX, offsetY, allowOffscreen)
        mraidResizeProperties = props
        mraidState = "resized"
        onMraidStateChange?.invoke(mraidState)
        onMraidResize?.invoke(props)
        return true
    }

    internal fun handleMraidOrientationProperties(allowOrientationChange: Boolean, forceOrientation: String) {
        val safeForce = when (forceOrientation.lowercase()) {
            "portrait", "landscape", "none" -> forceOrientation.lowercase()
            else -> "none"
        }
        val props = AdsosMraidBridge.OrientationProperties(allowOrientationChange, safeForce)
        mraidOrientationProperties = props
        onMraidOrientationChange?.invoke(props)
    }

    fun notifyAudioVolumeChange(volumePercentage: Double?) {
        if (!mraidEnabledForActiveCreative) return
        val jsArg = volumePercentage?.let { String.format(java.util.Locale.US, "%.1f", it.coerceIn(0.0, 100.0)) } ?: "null"
        webView?.evaluateJavascript(
            "window.__adsosMraidHost && window.__adsosMraidHost.setAudioVolume($jsArg);",
            null,
        )
    }

    private fun readDeviceAudioVolumePercentage(): Double? = runCatching {
        val am = context.getSystemService(Context.AUDIO_SERVICE) as? AudioManager ?: return null
        val maxVol = am.getStreamMaxVolume(AudioManager.STREAM_MUSIC)
        if (maxVol <= 0) return null
        val curVol = am.getStreamVolume(AudioManager.STREAM_MUSIC)
        (curVol.toDouble() / maxVol.toDouble()) * 100.0
    }.getOrNull()

    private fun buildMraidMetrics(decision: AdsosClient.Decision): AdsosMraidBridge.MraidMetrics {
        val dm = context.resources.displayMetrics
        val density = max(1f, dm.density)
        val screenW = max(1, (dm.widthPixels / density).roundToInt())
        val screenH = max(1, (dm.heightPixels / density).roundToInt())
        val curW = if (width > 0) (width / density).roundToInt() else decision.width
        val curH = if (height > 0) (height / density).roundToInt() else decision.height
        val loc = IntArray(2)
        getLocationOnScreen(loc)
        val defX = max(0, (loc[0] / density).roundToInt())
        val defY = max(0, (loc[1] / density).roundToInt())
        val orient = if (context.resources.configuration.orientation == Configuration.ORIENTATION_LANDSCAPE) "landscape" else "portrait"
        return AdsosMraidBridge.MraidMetrics(
            width = max(0, curW),
            height = max(0, curH),
            defaultX = defX,
            defaultY = defY,
            screenWidth = screenW,
            screenHeight = screenH,
            maxWidth = screenW,
            maxHeight = screenH,
            appOrientation = orient,
            orientationLocked = !mraidOrientationProperties.allowOrientationChange,
            audioVolumePercentage = readDeviceAudioVolumePercentage(),
        )
    }

    private fun buildMraidEnv(): AdsosMraidBridge.MraidEnv = AdsosMraidBridge.MraidEnv(
        appId = context.packageName.orEmpty(),
        ifa = "",
        limitAdTracking = true,
        coppa = activeInput?.consent?.coppaChildDirected == true,
    )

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
        fun unload() {
            mainHandler.post { handleMraidUnload() }
        }

        @JavascriptInterface
        fun expand(url: String?) {
            val trimmed = url?.trim().orEmpty()
            if (trimmed.isNotEmpty() && !AdsosMraidBridge.isValidHttpsUrl(trimmed)) return
            mainHandler.post { handleMraidExpand(trimmed.takeIf { it.isNotEmpty() }) }
        }

        @JavascriptInterface
        fun resize(width: Int, height: Int, offsetX: Int, offsetY: Int, allowOffscreen: Boolean) {
            mainHandler.post { handleMraidResize(width, height, offsetX, offsetY, allowOffscreen) }
        }

        @JavascriptInterface
        fun setOrientationProperties(allowOrientationChange: Boolean, forceOrientation: String?) {
            mainHandler.post { handleMraidOrientationProperties(allowOrientationChange, forceOrientation ?: "none") }
        }

        @JavascriptInterface
        fun useCustomClose(flag: Boolean) {
            mainHandler.post { handleMraidUseCustomClose(flag) }
        }
    }

    internal fun requiresPixelGate(decision: AdsosClient.Decision): Boolean =
        requireViewportPixelForImpression ||
            decision.format.equals("native_feed", ignoreCase = true) ||
            decision.zoneControls?.appNativeRequireViewport1px == true

    private var hiddenAfterClickUntilMs: Long = 0L
    fun isHiddenAfterClick(): Boolean = hiddenAfterClickUntilMs > System.currentTimeMillis() && visibility == View.GONE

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
            if (mraidEnabledForActiveCreative) {
                val exposedPct = if (foreground && isShown && hasWindowFocus()) ratioBps / 100.0 else 0.0
                if (lastMraidExposedPct != exposedPct || lastMraidViewable != visibleNow) {
                    lastMraidExposedPct = exposedPct
                    lastMraidViewable = visibleNow
                    val visRectJs = if (exposedPct > 0.0) {
                        val vr = Rect()
                        val density = max(1f, context.resources.displayMetrics.density)
                        if (getGlobalVisibleRect(vr)) {
                            "{x:${(vr.left / density).roundToInt()},y:${(vr.top / density).roundToInt()},width:${(vr.width() / density).roundToInt()},height:${(vr.height() / density).roundToInt()}}"
                        } else {
                            "null"
                        }
                    } else {
                        "null"
                    }
                    val pctStr = String.format(java.util.Locale.US, "%.2f", exposedPct)
                    webView?.evaluateJavascript(
                        "window.__adsosMraidHost && (window.__adsosMraidHost.setExposure($pctStr, $visRectJs, null), window.__adsosMraidHost.setViewable(${if (visibleNow) "true" else "false"}));",
                        null,
                    )
                }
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

    internal fun handleCreativeTap(decision: AdsosClient.Decision) {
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
        if (decision.hideAfterClickSec > 0) {
            hiddenAfterClickUntilMs = System.currentTimeMillis() + decision.hideAfterClickSec * 1000L
            visibility = View.GONE
            mainHandler.removeCallbacks(viewabilityPoller)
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
    internal fun renderIntoWebView(decision: AdsosClient.Decision) {
        removeAllViews()
        mraidResizeCloseView = null
        activeBundleEntryUrl = null
        viewAnchorSig = decision.viewAnchorToken.orEmpty()

        val isBundleCreative = decision.kind.equals("html5_bundle", ignoreCase = true) ||
            (!decision.bundleUrl.isNullOrBlank() && decision.html.isNullOrBlank())
        val resolvedBundleUrl = if (isBundleCreative) {
            AdsosMraidBridge.resolveBundleEntryUrl(
                decision.bundleUrl,
                decision.clickRedirectUrl ?: decision.clickUrl,
            )
        } else {
            null
        }
        if (isBundleCreative && resolvedBundleUrl == null && decision.html.isNullOrBlank()) {
            // Fail closed: NEVER render a blank <body></body> and emit a billable impression!
            failRender(decision, "missing_or_unsafe_bundle_url")
            return
        }

        val metrics = buildMraidMetrics(decision)
        val env = buildMraidEnv()
        val doc = AdsosMraidBridge.buildCreativeDocument(
            decision = decision,
            allowRichMediaMraid = allowRichMediaMraid,
            env = env,
            metrics = metrics,
        )
        val bridgeJs = if (doc.mraidEnabled) {
            AdsosMraidBridge.buildBridgeScript(
                AdsosMraidBridge.resolvePlacementType(decision),
                decision.width,
                decision.height,
                false,
                env,
                metrics,
            )
        } else {
            ""
        }
        mraidEnabledForActiveCreative = doc.mraidEnabled
        lastMraidViewable = null
        lastMraidExposedPct = null
        useCustomClose = false
        mraidResizeProperties = null
        mraidState = if (doc.mraidEnabled) "loading" else "default"
        activeBundleEntryUrl = resolvedBundleUrl

        val wv = WebView(context).apply {
            settings.javaScriptEnabled = doc.mraidEnabled || resolvedBundleUrl != null
            settings.allowFileAccess = false
            settings.allowContentAccess = false
            settings.domStorageEnabled = false
            if (doc.mraidEnabled) {
                addJavascriptInterface(MraidNativeInterface(), "__adsosMraidNative")
            } else if (resolvedBundleUrl == null) {
                // Only attach single full-banner tap interceptor (ACTION_UP without duplicate OnClickListener)
                // for static non-MRAID/non-bundle creatives so internal MRAID/HTML5 touches are never hijacked.
                var downX = 0f
                var downY = 0f
                setOnTouchListener { _, ev ->
                    when (ev.action) {
                        android.view.MotionEvent.ACTION_DOWN -> {
                            downX = ev.x
                            downY = ev.y
                        }
                        android.view.MotionEvent.ACTION_UP -> {
                            if (kotlin.math.abs(ev.x - downX) < dp(12f) && kotlin.math.abs(ev.y - downY) < dp(12f)) {
                                handleCreativeTap(decision)
                            }
                        }
                    }
                    false
                }
            }
            webViewClient = object : WebViewClient() {
                override fun onPageStarted(view: WebView?, url: String?, favicon: android.graphics.Bitmap?) {
                    super.onPageStarted(view, url, favicon)
                    if (doc.mraidEnabled && resolvedBundleUrl != null && bridgeJs.isNotEmpty()) {
                        view?.evaluateJavascript(bridgeJs, null)
                    }
                }

                override fun onPageFinished(view: WebView?, url: String?) {
                    if (renderFailed || assetLoaded || passbackActive || activeDecision != decision) return
                    if (url == "about:blank" && resolvedBundleUrl != null) return
                    assetLoaded = true
                    if (doc.mraidEnabled) {
                        if (resolvedBundleUrl != null && bridgeJs.isNotEmpty()) {
                            view?.evaluateJavascript(bridgeJs, null)
                        }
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
                    val targetUrl = request?.url?.toString().orEmpty()
                    if (resolvedBundleUrl != null && targetUrl.isNotEmpty()) {
                        val bundlePrefix = resolvedBundleUrl.substringBefore("?").substringBefore("#").substringBeforeLast("/")
                        if (bundlePrefix.isNotEmpty() && targetUrl.startsWith(bundlePrefix)) {
                            return false
                        }
                    }
                    if (doc.mraidEnabled) {
                        if (request != null && !request.isForMainFrame) {
                            return false
                        }
                        if (AdsosMraidBridge.isValidHttpsUrl(targetUrl)) {
                            handleMraidOpenUrl(targetUrl)
                        }
                        return true
                    }
                    handleCreativeTap(decision)
                    return true
                }
            }
        }
        webView = wv
        addView(wv, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
        renderComplianceOverlay(decision)
        if (resolvedBundleUrl != null) {
            wv.loadUrl(resolvedBundleUrl)
        } else {
            wv.loadDataWithBaseURL(null, doc.html, "text/html", "utf-8", null)
        }
    }

    private fun renderComplianceOverlay(decision: AdsosClient.Decision) {
        compliancePillView = null
        complianceCloseView = null
        feedbackOverlayView = null
        val comp = decision.compliance
        val c = client ?: return
        val style = AdsosStyleTokens.resolve(decision)
        val strings = c.resolveComplianceUiStrings(decision, locale)
        val isShortStrip = decision.height in 1..60

        // In-frame translucent corner pill (#B30F172A, 12dp radius) with 0dp banner height inflation.
        // Rendered even when compliance metadata is omitted so commercial ad disclosure is never missing.
        val pill = LinearLayout(context).apply {
            tag = "adsos-compliance-pill"
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            background = buildPillDrawable(style.badgeBgColorInt(), 12f)
            setPadding(dp(if (isShortStrip) 6f else 8f), dp(if (isShortStrip) 1.5f else 2f), dp(if (isShortStrip) 6f else 8f), dp(if (isShortStrip) 1.5f else 2f))
        }
        val adText = if (comp != null && (comp.adLabelRequired || comp.adLabelText.isNotEmpty())) {
            strings["adLabel"] ?: comp.adLabelText.ifEmpty { "Ad" }
        } else {
            strings["adLabel"] ?: "Ad"
        }
        pill.addView(TextView(context).apply {
            tag = "adsos-compliance-ad-label"
            text = adText
            setTextColor(style.badgeTextColorInt())
            textSize = if (isShortStrip) 9.5f else 10f
            typeface = Typeface.DEFAULT_BOLD
            setPadding(0, 0, dp(4f), 0)
        })
        if (comp?.aiGenerated == true) {
            pill.addView(TextView(context).apply {
                tag = "adsos-compliance-ai-label"
                text = "· ${strings["aiLabel"] ?: comp.aiDisclosureText.ifEmpty { "AI" }}"
                setTextColor(0xFFCBD5E1.toInt())
                textSize = 9.5f
                setPadding(0, 0, dp(4f), 0)
            })
        }
        pill.addView(TextView(context).apply {
            tag = "adsos-compliance-info"
            text = "ⓘ"
            setTextColor(style.badgeTextColorInt())
            textSize = 11f
            contentDescription = strings["reportOrMute"] ?: "Report / Mute"
            setPadding(dp(2f), 0, dp(2f), 0)
            setOnClickListener { openFeedbackOverlay(decision) }
        })
        pill.setOnClickListener { openFeedbackOverlay(decision) }
        compliancePillView = pill

        val cornerRow = LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        val pillLp = LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.WRAP_CONTENT,
            LinearLayout.LayoutParams.WRAP_CONTENT,
        )
        cornerRow.addView(pill, pillLp)

        val showClose = (comp?.oneClickCloseRequired == true) || (decision.zoneControls?.closeable == true)
        if (showClose) {
            val touchPx = dp(44f)
            val delaySec = if (comp?.oneClickCloseRequired == true) 0 else (decision.zoneControls?.closeDelaySec ?: 0).coerceIn(0, 5)
            val closeTarget = FrameLayout(context).apply {
                tag = "adsos-compliance-close"
                contentDescription = strings["closeAd"] ?: "Close ad"
                minimumWidth = touchPx
                minimumHeight = touchPx
                isEnabled = delaySec == 0
                alpha = if (delaySec == 0) 1f else 0.45f
                setOnClickListener {
                    if (!isEnabled) return@setOnClickListener
                    this@AdsosBannerView.visibility = View.GONE
                    if (!rendered && !renderFailed && !passbackActive) {
                        ioExecutor.execute { runCatching { c.releaseOnNoRender(decision, "user_closed") } }
                    }
                    onClose?.invoke()
                }
            }
            if (delaySec > 0) {
                mainHandler.postDelayed({
                    closeTarget.isEnabled = true
                    closeTarget.alpha = 1f
                }, delaySec * 1000L)
            }
            val badgePx = dp(24f)
            closeTarget.addView(
                TextView(context).apply {
                    text = "×"
                    textSize = 13f
                    typeface = Typeface.DEFAULT_BOLD
                    gravity = Gravity.CENTER
                    setTextColor(style.badgeTextColorInt())
                    background = GradientDrawable().apply {
                        shape = GradientDrawable.OVAL
                        setColor(style.badgeBgColorInt())
                    }
                },
                LayoutParams(badgePx, badgePx, Gravity.CENTER),
            )
            complianceCloseView = closeTarget
            cornerRow.addView(closeTarget, LinearLayout.LayoutParams(touchPx, touchPx))
        }

        val overlayLp = LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT, Gravity.TOP or Gravity.END).apply {
            topMargin = dp(4f)
            marginEnd = dp(4f)
        }
        addView(cornerRow, overlayLp)
    }

    fun openFeedbackOverlay(decision: AdsosClient.Decision? = activeDecision) {
        val d = decision ?: return
        val c = client ?: return
        closeFeedbackOverlay()
        val comp = d.compliance
        val strings = c.resolveComplianceUiStrings(d, locale)
        val panel = LinearLayout(context).apply {
            tag = "adsos-feedback-overlay"
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            background = buildPillDrawable(0xEB0F172A.toInt(), 12f, 0xFF334155.toInt())
            setPadding(dp(10f), dp(6f), dp(10f), dp(6f))
            isClickable = true
        }
        val chipsRow = LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER
        }
        val reasons = listOf(
            Triple(strings["reportOrMute"] ?: "Mute ad", "repetitive", "mute"),
            Triple("Misleading", "misleading", "report"),
            Triple("Irrelevant", "irrelevant", "report"),
        )
        for ((label, reasonCode, action) in reasons) {
            chipsRow.addView(
                TextView(context).apply {
                    tag = "adsos-feedback-chip-$reasonCode"
                    text = label
                    textSize = 10f
                    typeface = Typeface.DEFAULT_BOLD
                    setTextColor(0xFFF8FAFC.toInt())
                    background = buildPillDrawable(0xFF1E293B.toInt(), 10f, 0xFF475569.toInt())
                    setPadding(dp(8f), dp(4f), dp(8f), dp(4f))
                    setOnClickListener { submitAdFeedback(d, reasonCode, action) }
                },
                LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.WRAP_CONTENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT,
                ).apply { marginEnd = dp(4f) },
            )
        }
        if (comp != null && comp.whyThisAdRequired && comp.whyThisAdUrl.isNotEmpty()) {
            chipsRow.addView(
                TextView(context).apply {
                    tag = "adsos-feedback-why"
                    text = strings["whyThisAd"] ?: "Why this ad"
                    textSize = 10f
                    setTextColor(0xFF38BDF8.toInt())
                    setPadding(dp(6f), dp(4f), dp(6f), dp(4f))
                    setOnClickListener {
                        if (comp.whyThisAdUrl.startsWith("https://") || comp.whyThisAdUrl.startsWith("http://")) {
                            onWhyThisAd?.invoke(comp.whyThisAdUrl)
                        }
                    }
                },
            )
        }
        if (comp != null && comp.doNotSellLink) {
            chipsRow.addView(
                TextView(context).apply {
                    tag = "adsos-feedback-dns"
                    text = strings["doNotSell"] ?: "Do Not Sell My Info"
                    textSize = 10f
                    setTextColor(0xFFCBD5E1.toInt())
                    setPadding(dp(6f), dp(4f), dp(6f), dp(4f))
                    setOnClickListener { onDoNotSell?.invoke(d) }
                },
            )
        }
        chipsRow.addView(
            TextView(context).apply {
                tag = "adsos-feedback-cancel"
                text = "✕"
                textSize = 11f
                setTextColor(0xFFCBD5E1.toInt())
                setPadding(dp(6f), dp(4f), dp(4f), dp(4f))
                setOnClickListener { closeFeedbackOverlay() }
            },
        )
        val scroller = android.widget.HorizontalScrollView(context).apply {
            isHorizontalScrollBarEnabled = false
            isFillViewport = true
            addView(chipsRow, LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT, Gravity.CENTER))
        }
        panel.addView(scroller, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT))
        feedbackOverlayView = panel
        addView(panel, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
    }

    fun closeFeedbackOverlay() {
        val existing = feedbackOverlayView ?: return
        removeView(existing)
        feedbackOverlayView = null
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
