import Foundation
#if canImport(UIKit)
import UIKit
#endif

/// L2 declarative layout configuration conforming to `adsos.ad-style/v1`.
public struct AdsosStyleLayout: Equatable {
    public let direction: String
    public let gapPt: Double
    public let align: String
    public let blocks: [String]
    public let requiredBlocks: [String]

    public init(
        direction: String = "column",
        gapPt: Double = 8.0,
        align: String = "stretch",
        blocks: [String] = ["media", "title", "body", "cta"],
        requiredBlocks: [String] = ["title", "cta"]
    ) {
        self.direction = direction
        self.gapPt = gapPt
        self.align = align
        self.blocks = blocks
        self.requiredBlocks = requiredBlocks
    }

    public func sanitizedBlockOrder() -> [String] {
        let allowed: Set<String> = ["media", "image", "video", "title", "body", "cta", "sponsor", "badge", "text"]
        var out: [String] = []
        for raw in blocks {
            let norm = raw.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
            if allowed.contains(norm) && !out.contains(norm) {
                out.append(norm)
            }
        }
        return out.isEmpty ? ["media", "title", "body", "cta"] : out
    }
}

/// RGBA color components parsed from `#RGB`, `#RRGGBB`, or `#AARRGGBB`.
public struct AdsosRGBA: Equatable {
    public let r: Double
    public let g: Double
    public let b: Double
    public let a: Double

    public init(r: Double, g: Double, b: Double, a: Double = 1.0) {
        self.r = r
        self.g = g
        self.b = b
        self.a = a
    }

    public var cssString: String {
        let ri = Int((max(0.0, min(1.0, r)) * 255.0).rounded())
        let gi = Int((max(0.0, min(1.0, g)) * 255.0).rounded())
        let bi = Int((max(0.0, min(1.0, b)) * 255.0).rounded())
        let ac = max(0.0, min(1.0, a))
        if ac >= 0.999 {
            return String(format: "#%02X%02X%02X", ri, gi, bi)
        }
        return String(format: "rgba(%d,%d,%d,%.2f)", ri, gi, bi, ac)
    }
}

/// L1/L2 commercial style token parser conforming to `adsos.ad-style/v1`.
/// Rejects CSS/script injection tokens and falls back cleanly to crisp light/dark palettes.
public struct AdsosStyleTokens: Equatable {
    public static let schemaVersionDefault = "adsos.ad-style/v1"
    public static let defaultLightBg = "#FFFFFF"
    public static let defaultLightText = "#0F172A"
    public static let defaultLightMuted = "#475569"
    public static let defaultLightBorder = "#E2E8F0"
    public static let defaultDarkBg = "#0F172A"
    public static let defaultDarkText = "#F8FAFC"
    public static let defaultDarkMuted = "#94A3B8"
    public static let defaultDarkBorder = "#334155"
    public static let defaultAccent = "#2563EB"
    public static let defaultBadgeBg = "#B30F172A"
    public static let defaultBadgeText = "#F8FAFC"

    public let schemaVersion: String
    public let styleId: String
    public let version: String
    public let level: String
    public let darkMode: Bool
    public let bgColor: String
    public let textColor: String
    public let mutedTextColor: String
    public let borderColor: String
    public let ctaBgColor: String
    public let ctaTextColor: String
    public let ctaLabel: String
    public let accentColor: String
    public let badgeBgColor: String
    public let badgeTextColor: String
    public let cornerRadiusPt: Double
    public let paddingPt: Double
    public let countdownSeconds: Int
    public let fontFamily: String
    public let layout: AdsosStyleLayout
    public let rawTokens: [String: String]

