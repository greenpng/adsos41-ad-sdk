import Foundation

/// Sandboxed MRAID 3.0 bridge generator and strict HTTPS validator for rich-media HTML5/MRAID creatives.
/// Static banner/image/HTML/text creatives remain strictly scriptless (`allowsContentJavaScript = false`, no-script CSP).
public enum AdsosMraidBridge {
    public static let version = "3.0"
    public static let sdkName = "AdsOS-iOS"
    public static let sdkVersion = "4.1.0"
    public static let staticCSP = "default-src 'none'; style-src 'unsafe-inline'; img-src https: data:; media-src https: data: blob:; base-uri 'none'"
    // IR-15: Blocks http:/unsafe schemes while permitting https: creative scripts, styles, images, media, and connect beacons.
    public static let mraidCSP = "default-src 'none'; script-src 'unsafe-inline' https:; style-src 'unsafe-inline' https:; img-src https: data:; media-src https:; connect-src https:; font-src https: data:; base-uri 'none'; form-action 'none'"

    public struct MraidEnv {
        public let version: String
        public let sdk: String
        public let sdkVersion: String
        public let appId: String
        public let ifa: String
        public let limitAdTracking: Bool
        public let coppa: Bool

        public init(
            version: String = AdsosMraidBridge.version,
            sdk: String = AdsosMraidBridge.sdkName,
            sdkVersion: String = AdsosMraidBridge.sdkVersion,
            appId: String = "",
            ifa: String = "",
            limitAdTracking: Bool = true,
            coppa: Bool = false
        ) {
            self.version = version
            self.sdk = sdk
            self.sdkVersion = sdkVersion
            self.appId = appId
            self.ifa = ifa
            self.limitAdTracking = limitAdTracking
            self.coppa = coppa
        }
    }

    public struct MraidMetrics {
        public let width: Int
        public let height: Int
        public let defaultX: Int
        public let defaultY: Int
        public let screenWidth: Int
        public let screenHeight: Int
        public let maxWidth: Int
        public let maxHeight: Int
        public let appOrientation: String
        public let orientationLocked: Bool
        public let audioVolumePercentage: Double?

        public init(
            width: Int = 320,
            height: Int = 50,
            defaultX: Int = 0,
            defaultY: Int = 0,
            screenWidth: Int = 390,
            screenHeight: Int = 844,
            maxWidth: Int = 390,
            maxHeight: Int = 844,
            appOrientation: String = "portrait",
            orientationLocked: Bool = false,
            audioVolumePercentage: Double? = nil
        ) {
            self.width = width
            self.height = height
            self.defaultX = defaultX
            self.defaultY = defaultY
            self.screenWidth = screenWidth
            self.screenHeight = screenHeight
            self.maxWidth = maxWidth
            self.maxHeight = maxHeight
            self.appOrientation = appOrientation
            self.orientationLocked = orientationLocked
            self.audioVolumePercentage = audioVolumePercentage
        }
    }

    public struct ResizeProperties: Equatable {
        public let width: Int
        public let height: Int
        public let offsetX: Int
        public let offsetY: Int
        public let allowOffscreen: Bool

        public init(width: Int, height: Int, offsetX: Int = 0, offsetY: Int = 0, allowOffscreen: Bool = true) {
            self.width = width
            self.height = height
            self.offsetX = offsetX
            self.offsetY = offsetY
            self.allowOffscreen = allowOffscreen
        }
    }

    public struct OrientationProperties: Equatable {
        public let allowOrientationChange: Bool
        public let forceOrientation: String

        public init(allowOrientationChange: Bool = true, forceOrientation: String = "none") {
            self.allowOrientationChange = allowOrientationChange
            self.forceOrientation = forceOrientation
        }
    }

    public struct CreativeDocument {
        public let html: String
        public let mraidEnabled: Bool
        public let csp: String
    }

    private static func jsQuote(_ raw: String) -> String {
        var out = "'"
        for ch in raw {
            switch ch {
            case "\\": out += "\\\\"
            case "'": out += "\\'"
            case "\n": out += "\\n"
            case "\r": out += "\\r"
            case "<": out += "\\u003c"
            case ">": out += "\\u003e"
            case "&": out += "\\u0026"
            default: out.append(ch)
            }
        }
        out += "'"
        return out
    }

    public static func isRichMediaKind(_ kind: String?) -> Bool {
        let norm = (kind ?? "").trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        return norm == "html5" || norm == "html5_bundle" || norm == "mraid"
    }

    public static func shouldEnableMraid(_ decision: AdsosClient.Decision, allowRichMediaMraid: Bool) -> Bool {
        return allowRichMediaMraid && isRichMediaKind(decision.kind)
    }

    public static func resolvePlacementType(_ decision: AdsosClient.Decision) -> String {
        let fmt = (decision.format ?? "").trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        return fmt.contains("interstitial") ? "interstitial" : "inline"
    }

    /// Strictly validates that an MRAID open/expand URL is a well-formed `https://` URL
    /// with no whitespace, control characters, userinfo credentials, or non-HTTPS schemes.
    public static func isValidHttpsURL(_ rawURL: String?) -> URL? {
        guard let raw = rawURL else { return nil }
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, trimmed.count <= 2048 else { return nil }
        if trimmed.rangeOfCharacter(from: .whitespacesAndNewlines) != nil ||
           trimmed.rangeOfCharacter(from: .controlCharacters) != nil {
            return nil
        }
        guard trimmed.lowercased().hasPrefix("https://"),
              let comps = URLComponents(string: trimmed),
              comps.scheme?.lowercased() == "https",
              let host = comps.host, !host.isEmpty,
              comps.user == nil, comps.password == nil,
              let url = comps.url else {
            return nil
        }
        return url
    }

    public static func buildBridgeScript(
        placementType: String,
        width: Int = 320,
        height: Int = 50,
        initiallyViewable: Bool = false,
        env: MraidEnv = MraidEnv(),
        metrics: MraidMetrics? = nil
    ) -> String {
        let safePlacement = (placementType == "interstitial") ? "interstitial" : "inline"
        let safeW = max(0, metrics?.width ?? width)
        let safeH = max(0, metrics?.height ?? height)
        let defX = max(0, metrics?.defaultX ?? 0)
        let defY = max(0, metrics?.defaultY ?? 0)
        let screenW = max(safeW, metrics?.screenWidth ?? max(390, safeW))
        let screenH = max(safeH, metrics?.screenHeight ?? max(844, safeH))
        let maxW = max(safeW, metrics?.maxWidth ?? screenW)
        let maxH = max(safeH, metrics?.maxHeight ?? screenH)
        let orientRaw = (metrics?.appOrientation ?? (screenW > screenH ? "landscape" : "portrait")).lowercased()
        let safeOrient = (orientRaw == "landscape" || orientRaw == "portrait" || orientRaw == "none") ? orientRaw : "portrait"
        let initLocked = (metrics?.orientationLocked ?? false) ? "true" : "false"
        let initVis = initiallyViewable ? "true" : "false"
        let initVol: String = metrics?.audioVolumePercentage.map { String(format: "%.1f", max(0.0, min(100.0, $0))) } ?? "null"
        return """
        (function(){
          'use strict';
          if (!window.MRAID_ENV) {
            Object.defineProperty(window, 'MRAID_ENV', {
              value: Object.freeze({
                version: \(jsQuote(env.version)),
                sdk: \(jsQuote(env.sdk)),
                sdkVersion: \(jsQuote(env.sdkVersion)),
                appId: \(jsQuote(env.appId)),
                ifa: \(jsQuote(env.ifa)),
                limitAdTracking: \(env.limitAdTracking ? "true" : "false"),
                coppa: \(env.coppa ? "true" : "false")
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
          var placementType = '\(safePlacement)';
          var viewable = \(initVis);
          var customClose = false;
          var defaultX = \(defX);
          var defaultY = \(defY);
          var defaultW = \(safeW);
          var defaultH = \(safeH);
          var curX = defaultX;
          var curY = defaultY;
          var curW = defaultW;
          var curH = defaultH;
          var screenW = \(screenW);
          var screenH = \(screenH);
          var maxW = \(maxW);
          var maxH = \(maxH);
          var appOrientation = '\(safeOrient)';
          var appOrientationLocked = \(initLocked);
          var lastExposedPct = viewable ? 100.0 : 0.0;
          var lastVisibleRect = viewable ? { x: curX, y: curY, width: curW, height: curH } : null;
          var lastAudioVol = \(initVol);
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
            if (!s || s.length > 2048 || /[\\s\\u0000-\\u001f\\u007f]/.test(s)) return false;
            if (!/^https:\\/\\//i.test(s)) return false;
            try {
              var u = new URL(s);
              return u.protocol === 'https:' && !!u.hostname && !u.username && !u.password;
            } catch (_) {
              return false;
            }
          }

          function postNative(payload) {
            try {
              if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.adsosMraid) {
                window.webkit.messageHandlers.adsosMraid.postMessage(payload);
              }
            } catch (_) {}
          }

          var mraid = {
            getVersion: function() { return '\(version)'; },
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
              postNative({ action: 'open', url: String(url).trim() });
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
              postNative({ action: 'close' });
            },
            unload: function() {
              if (state !== 'hidden') {
                state = 'hidden';
                emit('stateChange', state);
              }
              postNative({ action: 'unload' });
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
              postNative({ action: 'expand', url: url ? String(url).trim() : '' });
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
              postNative({
                action: 'resize',
                width: curW,
                height: curH,
                offsetX: resizeProps.offsetX,
                offsetY: resizeProps.offsetY,
                allowOffscreen: Boolean(resizeProps.allowOffscreen)
              });
              return true;
            },
            useCustomClose: function(flag) {
              customClose = Boolean(flag);
              expandProps.useCustomClose = customClose;
              postNative({ action: 'useCustomClose', useCustom: customClose });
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
              postNative({
                action: 'setOrientationProperties',
                allowOrientationChange: orientationProps.allowOrientationChange,
                forceOrientation: orientationProps.forceOrientation
              });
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
        """
    }

    /// Resolves and validates a safe `html5_bundle` entry URL (`https://` or loopback `http://`),
    /// normalizing trailing directory paths to `/index.html` and injecting `clickTag` + `#adsos_click`.
    public static func resolveBundleEntryURL(_ rawBundleURL: String?, clickTargetURL: String? = nil) -> URL? {
        guard let raw = rawBundleURL else { return nil }
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, trimmed.count <= 2048,
              trimmed.rangeOfCharacter(from: .whitespacesAndNewlines) == nil,
              trimmed.rangeOfCharacter(from: .controlCharacters) == nil,
              let initialURL = URL(string: trimmed),
              AdsosClient.isSecurePlatformURL(initialURL),
              var comps = URLComponents(url: initialURL, resolvingAgainstBaseURL: false) else {
            return nil
        }
        let lowerPath = comps.path.lowercased()
        if !lowerPath.hasSuffix(".html") && !lowerPath.hasSuffix(".htm") {
            let basePath = comps.path.hasSuffix("/") ? String(comps.path.dropLast()) : comps.path
            comps.path = basePath + "/index.html"
        }
        if let rawClick = clickTargetURL?.trimmingCharacters(in: .whitespacesAndNewlines),
           !rawClick.isEmpty,
           let clickURL = URL(string: rawClick),
           AdsosClient.isSecurePlatformURL(clickURL) {
            var qItems = comps.queryItems ?? []
            if !qItems.contains(where: { $0.name == "clickTag" }) {
                qItems.append(URLQueryItem(name: "clickTag", value: rawClick))
                comps.queryItems = qItems
            }
            var fragComps = URLComponents()
            fragComps.query = comps.fragment
            var fItems = fragComps.queryItems ?? []
            if !fItems.contains(where: { $0.name == "adsos_click" }) {
                fItems.append(URLQueryItem(name: "adsos_click", value: rawClick))
                fragComps.queryItems = fItems
                comps.fragment = fragComps.percentEncodedQuery
            }
        }
        return comps.url
    }

    public static func buildCreativeDocument(
        _ decision: AdsosClient.Decision,
        allowRichMediaMraid: Bool,
        width: Int = 320,
        height: Int = 50,
        env: MraidEnv = MraidEnv(),
        metrics: MraidMetrics? = nil
    ) -> CreativeDocument {
        let mraidEnabled = shouldEnableMraid(decision, allowRichMediaMraid: allowRichMediaMraid)
        let csp = mraidEnabled ? mraidCSP : staticCSP
        let resolvedBundle = resolveBundleEntryURL(
            decision.bundleUrl,
            clickTargetURL: decision.clickRedirectUrl ?? decision.trackers.click
        )
        let bodyHtml: String
        if let h = decision.html {
            bodyHtml = h
        } else if let vid = AdsosMraidBridge.isValidHttpsURL(decision.videoUrl)?.absoluteString {
            let posterAttr: String = {
                guard let poster = AdsosMraidBridge.isValidHttpsURL(decision.imageUrl)?.absoluteString else { return "" }
                return " poster=\"\(AdsosStyleTokens.escapeHTML(poster))\""
            }()
            bodyHtml = "<video src=\"\(AdsosStyleTokens.escapeHTML(vid))\"\(posterAttr) playsinline muted autoplay loop style=\"width:100%;height:100%;object-fit:contain;display:block;background:#020617\"></video>"
        } else if let img = AdsosMraidBridge.isValidHttpsURL(decision.imageUrl)?.absoluteString {
            bodyHtml = "<img src=\"\(AdsosStyleTokens.escapeHTML(img))\" style=\"width:100%;height:100%;object-fit:contain;display:block\"/>"
        } else if let bUrl = resolvedBundle {
            bodyHtml = "<iframe src=\"\(AdsosStyleTokens.escapeHTML(bUrl.absoluteString))\" style=\"border:0;width:100%;height:100%;display:block\" sandbox=\"allow-scripts allow-popups allow-popups-to-escape-sandbox\" referrerpolicy=\"no-referrer\"></iframe>"
        } else {
            bodyHtml = ""
        }
        let bridgeTag = mraidEnabled
            ? "<script>\(buildBridgeScript(placementType: resolvePlacementType(decision), width: width, height: height, env: env, metrics: metrics))</script>"
            : ""
        let doc = """
        <!DOCTYPE html><html><head><meta charset="utf-8">
        <meta http-equiv="Content-Security-Policy" content="\(csp)">
        <style>html,body{margin:0;padding:0;width:100%;height:100%;overflow:hidden}</style>\(bridgeTag)</head><body>\(bodyHtml)</body></html>
        """
        return CreativeDocument(html: doc, mraidEnabled: mraidEnabled, csp: csp)
    }
}

#if canImport(UIKit) && canImport(WebKit)
import UIKit
import WebKit

@MainActor
private final class WeakMraidScriptHandler: NSObject, WKScriptMessageHandler {
    weak var owner: AdsosBannerView?
    init(_ owner: AdsosBannerView) { self.owner = owner }
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let body = message.body as? [String: Any] else { return }
        _ = owner?.handleMraidMessage(body)
    }
}

/// Thread-safe `nonisolated` container for Timer and NotificationCenter observer tokens so
/// `nonisolated deinit` in Swift 6 strict-concurrency mode never touches `@MainActor`-isolated state.
private final class BannerLifecycleCleanupBox: @unchecked Sendable {
    private let lock = NSLock()
    private var timer: Timer?
    private var observers: [NSObjectProtocol] = []

    func hasActiveTimer() -> Bool {
        lock.lock()
        defer { lock.unlock() }
        return timer != nil
    }

    func setTimer(_ newTimer: Timer?) {
        let old: Timer?
        lock.lock()
        old = timer
        timer = newTimer
        lock.unlock()
        old?.invalidate()
    }

    func invalidateTimer() {
        setTimer(nil)
    }

    func storeObservers(_ tokens: [NSObjectProtocol]) {
        let previous: [NSObjectProtocol]
        lock.lock()
        previous = observers
        observers = tokens
        lock.unlock()
        for obs in previous {
            NotificationCenter.default.removeObserver(obs)
        }
    }

    func removeAllObservers() {
        storeObservers([])
    }

    func teardown() {
        let oldTimer: Timer?
        let oldObservers: [NSObjectProtocol]
        lock.lock()
        oldTimer = timer
        timer = nil
        oldObservers = observers
        observers = []
        lock.unlock()
        oldTimer?.invalidate()
        for obs in oldObservers {
            NotificationCenter.default.removeObserver(obs)
        }
    }
}