    public init(
        schemaVersion: String = AdsosStyleTokens.schemaVersionDefault,
        styleId: String = "",
        version: String = "1.0.0",
        level: String = "L1",
        darkMode: Bool = false,
        bgColor: String = AdsosStyleTokens.defaultLightBg,
        textColor: String = AdsosStyleTokens.defaultLightText,
        mutedTextColor: String = AdsosStyleTokens.defaultLightMuted,
        borderColor: String = AdsosStyleTokens.defaultLightBorder,
        ctaBgColor: String = AdsosStyleTokens.defaultAccent,
        ctaTextColor: String = "#FFFFFF",
        ctaLabel: String = "Learn more",
        accentColor: String = AdsosStyleTokens.defaultAccent,
        badgeBgColor: String = AdsosStyleTokens.defaultBadgeBg,
        badgeTextColor: String = AdsosStyleTokens.defaultBadgeText,
        cornerRadiusPt: Double = 12.0,
        paddingPt: Double = 12.0,
        countdownSeconds: Int = 5,
        fontFamily: String = "",
        layout: AdsosStyleLayout = AdsosStyleLayout(),
        rawTokens: [String: String] = [:]
    ) {
        self.schemaVersion = schemaVersion
        self.styleId = styleId
        self.version = version
        self.level = level
        self.darkMode = darkMode
        self.bgColor = bgColor
        self.textColor = textColor
        self.mutedTextColor = mutedTextColor
        self.borderColor = borderColor
        self.ctaBgColor = ctaBgColor
        self.ctaTextColor = ctaTextColor
        self.ctaLabel = ctaLabel
        self.accentColor = accentColor
        self.badgeBgColor = badgeBgColor
        self.badgeTextColor = badgeTextColor
        self.cornerRadiusPt = cornerRadiusPt
        self.paddingPt = paddingPt
        self.countdownSeconds = countdownSeconds
        self.fontFamily = fontFamily
        self.layout = layout
        self.rawTokens = rawTokens
    }

    public static func defaults(darkMode: Bool = false) -> AdsosStyleTokens {
        return AdsosStyleTokens(
            darkMode: darkMode,
            bgColor: darkMode ? defaultDarkBg : defaultLightBg,
            textColor: darkMode ? defaultDarkText : defaultLightText,
            mutedTextColor: darkMode ? defaultDarkMuted : defaultLightMuted,
            borderColor: darkMode ? defaultDarkBorder : defaultLightBorder
        )
    }