/// AdsOS 4.0 iOS lifecycle-aware banner container view.
/// Renders ad creatives inside a sandboxed WKWebView (or sanitized passback HTML with zero
/// billing beacons), gates impression emission on navigation finish (calling releaseOnNoRender
/// on navigation error), measures real window-rect intersection across foreground ticks,
/// tracks real clicks + safe landing URLs, exposes Ad / Why this ad / Do Not Sell /
/// Report-Mute / Close controls, and releases unrendered holds via /v1/reservations/release.
@MainActor
public final class AdsosBannerView: UIView, WKNavigationDelegate {
    private let client: AdsosClient
    private let webView: WKWebView
    private var creativeTapRecognizer: UITapGestureRecognizer?
    private var activeDecision: AdsosClient.Decision?
    private var activeInput: AdsosClient.AdInput?
    private var assetLoaded = false
    private var rendered = false
    private var renderFailed = false
    private var passbackActive = false
    private var pendingShowClose = false
    private var deferComplianceReveal = false
    private var foreground = true
    private var anchored = false
    private var viewAnchorSig: String = ""
    private var firstViewableAt: String = ""
    private var continuousVisibleMs: Int64 = 0
    private var renderedAt: Date?
    private var lastTickAt: Date?
    public var requireViewportPixelForImpression: Bool = false
    /// Opt-in sandboxed MRAID 3.0 JS bridge toggle.
    /// Even when true (default), JavaScript and MRAID 3.0 are enabled ONLY for rich-media
    /// creatives (`kind` in `html5`, `html5_bundle`, `mraid`). Static banner/image/HTML/text
    /// creatives ALWAYS render scriptless with strict no-script CSP.
    public var allowRichMediaMraid: Bool = true
    public private(set) var mraidEnabledForActiveCreative: Bool = false
    public private(set) var mraidState: String = "loading"
    public private(set) var useCustomClose: Bool = false
    public private(set) var mraidResizeProperties: AdsosMraidBridge.ResizeProperties?
    public private(set) var mraidOrientationProperties: AdsosMraidBridge.OrientationProperties = AdsosMraidBridge.OrientationProperties()
    private var lastMraidViewable: Bool?
    private var lastMraidExposedPct: Double?
    private var defaultBannerFrame: CGRect?
    public private(set) var activeBundleEntryURL: URL?
    private let mraidResizeCloseButton = UIButton(type: .system)
    private nonisolated let cleanupBox = BannerLifecycleCleanupBox()
    private let complianceBar = UIStackView()
    private let adPillIconLabel = UILabel()
    private let adLabel = UILabel()
    private let aiLabel = UILabel()
    private let closeButton = UIButton(type: .system)
    private let closeVisualBadge = UILabel()
    private let feedbackOverlay = UIView()
    private let feedbackTitleLabel = UILabel()
    private let feedbackActionsStack = UIStackView()
    private let muteActionButton = UIButton(type: .system)
    private let reportButton = UIButton(type: .system)
    private let whyThisAdButton = UIButton(type: .system)
    private let doNotSellButton = UIButton(type: .system)
    private let feedbackDismissButton = UIButton(type: .system)
    private let feedbackConfirmationLabel = UILabel()
    private var pillTrailingToEdgeConstraint: NSLayoutConstraint?
    private var pillTrailingToCloseConstraint: NSLayoutConstraint?
    private var hiddenAfterClickUntil: Date?
    public private(set) var activeStyleTokens: AdsosStyleTokens = AdsosStyleTokens.defaults()
    public var locale: String = "en"

    public var isHiddenAfterClick: Bool {
        guard isHidden, let until = hiddenAfterClickUntil else { return false }
        return until > Date()
    }

    public var onFilled: ((AdsosClient.Decision) -> Void)?
    public var onPassback: ((String) -> Void)?
    public var onNoFill: (() -> Void)?
    public var onError: ((Error) -> Void)?
    public var onOpenURL: ((URL) -> Void)?
    public var onWhyThisAd: ((URL) -> Void)?
    public var onDoNotSell: ((AdsosClient.Decision) -> Void)?
    public var onReportFeedback: ((AdsosClient.Decision, String, String) -> Void)?
    public var onClose: (() -> Void)?
    public var onMraidExpand: ((URL?) -> Void)?
    public var onMraidResize: ((AdsosMraidBridge.ResizeProperties) -> Void)?
    public var onMraidUnload: (() -> Void)?
    public var onMraidOrientationChange: ((AdsosMraidBridge.OrientationProperties) -> Void)?
    public var onMraidStateChange: ((String) -> Void)?

    public init(client: AdsosClient, frame: CGRect = .zero) {
        self.client = client
        let config = WKWebViewConfiguration()
        config.allowsInlineMediaPlayback = true
        self.webView = WKWebView(frame: .zero, configuration: config)
        super.init(frame: frame)
        config.userContentController.add(WeakMraidScriptHandler(self), name: "adsosMraid")
        self.webView.navigationDelegate = self
        self.webView.scrollView.isScrollEnabled = false
        self.webView.translatesAutoresizingMaskIntoConstraints = false
        let tap = UITapGestureRecognizer(target: self, action: #selector(handleCreativeTap))
        self.creativeTapRecognizer = tap
        self.webView.addGestureRecognizer(tap)
        addSubview(self.webView)
        NSLayoutConstraint.activate([
            webView.topAnchor.constraint(equalTo: topAnchor),
            webView.bottomAnchor.constraint(equalTo: bottomAnchor),
            webView.leadingAnchor.constraint(equalTo: leadingAnchor),
            webView.trailingAnchor.constraint(equalTo: trailingAnchor),
        ])
        setupComplianceBar()
        setupMraidResizeCloseControl()
        installLifecycleObserversIfNeeded()
    }

    private func installLifecycleObserversIfNeeded() {
        let nc = NotificationCenter.default
        let bgObs = nc.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main) { [weak self] _ in
            Task { @MainActor [weak self] in
                self?.onBackground()
            }
        }
        let fgObs = nc.addObserver(forName: UIApplication.willEnterForegroundNotification, object: nil, queue: .main) { [weak self] _ in
            Task { @MainActor [weak self] in
                self?.onForeground()
            }
        }
        cleanupBox.storeObservers([bgObs, fgObs])
    }

    private func setupMraidResizeCloseControl() {
        mraidResizeCloseButton.isHidden = true
        mraidResizeCloseButton.setTitle("×", for: .normal)
        mraidResizeCloseButton.titleLabel?.font = UIFont.systemFont(ofSize: 18, weight: .semibold)
        mraidResizeCloseButton.setTitleColor(UIColor(red: 0.973, green: 0.98, blue: 0.988, alpha: 1.0), for: .normal)
        mraidResizeCloseButton.backgroundColor = UIColor(red: 0.059, green: 0.09, blue: 0.165, alpha: 0.78)
        mraidResizeCloseButton.layer.cornerRadius = 25
        mraidResizeCloseButton.layer.borderWidth = 1.0
        mraidResizeCloseButton.layer.borderColor = UIColor.white.withAlphaComponent(0.22).cgColor
        mraidResizeCloseButton.accessibilityLabel = "Close resized ad"
        mraidResizeCloseButton.frame = CGRect(x: max(0, bounds.width - 50), y: 0, width: 50, height: 50)
        mraidResizeCloseButton.autoresizingMask = [.flexibleLeftMargin, .flexibleBottomMargin]
        mraidResizeCloseButton.addTarget(self, action: #selector(handleMraidResizeCloseTap), for: .touchUpInside)
        addSubview(mraidResizeCloseButton)
    }

    @objc private func handleMraidResizeCloseTap() {
        _ = handleMraidMessage(["action": "close"])
    }

    public var isMraidResizeCloseControlVisible: Bool {
        return !mraidResizeCloseButton.isHidden
    }

    public var mraidResizeCloseControlSize: CGSize {
        return mraidResizeCloseButton.frame.size
    }

    public var isAdChoicesPillVisible: Bool {
        return !complianceBar.isHidden
    }

    public var isFeedbackOverlayVisible: Bool {
        return !feedbackOverlay.isHidden
    }

    public var adChoicesPillFrame: CGRect {
        return complianceBar.frame
    }

    public var closeButtonFrame: CGRect {
        return closeButton.frame
    }

    public func openFeedbackOverlay() {
        guard activeDecision != nil, !passbackActive else { return }
        feedbackConfirmationLabel.isHidden = true
        feedbackActionsStack.isHidden = false
        feedbackTitleLabel.isHidden = false
        feedbackOverlay.isHidden = false
        bringSubviewToFront(feedbackOverlay)
    }

    public func closeFeedbackOverlay() {
        feedbackOverlay.isHidden = true
    }

    public var isCreativeTapGestureEnabled: Bool {
        return creativeTapRecognizer?.isEnabled ?? false
    }

    public var hasRenderedImpression: Bool {
        return rendered
    }

    public var hasRenderFailed: Bool {
        return renderFailed
    }

    public override func willMove(toWindow newWindow: UIWindow?) {
        super.willMove(toWindow: newWindow)
        if newWindow == nil {
            cleanupBox.teardown()
        } else {
            installLifecycleObserversIfNeeded()
        }
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) is not supported")
    }

    public func onForeground() {
        foreground = true
        client.onForeground()
        lastTickAt = Date()
        if rendered, !renderFailed, !passbackActive, let decision = activeDecision, !cleanupBox.hasActiveTimer() {
            startViewabilityObserver(decision)
        }
    }

    public func onBackground() {
        foreground = false
        client.onBackground()
        continuousVisibleMs = 0
        cleanupBox.invalidateTimer()
    }

    public func load(_ input: AdsosClient.AdInput) {
        activeInput = input
        assetLoaded = false
        rendered = false
        renderFailed = false
        passbackActive = false
        pendingShowClose = false
        deferComplianceReveal = false
        anchored = false
        viewAnchorSig = ""
        firstViewableAt = ""
        continuousVisibleMs = 0
        renderedAt = nil
        complianceBar.isHidden = true
        closeButton.isHidden = true
        feedbackOverlay.isHidden = true
        cleanupBox.invalidateTimer()
        Task { [weak self] in
            guard let self else { return }
            do {
                let result = try await self.client.requestAd(input)
                await MainActor.run {
                    switch result {
                    case .noFill:
                        self.activeDecision = nil
                        self.complianceBar.isHidden = true
                        self.closeButton.isHidden = true
                        self.feedbackOverlay.isHidden = true
                        self.onNoFill?()
                    case .passback(let html, _, _, _):
                        self.activeDecision = nil
                        self.passbackActive = true
                        self.complianceBar.isHidden = true
                        self.closeButton.isHidden = true
                        self.feedbackOverlay.isHidden = true
                        self.renderPassbackHTML(html)
                        self.onPassback?(html)
                    case .filled(let decision):
                        self.activeDecision = decision
                        self.renderDecision(decision)
                        self.onFilled?(decision)
                    }
                }
            } catch {
                await MainActor.run {
                    self.complianceBar.isHidden = true
                    self.closeButton.isHidden = true
                    self.feedbackOverlay.isHidden = true
                    self.onError?(error)
                }
            }
        }
    }