    public static func sanitizeTokenValue(_ raw: String?) -> String? {
        guard let v = raw?.trimmingCharacters(in: .whitespacesAndNewlines),
              !v.isEmpty, v.count <= 128 else {
            return nil
        }
        let low = v.lowercased()
        if low.contains("url(") || low.contains("javascript:") || low.contains("expression(") {
            return nil
        }
        let forbidden = CharacterSet(charactersIn: ";{}<>\\")
        if v.rangeOfCharacter(from: forbidden) != nil {
            return nil
        }
        let allowed = CharacterSet(charactersIn: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789#(),.% _:/'\"-")
        if v.unicodeScalars.contains(where: { !allowed.contains($0) }) {
            return nil
        }
        return v
    }

    public static func normalizeHexColor(_ raw: String?, fallback: String) -> String {
        guard let safe = sanitizeTokenValue(raw) else {
            return fallback
        }
        if safe.hasPrefix("#") {
            let hex = String(safe.dropFirst())
            let hexChars = CharacterSet(charactersIn: "0123456789abcdefABCDEF")
            guard (hex.count == 3 || hex.count == 6 || hex.count == 8),
                  hex.unicodeScalars.allSatisfy({ hexChars.contains($0) }) else {
                return fallback
            }
            if hex.count == 3 {
                let chars = Array(hex)
                return "#\(chars[0])\(chars[0])\(chars[1])\(chars[1])\(chars[2])\(chars[2])".uppercased()
            }
            return "#\(hex.uppercased())"
        }
        let low = safe.lowercased()
        if (low.hasPrefix("rgba(") || low.hasPrefix("rgb(")), low.hasSuffix(")"),
           let openIdx = safe.firstIndex(of: "("), let closeIdx = safe.lastIndex(of: ")") {
            let inner = safe[safe.index(after: openIdx)..<closeIdx]
            let parts = inner.split(separator: ",").map { $0.trimmingCharacters(in: .whitespaces) }
            if parts.count == 3 || parts.count == 4,
               let r = Int(parts[0]), let g = Int(parts[1]), let b = Int(parts[2]) {
                let rc = max(0, min(255, r))
                let gc = max(0, min(255, g))
                let bc = max(0, min(255, b))
                if parts.count == 3 {
                    return String(format: "#%02X%02X%02X", rc, gc, bc)
                }
                if let af = Double(parts[3]) {
                    let ai = max(0, min(255, Int((max(0.0, min(1.0, af)) * 255.0).rounded())))
                    return String(format: "#%02X%02X%02X%02X", ai, rc, gc, bc)
                }
            }
        }
        return fallback
    }

    public static func parseRGBA(_ raw: String?, fallback: AdsosRGBA) -> AdsosRGBA {
        let norm = normalizeHexColor(raw, fallback: "")
        guard norm.hasPrefix("#") else { return fallback }
        let hex = String(norm.dropFirst())
        var val: UInt64 = 0
        guard Scanner(string: hex).scanHexInt64(&val) else { return fallback }
        if hex.count == 6 {
            let r = Double((val >> 16) & 0xFF) / 255.0
            let g = Double((val >> 8) & 0xFF) / 255.0
            let b = Double(val & 0xFF) / 255.0
            return AdsosRGBA(r: r, g: g, b: b, a: 1.0)
        }
        if hex.count == 8 {
            let a = Double((val >> 24) & 0xFF) / 255.0
            let r = Double((val >> 16) & 0xFF) / 255.0
            let g = Double((val >> 8) & 0xFF) / 255.0
            let b = Double(val & 0xFF) / 255.0
            return AdsosRGBA(r: r, g: g, b: b, a: a)
        }
        return fallback
    }

    public static func cssColor(_ raw: String?, fallback: String) -> String {
        let fb = parseRGBA(fallback, fallback: AdsosRGBA(r: 0.06, g: 0.09, b: 0.16, a: 1.0))
        return parseRGBA(raw, fallback: fb).cssString
    }

    public static func parseDimension(_ raw: String?, fallback: Double, minVal: Double = 0.0, maxVal: Double = 48.0) -> Double {
        guard let safe = sanitizeTokenValue(raw) else { return fallback }
        var numStr = ""
        var seenDot = false
        for ch in safe {
            if ch.isNumber {
                numStr.append(ch)
            } else if ch == "." && !seenDot {
                seenDot = true
                numStr.append(ch)
            } else {
                break
            }
        }
        guard let parsed = Double(numStr) else { return fallback }
        return max(minVal, min(maxVal, parsed))
    }

    public static func parseCountdown(_ raw: String?, fallback: Int = 5) -> Int {
        let d = parseDimension(raw, fallback: Double(fallback), minVal: 0.0, maxVal: 60.0)
        return Int(d)
    }

    public static func parse(descriptor: AdsosClient.StyleDescriptor?, systemDark: Bool = false) -> AdsosStyleTokens {
        guard let desc = descriptor else { return defaults(darkMode: systemDark) }
        var cleanTokens: [String: String] = [:]
        if let rawToks = desc.tokens {
            for (k, v) in rawToks {
                let nk = k.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
                guard !nk.isEmpty, nk.count <= 48 else { continue }
                if let cleanVal = sanitizeTokenValue(v) {
                    cleanTokens[nk] = cleanVal
                }
            }
        }

        func pick(_ keys: String...) -> String? {
            for k in keys {
                if let v = cleanTokens[k], !v.isEmpty { return v }
            }
            return nil
        }

        let darkRaw = pick("dark_mode", "theme", "color_scheme", "mode")?.lowercased()
        let isDark: Bool
        switch darkRaw {
        case "true", "1", "dark": isDark = true
        case "false", "0", "light": isDark = false
        default: isDark = systemDark
        }

        let base = defaults(darkMode: isDark)
        let accent = normalizeHexColor(pick("accent_color", "cta_bg", "cta_bg_color"), fallback: base.accentColor)
        let ctaBg = normalizeHexColor(pick("cta_bg", "cta_bg_color", "accent_color"), fallback: accent)

        let layout: AdsosStyleLayout
        if let dl = desc.layout {
            let dirRaw = (dl.direction ?? "column").trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
            let safeDir = (dirRaw == "row") ? "row" : "column"
            let alignRaw = (dl.align ?? "stretch").trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
            let safeAlign = ["start", "center", "end", "stretch"].contains(alignRaw) ? alignRaw : "stretch"
            let blocks = (dl.blocks ?? []).map { $0.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() }.filter { !$0.isEmpty }
            let reqBlocks = (dl.required_blocks ?? []).map { $0.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() }.filter { !$0.isEmpty }
            layout = AdsosStyleLayout(
                direction: safeDir,
                gapPt: parseDimension(dl.gap, fallback: 8.0, minVal: 0.0, maxVal: 32.0),
                align: safeAlign,
                blocks: blocks.isEmpty ? ["media", "title", "body", "cta"] : blocks,
                requiredBlocks: reqBlocks.isEmpty ? ["title", "cta"] : reqBlocks
            )
        } else {
            layout = AdsosStyleLayout()
        }

        let rawLevel = (desc.level ?? "L1").trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
        let safeLevel = ["L1", "L2", "L3"].contains(rawLevel) ? rawLevel : "L1"
        let schemaVer = (desc.schema_version?.trimmingCharacters(in: .whitespacesAndNewlines)).flatMap { $0.isEmpty ? nil : $0 } ?? schemaVersionDefault
        let version = (desc.version?.trimmingCharacters(in: .whitespacesAndNewlines)).flatMap { $0.isEmpty ? nil : $0 } ?? "1.0.0"

        return AdsosStyleTokens(
            schemaVersion: schemaVer,
            styleId: (desc.style_id ?? "").trimmingCharacters(in: .whitespacesAndNewlines),
            version: version,
            level: safeLevel,
            darkMode: isDark,
            bgColor: normalizeHexColor(pick("bg_color", "background_color", "surface_color", "card_bg"), fallback: base.bgColor),
            textColor: normalizeHexColor(pick("text_color", "foreground_color"), fallback: base.textColor),
            mutedTextColor: normalizeHexColor(pick("muted_text_color", "muted_color", "secondary_text_color"), fallback: base.mutedTextColor),
            borderColor: normalizeHexColor(pick("border_color"), fallback: base.borderColor),
            ctaBgColor: ctaBg,
            ctaTextColor: normalizeHexColor(pick("cta_text", "cta_text_color"), fallback: base.ctaTextColor),
            ctaLabel: pick("cta_label", "cta_text_label") ?? base.ctaLabel,
            accentColor: accent,
            badgeBgColor: normalizeHexColor(pick("badge_bg", "badge_bg_color"), fallback: base.badgeBgColor),
            badgeTextColor: normalizeHexColor(pick("badge_text", "badge_text_color"), fallback: base.badgeTextColor),
            cornerRadiusPt: parseDimension(pick("border_radius", "corner_radius"), fallback: base.cornerRadiusPt, minVal: 0.0, maxVal: 32.0),
            paddingPt: parseDimension(pick("padding", "card_padding"), fallback: base.paddingPt, minVal: 4.0, maxVal: 32.0),
            countdownSeconds: parseCountdown(pick("countdown_seconds", "countdown_sec"), fallback: base.countdownSeconds),
            fontFamily: pick("font_family", "font") ?? "",
            layout: layout,
            rawTokens: cleanTokens
        )
    }

    public func applyingZoneControls(_ controls: AdsosClient.ZoneControls?) -> AdsosStyleTokens {
        guard let zc = controls else { return self }
        let mode = (zc.themeMode ?? "").trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        var nextDark = darkMode
        var nextBg = bgColor
        var nextText = textColor
        var nextMuted = mutedTextColor
        var nextBorder = borderColor
        if mode == "dark" && !darkMode {
            nextDark = true
            nextBg = Self.defaultDarkBg
            nextText = Self.defaultDarkText
            nextMuted = Self.defaultDarkMuted
            nextBorder = Self.defaultDarkBorder
        } else if mode == "light" && darkMode {
            nextDark = false
            nextBg = Self.defaultLightBg
            nextText = Self.defaultLightText
            nextMuted = Self.defaultLightMuted
            nextBorder = Self.defaultLightBorder
        }

        let customBg = Self.normalizeHexColor(zc.bgColor, fallback: "")
        let customText = Self.normalizeHexColor(zc.textColor, fallback: "")
        let customAccent = Self.normalizeHexColor(zc.accentColor, fallback: "")
        let nextRadius = zc.borderRadiusPx.map { Double(max(0, min(32, $0))) } ?? cornerRadiusPt
        let nextFont = Self.sanitizeTokenValue(zc.fontFamily) ?? fontFamily
        let nextCountdown = zc.closeDelaySec.map { max(0, min(5, $0)) } ?? countdownSeconds
        func srgbLin(_ v: Int) -> Double {
            let c = Double(v) / 255.0
            return c <= 0.03928 ? c / 12.92 : pow((c + 0.055) / 1.055, 2.4)
        }
        func relLum(_ hex: String) -> Double? {
            var s = hex.trimmingCharacters(in: .whitespacesAndNewlines)
            if s.hasPrefix("#") { s.removeFirst() }
            guard s.count == 6, let val = Int(s, radix: 16) else { return nil }
            let r = (val >> 16) & 0xFF
            let g = (val >> 8) & 0xFF
            let b = val & 0xFF
            return 0.2126 * srgbLin(r) + 0.7152 * srgbLin(g) + 0.0722 * srgbLin(b)
        }
        if !customBg.isEmpty && mode != "light" && mode != "dark", let bgLum = relLum(customBg) {
            nextDark = bgLum < 0.22
            if customText.isEmpty { nextText = nextDark ? Self.defaultDarkText : Self.defaultLightText }
            nextMuted = nextDark ? Self.defaultDarkMuted : Self.defaultLightMuted
            nextBorder = nextDark ? Self.defaultDarkBorder : Self.defaultLightBorder
        }
        let nextCtaBg = customAccent.isEmpty ? ctaBgColor : customAccent
        let nextCtaText: String = {
            guard !customAccent.isEmpty, let lum = relLum(nextCtaBg) else { return ctaTextColor }
            let cWhite = 1.05 / (lum + 0.05)
            let cDark = (lum + 0.05) / (0.00881 + 0.05)
            return cDark >= cWhite ? "#0F172A" : "#FFFFFF"
        }()

        return AdsosStyleTokens(
            schemaVersion: schemaVersion,
            styleId: styleId,
            version: version,
            level: level,
            darkMode: nextDark,
            bgColor: customBg.isEmpty ? nextBg : customBg,
            textColor: customText.isEmpty ? nextText : customText,
            mutedTextColor: nextMuted,
            borderColor: nextBorder,
            ctaBgColor: nextCtaBg,
            ctaTextColor: nextCtaText,
            ctaLabel: ctaLabel,
            accentColor: customAccent.isEmpty ? accentColor : customAccent,
            badgeBgColor: badgeBgColor,
            badgeTextColor: badgeTextColor,
            cornerRadiusPt: nextRadius,
            paddingPt: paddingPt,
            countdownSeconds: nextCountdown,
            fontFamily: nextFont,
            layout: layout,
            rawTokens: rawTokens
        )
    }

    public static func parse(decision: AdsosClient.Decision?, systemDark: Bool = false) -> AdsosStyleTokens {
        return parse(descriptor: decision?.style, systemDark: systemDark).applyingZoneControls(decision?.zoneControls)
    }

    public func toCssVariables() -> String {
        var parts = [
            "--adsos-bg:\(Self.cssColor(bgColor, fallback: darkMode ? Self.defaultDarkBg : Self.defaultLightBg))",
            "--adsos-text:\(Self.cssColor(textColor, fallback: darkMode ? Self.defaultDarkText : Self.defaultLightText))",
            "--adsos-muted:\(Self.cssColor(mutedTextColor, fallback: darkMode ? Self.defaultDarkMuted : Self.defaultLightMuted))",
            "--adsos-border:\(Self.cssColor(borderColor, fallback: darkMode ? Self.defaultDarkBorder : Self.defaultLightBorder))",
            "--adsos-cta-bg:\(Self.cssColor(ctaBgColor, fallback: Self.defaultAccent))",
            "--adsos-cta-text:\(Self.cssColor(ctaTextColor, fallback: "#FFFFFF"))",
            "--adsos-accent:\(Self.cssColor(accentColor, fallback: Self.defaultAccent))",
            "--adsos-badge-bg:\(Self.cssColor(badgeBgColor, fallback: Self.defaultBadgeBg))",
            "--adsos-badge-text:\(Self.cssColor(badgeTextColor, fallback: Self.defaultBadgeText))",
            "--adsos-radius:\(Int(cornerRadiusPt.rounded()))px",
            "--adsos-pad:\(Int(paddingPt.rounded()))px",
        ]
        if !fontFamily.isEmpty {
            parts.append("--adsos-font:\(fontFamily)")
        }
        return parts.joined(separator: ";") + ";"
    }

    public static func escapeHTML(_ raw: String) -> String {
        var out = ""
        out.reserveCapacity(raw.count + 16)
        for ch in raw {
            switch ch {
            case "&": out += "&amp;"
            case "<": out += "&lt;"
            case ">": out += "&gt;"
            case "\"": out += "&quot;"
            case "'": out += "&#39;"
            default: out.append(ch)
            }
        }
        return out
    }
}

#if canImport(UIKit)
public extension AdsosRGBA {
    var uiColor: UIColor {
        UIColor(red: CGFloat(r), green: CGFloat(g), blue: CGFloat(b), alpha: CGFloat(a))
    }
}

public extension AdsosStyleTokens {
    static func resolve(for decision: AdsosClient.Decision?, traitCollection: UITraitCollection? = nil) -> AdsosStyleTokens {
        let sysDark = (traitCollection?.userInterfaceStyle == .dark)
        return parse(decision: decision, systemDark: sysDark)
    }