    private func setupComplianceBar() {
        clipsToBounds = true

        // Translucent floating AdChoices corner pill ("Ad · ⓘ") — 0pt height inflation over banner bounds.
        complianceBar.axis = .horizontal
        complianceBar.spacing = 4
        complianceBar.alignment = .center
        complianceBar.isHidden = true
        complianceBar.backgroundColor = UIColor(red: 0.059, green: 0.09, blue: 0.165, alpha: 0.70)
        complianceBar.layer.cornerRadius = 9
        complianceBar.layer.borderWidth = 0.5
        complianceBar.layer.borderColor = UIColor.white.withAlphaComponent(0.18).cgColor
        complianceBar.layoutMargins = UIEdgeInsets(top: 2, left: 6, bottom: 2, right: 6)
        complianceBar.isLayoutMarginsRelativeArrangement = true
        complianceBar.translatesAutoresizingMaskIntoConstraints = false

        adLabel.font = UIFont.systemFont(ofSize: 9.5, weight: .semibold)
        adLabel.textColor = UIColor(red: 0.973, green: 0.98, blue: 0.988, alpha: 1.0)
        aiLabel.font = UIFont.systemFont(ofSize: 9, weight: .medium)
        aiLabel.textColor = UIColor(red: 0.796, green: 0.835, blue: 0.882, alpha: 1.0)

        adPillIconLabel.text = "ⓘ"
        adPillIconLabel.font = UIFont.systemFont(ofSize: 10, weight: .semibold)
        adPillIconLabel.textColor = UIColor(red: 0.973, green: 0.98, blue: 0.988, alpha: 1.0)
        adPillIconLabel.accessibilityLabel = "Ad choices and feedback"

        complianceBar.addArrangedSubview(adLabel)
        complianceBar.addArrangedSubview(aiLabel)
        complianceBar.addArrangedSubview(adPillIconLabel)
        complianceBar.isUserInteractionEnabled = true
        complianceBar.accessibilityLabel = "Ad choices and feedback"
        let pillTap = UITapGestureRecognizer(target: self, action: #selector(handleAdChoicesPillTap))
        complianceBar.addGestureRecognizer(pillTap)
        addSubview(complianceBar)

        // 44x44pt HIG hit-target close button with compact visual circle inside so banners never bloat.
        closeButton.isHidden = true
        closeButton.backgroundColor = .clear
        closeButton.accessibilityLabel = "Close ad"
        closeButton.translatesAutoresizingMaskIntoConstraints = false
        closeButton.addTarget(self, action: #selector(handleCloseTap), for: .touchUpInside)

        closeVisualBadge.text = "×"
        closeVisualBadge.font = UIFont.systemFont(ofSize: 12, weight: .bold)
        closeVisualBadge.textColor = UIColor(red: 0.973, green: 0.98, blue: 0.988, alpha: 1.0)
        closeVisualBadge.textAlignment = .center
        closeVisualBadge.backgroundColor = UIColor(red: 0.059, green: 0.09, blue: 0.165, alpha: 0.74)
        closeVisualBadge.layer.cornerRadius = 9
        closeVisualBadge.layer.masksToBounds = true
        closeVisualBadge.layer.borderWidth = 0.5
        closeVisualBadge.layer.borderColor = UIColor.white.withAlphaComponent(0.20).cgColor
        closeVisualBadge.isUserInteractionEnabled = false
        closeVisualBadge.translatesAutoresizingMaskIntoConstraints = false
        closeButton.addSubview(closeVisualBadge)
        addSubview(closeButton)

        let toEdge = complianceBar.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -4)
        let toClose = complianceBar.trailingAnchor.constraint(equalTo: closeButton.leadingAnchor, constant: -2)
        toClose.isActive = false
        pillTrailingToEdgeConstraint = toEdge
        pillTrailingToCloseConstraint = toClose

        NSLayoutConstraint.activate([
            complianceBar.topAnchor.constraint(equalTo: topAnchor, constant: 4),
            toEdge,
            closeButton.topAnchor.constraint(equalTo: topAnchor, constant: 2),
            closeButton.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -2),
            closeButton.widthAnchor.constraint(equalToConstant: 44),
            closeButton.heightAnchor.constraint(equalToConstant: 44),
            closeVisualBadge.topAnchor.constraint(equalTo: closeButton.topAnchor, constant: 2),
            closeVisualBadge.trailingAnchor.constraint(equalTo: closeButton.trailingAnchor, constant: -2),
            closeVisualBadge.widthAnchor.constraint(equalToConstant: 18),
            closeVisualBadge.heightAnchor.constraint(equalToConstant: 18),
        ])

        // In-frame translucent feedback overlay triggered on tapping "Ad · ⓘ".
        feedbackOverlay.isHidden = true
        feedbackOverlay.backgroundColor = UIColor(red: 0.059, green: 0.09, blue: 0.165, alpha: 0.92)
        feedbackOverlay.translatesAutoresizingMaskIntoConstraints = false

        feedbackTitleLabel.font = UIFont.systemFont(ofSize: 10, weight: .semibold)
        feedbackTitleLabel.textColor = UIColor(red: 0.886, green: 0.91, blue: 0.941, alpha: 1.0)
        feedbackTitleLabel.text = "Ad Choices"
        feedbackTitleLabel.translatesAutoresizingMaskIntoConstraints = false

        feedbackActionsStack.axis = .horizontal
        feedbackActionsStack.spacing = 6
        feedbackActionsStack.alignment = .center
        feedbackActionsStack.distribution = .fillProportionally
        feedbackActionsStack.translatesAutoresizingMaskIntoConstraints = false

        styleFeedbackChip(muteActionButton, title: "Mute ad", accent: false)
        muteActionButton.addTarget(self, action: #selector(handleMuteTap), for: .touchUpInside)

        styleFeedbackChip(reportButton, title: "Report", accent: false)
        reportButton.addTarget(self, action: #selector(handleReportTap), for: .touchUpInside)

        styleFeedbackChip(whyThisAdButton, title: "Why this ad", accent: true)
        whyThisAdButton.addTarget(self, action: #selector(handleWhyThisAdTap), for: .touchUpInside)

        styleFeedbackChip(doNotSellButton, title: "Do Not Sell", accent: false)
        doNotSellButton.addTarget(self, action: #selector(handleDoNotSellTap), for: .touchUpInside)

        feedbackDismissButton.setTitle("×", for: .normal)
        feedbackDismissButton.titleLabel?.font = UIFont.systemFont(ofSize: 13, weight: .bold)
        feedbackDismissButton.setTitleColor(UIColor(red: 0.796, green: 0.835, blue: 0.882, alpha: 1.0), for: .normal)
        feedbackDismissButton.accessibilityLabel = "Dismiss feedback"
        feedbackDismissButton.translatesAutoresizingMaskIntoConstraints = false
        feedbackDismissButton.addTarget(self, action: #selector(handleDismissFeedbackTap), for: .touchUpInside)

        feedbackConfirmationLabel.isHidden = true
        feedbackConfirmationLabel.font = UIFont.systemFont(ofSize: 11, weight: .semibold)
        feedbackConfirmationLabel.textColor = UIColor(red: 0.973, green: 0.98, blue: 0.988, alpha: 1.0)
        feedbackConfirmationLabel.textAlignment = .center
        feedbackConfirmationLabel.text = "Ad closed · Feedback received ✓"
        feedbackConfirmationLabel.translatesAutoresizingMaskIntoConstraints = false

        feedbackActionsStack.addArrangedSubview(muteActionButton)
        feedbackActionsStack.addArrangedSubview(reportButton)
        feedbackActionsStack.addArrangedSubview(whyThisAdButton)
        feedbackActionsStack.addArrangedSubview(doNotSellButton)

        let feedbackScroll = UIScrollView()
        feedbackScroll.showsHorizontalScrollIndicator = false
        feedbackScroll.showsVerticalScrollIndicator = false
        feedbackScroll.translatesAutoresizingMaskIntoConstraints = false
        feedbackScroll.addSubview(feedbackActionsStack)

        feedbackOverlay.addSubview(feedbackTitleLabel)
        feedbackOverlay.addSubview(feedbackScroll)
        feedbackOverlay.addSubview(feedbackDismissButton)
        feedbackOverlay.addSubview(feedbackConfirmationLabel)
        addSubview(feedbackOverlay)

        NSLayoutConstraint.activate([
            feedbackOverlay.topAnchor.constraint(equalTo: topAnchor),
            feedbackOverlay.bottomAnchor.constraint(equalTo: bottomAnchor),
            feedbackOverlay.leadingAnchor.constraint(equalTo: leadingAnchor),
            feedbackOverlay.trailingAnchor.constraint(equalTo: trailingAnchor),
            feedbackTitleLabel.leadingAnchor.constraint(equalTo: feedbackOverlay.leadingAnchor, constant: 8),
            feedbackTitleLabel.centerYAnchor.constraint(equalTo: feedbackOverlay.centerYAnchor),
            feedbackDismissButton.trailingAnchor.constraint(equalTo: feedbackOverlay.trailingAnchor, constant: -4),
            feedbackDismissButton.centerYAnchor.constraint(equalTo: feedbackOverlay.centerYAnchor),
            feedbackDismissButton.widthAnchor.constraint(equalToConstant: 28),
            feedbackDismissButton.heightAnchor.constraint(equalToConstant: 28),
            feedbackScroll.leadingAnchor.constraint(equalTo: feedbackTitleLabel.trailingAnchor, constant: 6),
            feedbackScroll.trailingAnchor.constraint(equalTo: feedbackDismissButton.leadingAnchor, constant: -4),
            feedbackScroll.topAnchor.constraint(equalTo: feedbackOverlay.topAnchor),
            feedbackScroll.bottomAnchor.constraint(equalTo: feedbackOverlay.bottomAnchor),
            feedbackActionsStack.leadingAnchor.constraint(equalTo: feedbackScroll.contentLayoutGuide.leadingAnchor),
            feedbackActionsStack.trailingAnchor.constraint(equalTo: feedbackScroll.contentLayoutGuide.trailingAnchor),
            feedbackActionsStack.centerYAnchor.constraint(equalTo: feedbackScroll.frameLayoutGuide.centerYAnchor),
            feedbackConfirmationLabel.centerXAnchor.constraint(equalTo: feedbackOverlay.centerXAnchor),
            feedbackConfirmationLabel.centerYAnchor.constraint(equalTo: feedbackOverlay.centerYAnchor),
            feedbackConfirmationLabel.leadingAnchor.constraint(greaterThanOrEqualTo: feedbackOverlay.leadingAnchor, constant: 8),
            feedbackConfirmationLabel.trailingAnchor.constraint(lessThanOrEqualTo: feedbackOverlay.trailingAnchor, constant: -8),
        ])
    }

    private func styleFeedbackChip(_ button: UIButton, title: String, accent: Bool) {
        var cfg = UIButton.Configuration.filled()
        cfg.baseBackgroundColor = UIColor.white.withAlphaComponent(accent ? 0.14 : 0.10)
        cfg.baseForegroundColor = accent
            ? UIColor(red: 0.22, green: 0.74, blue: 0.97, alpha: 1.0)
            : UIColor(red: 0.973, green: 0.98, blue: 0.988, alpha: 1.0)
        cfg.cornerStyle = .capsule
        cfg.contentInsets = NSDirectionalEdgeInsets(top: 3, leading: 7, bottom: 3, trailing: 7)
        cfg.attributedTitle = AttributedString(
            title,
            attributes: AttributeContainer([.font: UIFont.systemFont(ofSize: 9.5, weight: .semibold)])
        )
        button.configuration = cfg
    }

    private func updateFeedbackChipTitle(_ button: UIButton, title: String) {
        if var cfg = button.configuration {
            cfg.attributedTitle = AttributedString(
                title,
                attributes: AttributeContainer([.font: UIFont.systemFont(ofSize: 9.5, weight: .semibold)])
            )
            button.configuration = cfg
        } else {
            button.setTitle(title, for: .normal)
        }
    }

    public override func traitCollectionDidChange(_ previousTraitCollection: UITraitCollection?) {
        super.traitCollectionDidChange(previousTraitCollection)
        if traitCollection.hasDifferentColorAppearance(comparedTo: previousTraitCollection),
           let decision = activeDecision {
            applyComplianceUI(decision)
        }
    }

    private func applyComplianceUI(_ decision: AdsosClient.Decision) {
        let pack = AdsosClient.complianceI18nLabels[locale] ?? AdsosClient.complianceI18nLabels["en"]!
        let tokens = AdsosStyleTokens.resolve(for: decision, traitCollection: traitCollection)
        activeStyleTokens = tokens
        let comp = decision.compliance

        complianceBar.backgroundColor = tokens.badgeBgUIColor
        adLabel.textColor = tokens.badgeTextUIColor
        adPillIconLabel.textColor = tokens.badgeTextUIColor

        let rawAdText = (comp?.ad_label_text ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let compactLabel = !rawAdText.isEmpty ? rawAdText : (pack["adLabel"] ?? "Ad")
        let bannerH = bounds.height > 0 ? bounds.height : CGFloat(decision.height ?? 50)
        let isCompactBanner = bannerH <= 90
        complianceBar.accessibilityLabel = "\(compactLabel) · AdChoices"
        if isCompactBanner {
            adLabel.isHidden = true
            adLabel.text = ""
            complianceBar.layoutMargins = UIEdgeInsets(top: 2, left: 5, bottom: 2, right: 5)
        } else {
            adLabel.isHidden = false
            adLabel.text = "\(compactLabel) ·"
            complianceBar.layoutMargins = UIEdgeInsets(top: 2, left: 6, bottom: 2, right: 6)
        }

        let showAI = comp?.ai_generated ?? false
        aiLabel.isHidden = !showAI
        aiLabel.text = (comp?.ai_disclosure_text?.isEmpty == false) ? comp?.ai_disclosure_text : (pack["aiLabel"] ?? "AI")

        let showWhy = (comp?.why_this_ad_required ?? false) && !(comp?.why_this_ad_url ?? "").isEmpty
        whyThisAdButton.isHidden = !showWhy
        updateFeedbackChipTitle(whyThisAdButton, title: pack["whyThisAd"] ?? "Why this ad")

        let showDNS = comp?.do_not_sell_link ?? false
        doNotSellButton.isHidden = !showDNS
        updateFeedbackChipTitle(doNotSellButton, title: pack["doNotSell"] ?? "Do Not Sell")

        reportButton.isHidden = false
        updateFeedbackChipTitle(reportButton, title: pack["reportOrMute"] ?? "Report")

        let showClose = (comp?.one_click_close_required ?? false) || (decision.zoneControls?.closeable == true)
        pendingShowClose = showClose
        let closeDelay = (comp?.one_click_close_required == true) ? 0 : max(0, min(5, decision.zoneControls?.closeDelaySec ?? 0))
        closeButton.isEnabled = (closeDelay == 0)
        closeButton.alpha = (closeDelay == 0) ? 1.0 : 0.45
        if showClose && closeDelay > 0 {
            let expectedReq = decision.requestId
            Task { @MainActor [weak self] in
                try? await Task.sleep(nanoseconds: UInt64(closeDelay) * 1_000_000_000)
                guard let self, self.activeDecision?.requestId == expectedReq else { return }
                self.closeButton.isEnabled = true
                self.closeButton.alpha = 1.0
            }
        }
        pillTrailingToEdgeConstraint?.isActive = !showClose
        pillTrailingToCloseConstraint?.isActive = showClose

        feedbackOverlay.isHidden = true
        if deferComplianceReveal && !assetLoaded {
            complianceBar.isHidden = true
            closeButton.isHidden = true
        } else {
            complianceBar.isHidden = false
            closeButton.isHidden = !showClose
            bringSubviewToFront(complianceBar)
            if showClose {
                bringSubviewToFront(closeButton)
            }
        }
    }

    private func revealComplianceChromeIfReady() {
        guard activeDecision != nil, assetLoaded, !renderFailed, !passbackActive else { return }
        complianceBar.isHidden = false
        closeButton.isHidden = !pendingShowClose
        bringSubviewToFront(complianceBar)
        if pendingShowClose {
            bringSubviewToFront(closeButton)
        }
    }

    @objc private func handleAdChoicesPillTap() {
        if feedbackOverlay.isHidden {
            openFeedbackOverlay()
        } else {
            closeFeedbackOverlay()
        }
    }

    @objc private func handleDismissFeedbackTap() {
        closeFeedbackOverlay()
    }

    @objc private func handleMuteTap() {
        submitAdFeedback(reasonCode: "not_interested", action: "mute")
    }

    @objc private func handleWhyThisAdTap() {
        guard let raw = activeDecision?.compliance?.why_this_ad_url,
              let url = URL(string: raw),
              url.scheme?.lowercased() == "https" || url.scheme?.lowercased() == "http" else { return }
        closeFeedbackOverlay()
        onWhyThisAd?(url)
    }

    @objc private func handleDoNotSellTap() {
        guard let decision = activeDecision else { return }
        closeFeedbackOverlay()
        onDoNotSell?(decision)
    }

    @objc private func handleReportTap() {
        submitAdFeedback(reasonCode: "misleading", action: "report")
    }

    public func submitAdFeedback(reasonCode: String = "misleading", action: String = "report", comment: String = "") {
        guard let decision = activeDecision else { return }
        let inp = activeInput
        feedbackActionsStack.isHidden = true
        feedbackTitleLabel.isHidden = true
        feedbackConfirmationLabel.isHidden = false
        feedbackOverlay.isHidden = false
        bringSubviewToFront(feedbackOverlay)
        cleanupBox.invalidateTimer()
        Task { [client] in
            _ = try? await client.reportAdFeedback(
                decision: decision,
                reasonCode: reasonCode,
                action: action,
                comment: comment,
                userKey: inp?.userKey ?? "",
                siteId: inp?.siteId ?? "",
                zoneId: inp?.zoneId ?? "",
                publisherId: inp?.publisherId ?? ""
            )
        }
        onReportFeedback?(decision, reasonCode, action)
    }

    @objc private func handleCloseTap() {
        isHidden = true
        if let decision = activeDecision, !rendered, !renderFailed, !passbackActive {
            Task { [client] in
                _ = try? await client.releaseOnNoRender(decision, reason: "user_closed")
            }
        }
        onClose?()
    }

    @objc public func handleCreativeTap() {
        guard !passbackActive, !mraidEnabledForActiveCreative, let decision = activeDecision else { return }
        let ratio = computeVisibleRatioBps()
        let elapsedMs: Int64 = renderedAt.map { Int64(max(0, Date().timeIntervalSince($0) * 1000.0)) } ?? 0
        let fg = foreground
        guard let clickPlan = client.resolveDualTrackClick(decision) else { return }
        if clickPlan.shouldPostAsyncClick {
            Task { [client] in
                _ = try? await client.trackClick(decision, timeToClickMs: elapsedMs, visibleRatioBps: ratio, pageVisible: fg)
            }
        }
        if let hideSec = decision.hideAfterClickSec, hideSec > 0 {
            hiddenAfterClickUntil = Date().addingTimeInterval(TimeInterval(hideSec))
            isHidden = true
            cleanupBox.invalidateTimer()
        }
        onOpenURL?(clickPlan.url)
    }

    public func shouldEnableMraid(_ decision: AdsosClient.Decision) -> Bool {
        return AdsosMraidBridge.shouldEnableMraid(decision, allowRichMediaMraid: allowRichMediaMraid)
    }

    @discardableResult
    public func handleMraidMessage(_ body: [String: Any]) -> Bool {
        guard !passbackActive else { return false }
        let action = (body["action"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        switch action {
        case "open":
            guard let url = AdsosMraidBridge.isValidHttpsURL(body["url"] as? String) else {
                return false
            }
            if let decision = activeDecision {
                let ratio = computeVisibleRatioBps()
                let elapsedMs: Int64 = renderedAt.map { Int64(max(0, Date().timeIntervalSince($0) * 1000.0)) } ?? 0
                let fg = foreground
                Task { [client] in
                    _ = try? await client.trackClick(decision, timeToClickMs: elapsedMs, visibleRatioBps: ratio, pageVisible: fg)
                }
            }
            onOpenURL?(url)
            return true
        case "expand":
            let rawUrl = (body["url"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            var expandURL: URL? = nil
            if !rawUrl.isEmpty {
                guard let valid = AdsosMraidBridge.isValidHttpsURL(rawUrl) else { return false }
                expandURL = valid
            }
            mraidState = "expanded"
            onMraidStateChange?(mraidState)
            onMraidExpand?(expandURL)
            return true
        case "close":
            if mraidState == "expanded" || mraidState == "resized" {
                restoreDefaultBannerFrameIfNeeded()
                mraidResizeProperties = nil
                mraidState = "default"
                onMraidStateChange?(mraidState)
                webView.evaluateJavaScript("window.__adsosMraidHost && window.__adsosMraidHost.setState('default');", completionHandler: nil)
                return true
            }
            mraidState = "hidden"
            onMraidStateChange?(mraidState)
            handleCloseTap()
            return true
        case "unload":
            restoreDefaultBannerFrameIfNeeded()
            mraidState = "hidden"
            onMraidStateChange?(mraidState)
            cleanupBox.teardown()
            isHidden = true
            webView.loadHTMLString("", baseURL: nil)
            if let decision = activeDecision, !rendered, !renderFailed, !passbackActive {
                Task { [client] in
                    _ = try? await client.releaseOnNoRender(decision, reason: "mraid_unload")
                }
            }
            onMraidUnload?()
            onClose?()
            return true
        case "resize":
            let rwOpt = (body["width"] as? NSNumber)?.intValue ?? (body["width"] as? Int)
            let rhOpt = (body["height"] as? NSNumber)?.intValue ?? (body["height"] as? Int)
            guard let rw = rwOpt, let rh = rhOpt, rw > 0, rh > 0 else {
                return false
            }
            let ox = (body["offsetX"] as? NSNumber)?.intValue ?? (body["offsetX"] as? Int) ?? 0
            let oy = (body["offsetY"] as? NSNumber)?.intValue ?? (body["offsetY"] as? Int) ?? 0
            let allowOff = (body["allowOffscreen"] as? Bool) ?? ((body["allowOffscreen"] as? NSNumber)?.boolValue ?? true)
            let maxBounds = window?.bounds ?? superview?.bounds ?? UIScreen.main.bounds
            if !allowOff && (CGFloat(rw) > maxBounds.width || CGFloat(rh) > maxBounds.height) {
                return false
            }
            if defaultBannerFrame == nil {
                defaultBannerFrame = frame
            }
            let baseOrigin = defaultBannerFrame?.origin ?? frame.origin
            var targetX = baseOrigin.x + CGFloat(ox)
            var targetY = baseOrigin.y + CGFloat(oy)
            if !allowOff {
                targetX = max(maxBounds.minX, min(targetX, maxBounds.maxX - CGFloat(rw)))
                targetY = max(maxBounds.minY, min(targetY, maxBounds.maxY - CGFloat(rh)))
            }
            frame = CGRect(x: targetX, y: targetY, width: CGFloat(rw), height: CGFloat(rh))
            mraidResizeCloseButton.setTitle(useCustomClose ? "" : "×", for: .normal)
            mraidResizeCloseButton.backgroundColor = useCustomClose ? .clear : UIColor.black.withAlphaComponent(0.68)
            mraidResizeCloseButton.frame = CGRect(x: max(0, CGFloat(rw) - 50), y: 0, width: 50, height: 50)
            mraidResizeCloseButton.isHidden = false
            bringSubviewToFront(mraidResizeCloseButton)

            let props = AdsosMraidBridge.ResizeProperties(width: rw, height: rh, offsetX: ox, offsetY: oy, allowOffscreen: allowOff)
            mraidResizeProperties = props
            mraidState = "resized"
            onMraidStateChange?(mraidState)
            onMraidResize?(props)
            return true
        case "setOrientationProperties":
            let allowChange = (body["allowOrientationChange"] as? Bool) ?? ((body["allowOrientationChange"] as? NSNumber)?.boolValue ?? true)
            let rawForce = (body["forceOrientation"] as? String ?? "none").lowercased()
            let safeForce = (rawForce == "portrait" || rawForce == "landscape" || rawForce == "none") ? rawForce : "none"
            let props = AdsosMraidBridge.OrientationProperties(allowOrientationChange: allowChange, forceOrientation: safeForce)
            mraidOrientationProperties = props
            onMraidOrientationChange?(props)
            return true
        case "useCustomClose":
            useCustomClose = (body["useCustom"] as? Bool) ?? ((body["useCustom"] as? NSNumber)?.boolValue ?? false)
            if !mraidResizeCloseButton.isHidden {
                mraidResizeCloseButton.setTitle(useCustomClose ? "" : "×", for: .normal)
                mraidResizeCloseButton.backgroundColor = useCustomClose ? .clear : UIColor.black.withAlphaComponent(0.68)
            }
            return true
        default:
            return false
        }
    }

    public func notifyAudioVolumeChange(_ volumePercentage: Double?) {
        guard mraidEnabledForActiveCreative else { return }
        let jsArg = volumePercentage.map { String(format: "%.1f", max(0.0, min(100.0, $0))) } ?? "null"
        webView.evaluateJavaScript("window.__adsosMraidHost && window.__adsosMraidHost.setAudioVolume(\(jsArg));", completionHandler: nil)
    }

    private func buildMraidMetrics() -> AdsosMraidBridge.MraidMetrics {
        let screenBounds = UIScreen.main.bounds
        let winBounds = window?.bounds ?? screenBounds
        let w = Int(bounds.width > 0 ? bounds.width : 320)
        let h = Int(bounds.height > 0 ? bounds.height : 50)
        let inWin = window != nil ? convert(bounds, to: window) : frame
        let orient = screenBounds.width > screenBounds.height ? "landscape" : "portrait"
        return AdsosMraidBridge.MraidMetrics(
            width: w,
            height: h,
            defaultX: max(0, Int(inWin.origin.x.rounded())),
            defaultY: max(0, Int(inWin.origin.y.rounded())),
            screenWidth: max(w, Int(screenBounds.width.rounded())),
            screenHeight: max(h, Int(screenBounds.height.rounded())),
            maxWidth: max(w, Int(winBounds.width.rounded())),
            maxHeight: max(h, Int(winBounds.height.rounded())),
            appOrientation: orient,
            orientationLocked: !mraidOrientationProperties.allowOrientationChange,
            audioVolumePercentage: nil
        )
    }

    private func buildMraidEnv() -> AdsosMraidBridge.MraidEnv {
        return AdsosMraidBridge.MraidEnv(
            appId: Bundle.main.bundleIdentifier ?? "",
            ifa: "",
            limitAdTracking: true,
            coppa: activeInput?.consent.coppaChildDirected ?? false
        )
    }

    private func restoreDefaultBannerFrameIfNeeded() {
        mraidResizeCloseButton.isHidden = true
        if let orig = defaultBannerFrame {
            frame = orig
            defaultBannerFrame = nil
        }
    }

    private func renderPassbackHTML(_ html: String) {
        restoreDefaultBannerFrameIfNeeded()
        activeBundleEntryURL = nil
        mraidEnabledForActiveCreative = false
        creativeTapRecognizer?.isEnabled = false
        lastMraidViewable = nil
        mraidState = "default"
        webView.configuration.userContentController.removeAllUserScripts()
        let safeDoc = """
        <!DOCTYPE html><html><head><meta charset="utf-8">
        <meta http-equiv="Content-Security-Policy" content="\(AdsosMraidBridge.staticCSP)">
        <style>html,body{margin:0;padding:0;overflow:hidden}</style></head><body>\(html)</body></html>
        """
        webView.loadHTMLString(safeDoc, baseURL: nil)
    }

    public func renderDecision(_ decision: AdsosClient.Decision) {
        activeDecision = decision
        restoreDefaultBannerFrameIfNeeded()
        activeBundleEntryURL = nil

        let normKind = (decision.kind ?? "").trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        let isBundleCreative = normKind == "html5_bundle" ||
            (!(decision.bundleUrl ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty &&
             (decision.html ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
        let resolvedBundleURL = isBundleCreative
            ? AdsosMraidBridge.resolveBundleEntryURL(
                decision.bundleUrl,
                clickTargetURL: decision.clickRedirectUrl ?? decision.trackers.click
            )
            : nil
        let hasHtmlContent = !(decision.html ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        let hasImageAsset = !(decision.imageUrl ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        let hasVideoAsset = !(decision.videoUrl ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        let hasTitleOrProducts = !(decision.title ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || !(decision.products ?? []).isEmpty
        if !hasHtmlContent && !hasImageAsset && !hasVideoAsset && resolvedBundleURL == nil && !hasTitleOrProducts {
            complianceBar.isHidden = true
            closeButton.isHidden = true
            handleAssetLoadFailure(URLError(.cannotParseResponse))
            return
        }
        if isBundleCreative && resolvedBundleURL == nil && !hasHtmlContent {
            // Fail closed: NEVER render a blank <body></body> and bill an empty impression!
            complianceBar.isHidden = true
            closeButton.isHidden = true
            handleAssetLoadFailure(URLError(.badURL))
            return
        }

        let metrics = buildMraidMetrics()
        let env = buildMraidEnv()
        let doc = AdsosMraidBridge.buildCreativeDocument(
            decision,
            allowRichMediaMraid: allowRichMediaMraid,
            width: metrics.width,
            height: metrics.height,
            env: env,
            metrics: metrics
        )
        let htmlHasRemoteMedia = doc.html.range(of: "<img ", options: .caseInsensitive) != nil || doc.html.range(of: "<video ", options: .caseInsensitive) != nil
        deferComplianceReveal = hasImageAsset || hasVideoAsset || resolvedBundleURL != nil || htmlHasRemoteMedia
        applyComplianceUI(decision)
        mraidEnabledForActiveCreative = doc.mraidEnabled
        // Disable full-banner UITapGestureRecognizer when MRAID/rich-media is active so creative touches are never hijacked.
        creativeTapRecognizer?.isEnabled = !doc.mraidEnabled && resolvedBundleURL == nil
        lastMraidViewable = nil
        lastMraidExposedPct = nil
        useCustomClose = false
        mraidResizeProperties = nil
        mraidState = doc.mraidEnabled ? "loading" : "default"
        activeBundleEntryURL = resolvedBundleURL

        webView.configuration.userContentController.removeAllUserScripts()
        if let bundleURL = resolvedBundleURL {
            if doc.mraidEnabled {
                let bridgeJS = AdsosMraidBridge.buildBridgeScript(
                    placementType: AdsosMraidBridge.resolvePlacementType(decision),
                    width: metrics.width,
                    height: metrics.height,
                    env: env,
                    metrics: metrics
                )
                let userScript = WKUserScript(source: bridgeJS, injectionTime: .atDocumentStart, forMainFrameOnly: true)
                webView.configuration.userContentController.addUserScript(userScript)
            }
            webView.load(URLRequest(url: bundleURL))
        } else {
            webView.loadHTMLString(doc.html, baseURL: nil)
        }
    }

    public func computeVisibleRatioBps() -> Int {
        guard !isHidden, alpha > 0.01, let win = window else { return 0 }
        let totalArea = bounds.width * bounds.height
        guard totalArea > 0 else { return 0 }
        let inWindow = convert(bounds, to: win)
        let clipped = inWindow.intersection(win.bounds)
        guard !clipped.isNull else { return 0 }
        let visibleArea = max(0, clipped.width) * max(0, clipped.height)
        let bps = Int((visibleArea / totalArea * 10000.0).rounded())
        return max(0, min(10000, bps))
    }

    public func requiresPixelGate(_ decision: AdsosClient.Decision) -> Bool {
        return requireViewportPixelForImpression
            || decision.format?.lowercased() == "native_feed"
            || (decision.zoneControls?.appNativeRequireViewport1px == true)
    }

    public func hasAtLeastOneVisiblePixel() -> Bool {
        return computeVisibleRatioBps() > 0
    }

    private func emitGatedImpression(_ decision: AdsosClient.Decision) {
        guard !rendered, !renderFailed, !passbackActive else { return }
        rendered = true
        renderedAt = Date()
        Task { [weak self] in
            guard let self else { return }
            if let res = try? await self.client.trackImpressionWithAnchor(decision, rendered: true), !res.viewAnchorSig.isEmpty {
                self.viewAnchorSig = res.viewAnchorSig
                self.firstViewableAt = res.firstViewableAt
            }
        }
    }

    public func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard !passbackActive, let decision = activeDecision, !assetLoaded, !renderFailed else { return }
        if activeBundleEntryURL == nil && deferComplianceReveal {
            let expectedReq = decision.requestId
            webView.evaluateJavaScript(
                "(function(){var imgs=Array.from(document.images||[]);var vids=Array.from(document.querySelectorAll('video')||[]);if(imgs.length===0&&vids.length===0)return true;var imgOk=imgs.every(function(i){return i.complete&&i.naturalWidth>0;});var vidOk=vids.every(function(v){return !v.error&&(v.readyState>=2||v.poster);});return imgOk&&vidOk;})()"
            ) { [weak self] result, _ in
                Task { @MainActor [weak self] in
                    guard let self, !self.passbackActive, !self.assetLoaded, !self.renderFailed,
                          let current = self.activeDecision, current.requestId == expectedReq else { return }
                    if let ok = result as? Bool, !ok {
                        self.handleAssetLoadFailure(URLError(.cannotDecodeContentData))
                        return
                    }
                    self.completeWebViewAssetLoaded(current)
                }
            }
            return
        }
        completeWebViewAssetLoaded(decision)
    }

    private func completeWebViewAssetLoaded(_ decision: AdsosClient.Decision) {
        guard !passbackActive, !assetLoaded, !renderFailed else { return }
        assetLoaded = true
        revealComplianceChromeIfReady()
        viewAnchorSig = decision.viewAnchorToken ?? ""
        if mraidEnabledForActiveCreative {
            mraidState = "default"
            onMraidStateChange?(mraidState)
            webView.evaluateJavaScript("window.__adsosMraidHost && window.__adsosMraidHost.setReady();", completionHandler: nil)
        }
        if !requiresPixelGate(decision) || hasAtLeastOneVisiblePixel() {
            emitGatedImpression(decision)
        }
        startViewabilityObserver(decision)
    }

    public func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        handleAssetLoadFailure(error)
    }

    public func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        handleAssetLoadFailure(error)
    }

    private func handleAssetLoadFailure(_ error: Error) {
        complianceBar.isHidden = true
        closeButton.isHidden = true
        feedbackOverlay.isHidden = true
        guard !passbackActive, !renderFailed, !rendered, let decision = activeDecision else { return }
        renderFailed = true
        cleanupBox.invalidateTimer()
        Task { [client] in
            _ = try? await client.releaseOnNoRender(decision, reason: "asset_load_error")
        }
        onError?(error)
    }

    private func startViewabilityObserver(_ decision: AdsosClient.Decision) {
        cleanupBox.invalidateTimer()
        lastTickAt = Date()
        let isVideo = (decision.kind?.lowercased() == "video") || !(decision.videoUrl ?? "").isEmpty
        let minVisibleMs: Int64 = isVideo ? 2050 : 1050
        let expectedRequestId = decision.requestId
        let scheduled = Timer.scheduledTimer(withTimeInterval: 0.1, repeats: true) { [weak self] _ in
            Task { @MainActor [weak self] in
                self?.handleViewabilityTick(expectedRequestId: expectedRequestId, minVisibleMs: minVisibleMs)
            }
        }
        cleanupBox.setTimer(scheduled)
    }

    private func handleViewabilityTick(expectedRequestId: String?, minVisibleMs: Int64) {
        guard let current = self.activeDecision, current.requestId == expectedRequestId else {
            self.cleanupBox.invalidateTimer()
            return
        }
        let ratioBps = self.computeVisibleRatioBps()
        if !self.rendered {
            if self.foreground, ratioBps > 0 {
                self.emitGatedImpression(current)
            } else {
                return
            }
        }
        let now = Date()
        let visibleNow = self.foreground && ratioBps >= 5000
        if self.mraidEnabledForActiveCreative {
            let exposedPct = self.foreground ? Double(ratioBps) / 100.0 : 0.0
            if self.lastMraidExposedPct != exposedPct || self.lastMraidViewable != visibleNow {
                self.lastMraidExposedPct = exposedPct
                self.lastMraidViewable = visibleNow
                var visRectJs = "null"
                if exposedPct > 0, let win = self.window {
                    let clipped = self.convert(self.bounds, to: win).intersection(win.bounds)
                    if !clipped.isNull {
                        visRectJs = "{x:\(Int(clipped.origin.x.rounded())),y:\(Int(clipped.origin.y.rounded())),width:\(Int(clipped.width.rounded())),height:\(Int(clipped.height.rounded()))}"
                    }
                }
                let pctStr = String(format: "%.2f", exposedPct)
                self.webView.evaluateJavaScript(
                    "window.__adsosMraidHost && (window.__adsosMraidHost.setExposure(\(pctStr), \(visRectJs), null), window.__adsosMraidHost.setViewable(\(visibleNow ? "true" : "false")));",
                    completionHandler: nil
                )
            }
        }
        if visibleNow {
            if !self.anchored {
                self.anchored = true
                self.lastTickAt = now
                let anchor = self.viewAnchorSig.isEmpty ? (current.viewAnchorToken ?? "") : self.viewAnchorSig
                let firstAt = self.firstViewableAt
                Task { @MainActor [weak self] in
                    guard let self else { return }
                    if let res = try? await self.client.trackViewabilityWithAnchor(
                        current, visibleRatioBps: ratioBps, continuousVisibleMs: 0, pageVisible: true,
                        viewAnchorSig: anchor, firstViewableAt: firstAt
                    ), !res.viewAnchorSig.isEmpty {
                        self.viewAnchorSig = res.viewAnchorSig
                        self.firstViewableAt = res.firstViewableAt
                    }
                }
            } else if let prev = self.lastTickAt {
                self.continuousVisibleMs += Int64(max(0, now.timeIntervalSince(prev) * 1000.0))
                self.lastTickAt = now
                if self.continuousVisibleMs >= minVisibleMs {
                    let elapsed = self.continuousVisibleMs
                    let anchor = self.viewAnchorSig.isEmpty ? (current.viewAnchorToken ?? "") : self.viewAnchorSig
                    let firstAt = self.firstViewableAt
                    self.cleanupBox.invalidateTimer()
                    let clientRef = self.client
                    Task {
                        _ = try? await clientRef.trackViewabilityWithAnchor(
                            current, visibleRatioBps: ratioBps, continuousVisibleMs: Int(elapsed), pageVisible: true,
                            viewAnchorSig: anchor, firstViewableAt: firstAt
                        )
                    }
                }
            }
        } else {
            self.continuousVisibleMs = 0
            self.lastTickAt = now
        }
    }

    public func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, preferences: WKWebpagePreferences, decisionHandler: @escaping (WKNavigationActionPolicy, WKWebpagePreferences) -> Void) {
        preferences.allowsContentJavaScript = mraidEnabledForActiveCreative || activeBundleEntryURL != nil
        guard navigationAction.navigationType == .linkActivated else {
            decisionHandler(.allow, preferences)
            return
        }
        if mraidEnabledForActiveCreative {
            if let targetStr = navigationAction.request.url?.absoluteString,
               AdsosMraidBridge.isValidHttpsURL(targetStr) != nil {
                _ = handleMraidMessage(["action": "open", "url": targetStr])
            }
            decisionHandler(.cancel, preferences)
            return
        }
        handleCreativeTap()
        decisionHandler(.cancel, preferences)
    }

    public func destroy() {
        cleanupBox.teardown()
        restoreDefaultBannerFrameIfNeeded()
        webView.configuration.userContentController.removeAllUserScripts()
        webView.configuration.userContentController.removeScriptMessageHandler(forName: "adsosMraid")
        if let decision = activeDecision, !rendered, !passbackActive {
            Task { [client] in
                _ = try? await client.releaseOnNoRender(decision, reason: "view_destroyed")
            }
        }
        activeDecision = nil
    }

    deinit {
        cleanupBox.teardown()
    }
}
#endif