    var bgUIColor: UIColor {
        Self.parseRGBA(bgColor, fallback: darkMode ? AdsosRGBA(r: 0.059, g: 0.09, b: 0.165) : AdsosRGBA(r: 1, g: 1, b: 1)).uiColor
    }

    var textUIColor: UIColor {
        Self.parseRGBA(textColor, fallback: darkMode ? AdsosRGBA(r: 0.973, g: 0.98, b: 0.988) : AdsosRGBA(r: 0.059, g: 0.09, b: 0.165)).uiColor
    }

    var mutedTextUIColor: UIColor {
        Self.parseRGBA(mutedTextColor, fallback: darkMode ? AdsosRGBA(r: 0.58, g: 0.639, b: 0.722) : AdsosRGBA(r: 0.278, g: 0.333, b: 0.412)).uiColor
    }

    var borderUIColor: UIColor {
        Self.parseRGBA(borderColor, fallback: darkMode ? AdsosRGBA(r: 0.2, g: 0.255, b: 0.333) : AdsosRGBA(r: 0.886, g: 0.91, b: 0.941)).uiColor
    }

    var ctaBgUIColor: UIColor {
        Self.parseRGBA(ctaBgColor, fallback: AdsosRGBA(r: 0.145, g: 0.388, b: 0.922)).uiColor
    }

    var ctaTextUIColor: UIColor {
        Self.parseRGBA(ctaTextColor, fallback: AdsosRGBA(r: 1, g: 1, b: 1)).uiColor
    }

    var accentUIColor: UIColor {
        Self.parseRGBA(accentColor, fallback: AdsosRGBA(r: 0.145, g: 0.388, b: 0.922)).uiColor
    }

    var badgeBgUIColor: UIColor {
        Self.parseRGBA(badgeBgColor, fallback: AdsosRGBA(r: 0.059, g: 0.09, b: 0.165, a: 0.70)).uiColor
    }

    var badgeTextUIColor: UIColor {
        Self.parseRGBA(badgeTextColor, fallback: AdsosRGBA(r: 0.973, g: 0.98, b: 0.988)).uiColor
    }
}
#endif
