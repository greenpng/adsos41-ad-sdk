package io.adsos.sdk

import android.graphics.Color
import org.json.JSONArray
import org.json.JSONObject
import java.util.Locale

/**
 * L2 declarative layout configuration conforming to `adsos.ad-style/v1`.
 */
data class AdsosStyleLayout(
    val direction: String = "column",
    val gapDp: Float = 8f,
    val align: String = "stretch",
    val blocks: List<String> = listOf("media", "title", "body", "cta"),
    val requiredBlocks: List<String> = listOf("title", "cta"),
) {
    fun sanitizedBlockOrder(): List<String> {
        val allowed = setOf("media", "image", "video", "title", "body", "cta", "sponsor", "badge", "text")
        val out = ArrayList<String>(blocks.size)
        for (raw in blocks) {
            val norm = raw.trim().lowercase(Locale.US)
            if (norm in allowed && norm !in out) {
                out.add(norm)
            }
        }
        return if (out.isEmpty()) listOf("media", "title", "body", "cta") else out
    }
}

/**
 * L1/L2 commercial style token parser conforming to `adsos.ad-style/v1`.
 * Rejects CSS/script injection tokens and falls back cleanly to crisp light/dark palettes.
 */
data class AdsosStyleTokens(
    val schemaVersion: String = SCHEMA_VERSION,
    val styleId: String = "",
    val version: String = "1.0.0",
    val level: String = "L1",
    val darkMode: Boolean = false,
    val bgColor: String = DEFAULT_LIGHT_BG,
    val textColor: String = DEFAULT_LIGHT_TEXT,
    val mutedTextColor: String = DEFAULT_LIGHT_MUTED,
    val borderColor: String = DEFAULT_LIGHT_BORDER,
    val ctaBgColor: String = DEFAULT_ACCENT,
    val ctaTextColor: String = "#FFFFFF",
    val ctaLabel: String = "Learn more",
    val accentColor: String = DEFAULT_ACCENT,
    val badgeBgColor: String = DEFAULT_BADGE_BG,
    val badgeTextColor: String = DEFAULT_BADGE_TEXT,
    val cornerRadiusDp: Float = 12f,
    val paddingDp: Float = 12f,
    val countdownSeconds: Int = 5,
    val fontFamily: String = "",
    val layout: AdsosStyleLayout = AdsosStyleLayout(),
    val rawTokens: Map<String, String> = emptyMap(),
) {
    fun bgColorInt(): Int = parseColorInt(bgColor, if (darkMode) 0xFF0F172A.toInt() else 0xFFFFFFFF.toInt())
    fun textColorInt(): Int = parseColorInt(textColor, if (darkMode) 0xFFF8FAFC.toInt() else 0xFF0F172A.toInt())
    fun mutedTextColorInt(): Int = parseColorInt(mutedTextColor, if (darkMode) 0xFF94A3B8.toInt() else 0xFF475569.toInt())
    fun borderColorInt(): Int = parseColorInt(borderColor, if (darkMode) 0xFF334155.toInt() else 0xFFE2E8F0.toInt())
    fun ctaBgColorInt(): Int = parseColorInt(ctaBgColor, 0xFF2563EB.toInt())
    fun ctaTextColorInt(): Int = parseColorInt(ctaTextColor, 0xFFFFFFFF.toInt())
    fun accentColorInt(): Int = parseColorInt(accentColor, 0xFF2563EB.toInt())
    fun badgeBgColorInt(): Int = parseColorInt(badgeBgColor, 0xB30F172A.toInt())
    fun badgeTextColorInt(): Int = parseColorInt(badgeTextColor, 0xFFF8FAFC.toInt())

    fun toCssVariables(): String {
        val sb = StringBuilder()
        sb.append("--adsos-bg:").append(toCssColor(bgColor, if (darkMode) DEFAULT_DARK_BG else DEFAULT_LIGHT_BG)).append(';')
        sb.append("--adsos-text:").append(toCssColor(textColor, if (darkMode) DEFAULT_DARK_TEXT else DEFAULT_LIGHT_TEXT)).append(';')
        sb.append("--adsos-muted:").append(toCssColor(mutedTextColor, if (darkMode) DEFAULT_DARK_MUTED else DEFAULT_LIGHT_MUTED)).append(';')
        sb.append("--adsos-border:").append(toCssColor(borderColor, if (darkMode) DEFAULT_DARK_BORDER else DEFAULT_LIGHT_BORDER)).append(';')
        sb.append("--adsos-cta-bg:").append(toCssColor(ctaBgColor, DEFAULT_ACCENT)).append(';')
        sb.append("--adsos-cta-text:").append(toCssColor(ctaTextColor, "#FFFFFF")).append(';')
        sb.append("--adsos-accent:").append(toCssColor(accentColor, DEFAULT_ACCENT)).append(';')
        sb.append("--adsos-badge-bg:").append(toCssColor(badgeBgColor, DEFAULT_BADGE_BG)).append(';')
        sb.append("--adsos-badge-text:").append(toCssColor(badgeTextColor, DEFAULT_BADGE_TEXT)).append(';')
        sb.append("--adsos-radius:").append(cornerRadiusDp.toInt()).append("px;")
        sb.append("--adsos-pad:").append(paddingDp.toInt()).append("px;")
        if (fontFamily.isNotEmpty()) {
            sb.append("--adsos-font:").append(fontFamily).append(';')
        }
        return sb.toString()
    }

    fun applyZoneControls(controls: AdsosClient.ZoneControls?): AdsosStyleTokens {
        if (controls == null) return this
        val mode = controls.themeMode.trim().lowercase(Locale.US)
        var out = when (mode) {
            "dark" -> if (!darkMode) {
                copy(
                    darkMode = true,
                    bgColor = DEFAULT_DARK_BG,
                    textColor = DEFAULT_DARK_TEXT,
                    mutedTextColor = DEFAULT_DARK_MUTED,
                    borderColor = DEFAULT_DARK_BORDER,
                )
            } else {
                this
            }
            "light" -> if (darkMode) {
                copy(
                    darkMode = false,
                    bgColor = DEFAULT_LIGHT_BG,
                    textColor = DEFAULT_LIGHT_TEXT,
                    mutedTextColor = DEFAULT_LIGHT_MUTED,
                    borderColor = DEFAULT_LIGHT_BORDER,
                )
            } else {
                this
            }
            else -> this
        }
        val customBg = controls.bgColor?.let { normalizeHexColor(it, "") }?.takeIf { it.isNotEmpty() }
        val customText = controls.textColor?.let { normalizeHexColor(it, "") }?.takeIf { it.isNotEmpty() }
        val customAccent = controls.accentColor?.let { normalizeHexColor(it, "") }?.takeIf { it.isNotEmpty() }
        val customRadius = controls.borderRadiusPx?.takeIf { it >= 0 }?.coerceIn(0, 32)?.toFloat()
        val customFont = sanitizeTokenValue(controls.fontFamily)
        val customDelay = controls.closeDelaySec?.coerceIn(0, 5)
        out = out.copy(
            bgColor = customBg ?: out.bgColor,
            textColor = customText ?: out.textColor,
            accentColor = customAccent ?: out.accentColor,
            ctaBgColor = customAccent ?: out.ctaBgColor,
            cornerRadiusDp = customRadius ?: out.cornerRadiusDp,
            fontFamily = customFont ?: out.fontFamily,
            countdownSeconds = customDelay ?: out.countdownSeconds,
        )
        return out
    }

    companion object {
        const val SCHEMA_VERSION = "adsos.ad-style/v1"
        const val DEFAULT_LIGHT_BG = "#FFFFFF"
        const val DEFAULT_LIGHT_TEXT = "#0F172A"
        const val DEFAULT_LIGHT_MUTED = "#475569"
        const val DEFAULT_LIGHT_BORDER = "#E2E8F0"
        const val DEFAULT_DARK_BG = "#0F172A"
        const val DEFAULT_DARK_TEXT = "#F8FAFC"
        const val DEFAULT_DARK_MUTED = "#94A3B8"
        const val DEFAULT_DARK_BORDER = "#334155"
        const val DEFAULT_ACCENT = "#2563EB"
        const val DEFAULT_BADGE_BG = "#B30F172A"
        const val DEFAULT_BADGE_TEXT = "#F8FAFC"

        private val SAFE_TOKEN_REGEX = Regex("^[A-Za-z0-9#(),.% _:/'\"-]{1,128}$")
        private val HEX_COLOR_REGEX = Regex("^#(?:[0-9A-Fa-f]{3}|[0-9A-Fa-f]{6}|[0-9A-Fa-f]{8})$")
        private val RGBA_COLOR_REGEX = Regex("^rgba?\\(\\s*(\\d{1,3})\\s*,\\s*(\\d{1,3})\\s*,\\s*(\\d{1,3})(?:\\s*,\\s*([0-9]*\\.?[0-9]+))?\\s*\\)$", RegexOption.IGNORE_CASE)
        private val NUMBER_PREFIX_REGEX = Regex("^([0-9]+(?:\\.[0-9]+)?)")

        fun sanitizeTokenValue(raw: String?): String? {
            val v = raw?.trim().orEmpty()
            if (v.isEmpty() || v.length > 128) return null
            val low = v.lowercase(Locale.US)
            if (low.contains("url(") || low.contains("javascript:") || low.contains("expression(")) {
                return null
            }
            if (v.indexOfAny(charArrayOf(';', '{', '}', '<', '>', '\\')) >= 0) {
                return null
            }
            return if (SAFE_TOKEN_REGEX.matches(v)) v else null
        }

        fun normalizeHexColor(raw: String?, fallback: String): String {
            val safe = sanitizeTokenValue(raw) ?: return fallback
            if (HEX_COLOR_REGEX.matches(safe)) {
                if (safe.length == 4) {
                    val r = safe[1]
                    val g = safe[2]
                    val b = safe[3]
                    return "#$r$r$g$g$b$b".uppercase(Locale.US)
                }
                return safe.uppercase(Locale.US)
            }
            val rgbaMatch = RGBA_COLOR_REGEX.matchEntire(safe)
            if (rgbaMatch != null) {
                val r = (rgbaMatch.groupValues[1].toIntOrNull() ?: return fallback).coerceIn(0, 255)
                val g = (rgbaMatch.groupValues[2].toIntOrNull() ?: return fallback).coerceIn(0, 255)
                val b = (rgbaMatch.groupValues[3].toIntOrNull() ?: return fallback).coerceIn(0, 255)
                val aRaw = rgbaMatch.groupValues[4]
                if (aRaw.isEmpty()) {
                    return String.format(Locale.US, "#%02X%02X%02X", r, g, b)
                }
                val aF = (aRaw.toFloatOrNull() ?: 1f).coerceIn(0f, 1f)
                val aI = (aF * 255f + 0.5f).toInt().coerceIn(0, 255)
                return String.format(Locale.US, "#%02X%02X%02X%02X", aI, r, g, b)
            }
            return fallback
        }

        fun toCssColor(raw: String?, fallback: String): String {
            val norm = normalizeHexColor(raw, fallback)
            if (norm.length == 9 && norm.startsWith("#")) {
                val a = norm.substring(1, 3).toIntOrNull(16) ?: 255
                val r = norm.substring(3, 5).toIntOrNull(16) ?: 15
                val g = norm.substring(5, 7).toIntOrNull(16) ?: 23
                val b = norm.substring(7, 9).toIntOrNull(16) ?: 42
                return String.format(Locale.US, "rgba(%d,%d,%d,%.2f)", r, g, b, a / 255.0)
            }
            return norm
        }

        fun parseColorInt(raw: String?, fallback: Int): Int {
            val hex = raw?.trim().orEmpty()
            if (!HEX_COLOR_REGEX.matches(hex)) return fallback
            val normalized = if (hex.length == 4) {
                "#${hex[1]}${hex[1]}${hex[2]}${hex[2]}${hex[3]}${hex[3]}"
            } else {
                hex
            }
            return runCatching { Color.parseColor(normalized) }.getOrDefault(fallback)
        }

        fun parseDp(raw: String?, fallback: Float, minVal: Float = 0f, maxVal: Float = 48f): Float {
            val safe = sanitizeTokenValue(raw) ?: return fallback
            val m = NUMBER_PREFIX_REGEX.find(safe) ?: return fallback
            val parsed = m.groupValues[1].toFloatOrNull() ?: return fallback
            return parsed.coerceIn(minVal, maxVal)
        }

        fun parseCountdown(raw: String?, fallback: Int = 5): Int {
            val safe = sanitizeTokenValue(raw) ?: return fallback
            val m = NUMBER_PREFIX_REGEX.find(safe) ?: return fallback
            val parsed = m.groupValues[1].toFloatOrNull()?.toInt() ?: return fallback
            return parsed.coerceIn(0, 60)
        }

        fun defaults(darkMode: Boolean = false): AdsosStyleTokens = AdsosStyleTokens(
            darkMode = darkMode,
            bgColor = if (darkMode) DEFAULT_DARK_BG else DEFAULT_LIGHT_BG,
            textColor = if (darkMode) DEFAULT_DARK_TEXT else DEFAULT_LIGHT_TEXT,
            mutedTextColor = if (darkMode) DEFAULT_DARK_MUTED else DEFAULT_LIGHT_MUTED,
            borderColor = if (darkMode) DEFAULT_DARK_BORDER else DEFAULT_LIGHT_BORDER,
        )

        fun resolve(decision: AdsosClient.Decision?, systemDark: Boolean = false): AdsosStyleTokens {
            val base = decision?.style ?: defaults(systemDark)
            return base.applyZoneControls(decision?.zoneControls)
        }

        fun parse(obj: JSONObject?, systemDark: Boolean = false): AdsosStyleTokens {
            if (obj == null) return defaults(systemDark)
            val cleanTokens = LinkedHashMap<String, String>()
            val tokObj = obj.optJSONObject("tokens")
            if (tokObj != null) {
                val keys = tokObj.keys()
                while (keys.hasNext()) {
                    val k = keys.next()
                    val nk = k.trim().lowercase(Locale.US)
                    if (nk.isEmpty() || nk.length > 48) continue
                    val rawVal = if (tokObj.isNull(k)) null else tokObj.opt(k)?.toString()
                    val cleanVal = sanitizeTokenValue(rawVal)
                    if (cleanVal != null) {
                        cleanTokens[nk] = cleanVal
                    }
                }
            }

            fun pick(vararg keys: String): String? {
                for (k in keys) {
                    val v = cleanTokens[k]
                    if (!v.isNullOrEmpty()) return v
                }
                return null
            }

            fun srgbLin(ch: Int): Double {
                val c = ch / 255.0
                return if (c <= 0.03928) c / 12.92 else Math.pow((c + 0.055) / 1.055, 2.4)
            }
            fun relLum(hexColor: String): Double? {
                val cInt = runCatching { parseColorInt(hexColor, 0) }.getOrDefault(0)
                if (cInt == 0) return null
                return 0.2126 * srgbLin((cInt shr 16) and 0xFF) +
                    0.7152 * srgbLin((cInt shr 8) and 0xFF) +
                    0.0722 * srgbLin(cInt and 0xFF)
            }
            fun contrastText(hexBg: String, fallback: String): String {
                val lum = relLum(hexBg) ?: return fallback
                val cWhite = 1.05 / (lum + 0.05)
                val cDark = (lum + 0.05) / (0.00881 + 0.05)
                return if (cDark >= cWhite) "#0F172A" else "#FFFFFF"
            }

            val darkToken = pick("dark_mode", "theme", "color_scheme", "mode")?.lowercase(Locale.US)
            val customBgRaw = pick("bg_color", "background_color", "surface_color", "card_bg")
            val customBgLum = customBgRaw?.let { relLum(normalizeHexColor(it, "")) }
            val isDark = when (darkToken) {
                "true", "1", "dark" -> true
                "false", "0", "light" -> false
                else -> if (customBgLum != null) customBgLum < 0.22 else systemDark
            }
            val base = defaults(isDark)
            val accent = normalizeHexColor(pick("accent_color", "cta_bg", "cta_bg_color"), base.accentColor)
            val ctaBg = normalizeHexColor(pick("cta_bg", "cta_bg_color", "accent_color"), accent)
            val autoCtaText = contrastText(ctaBg, base.ctaTextColor)

            val layoutObj = obj.optJSONObject("layout")
            val layout = if (layoutObj != null) {
                val dir = layoutObj.optString("direction", "column").trim().lowercase(Locale.US)
                val safeDir = if (dir == "row") "row" else "column"
                val align = layoutObj.optString("align", "stretch").trim().lowercase(Locale.US)
                val safeAlign = if (align in setOf("start", "center", "end", "stretch")) align else "stretch"
                AdsosStyleLayout(
                    direction = safeDir,
                    gapDp = parseDp(layoutObj.optString("gap", ""), 8f, 0f, 32f),
                    align = safeAlign,
                    blocks = readStringList(layoutObj.optJSONArray("blocks"), listOf("media", "title", "body", "cta")),
                    requiredBlocks = readStringList(layoutObj.optJSONArray("required_blocks"), listOf("title", "cta")),
                )
            } else {
                AdsosStyleLayout()
            }

            val rawLevel = obj.optString("level", "L1").trim().uppercase(Locale.US)
            val safeLevel = if (rawLevel in setOf("L1", "L2", "L3")) rawLevel else "L1"
            val schemaVer = obj.optString("schema_version", SCHEMA_VERSION).ifBlank { SCHEMA_VERSION }
            val ctaLabel = pick("cta_label", "cta_text_label") ?: base.ctaLabel

            return AdsosStyleTokens(
                schemaVersion = schemaVer,
                styleId = obj.optString("style_id", "").trim(),
                version = obj.optString("version", "1.0.0").ifBlank { "1.0.0" },
                level = safeLevel,
                darkMode = isDark,
                bgColor = normalizeHexColor(pick("bg_color", "background_color", "surface_color", "card_bg"), base.bgColor),
                textColor = normalizeHexColor(pick("text_color", "foreground_color"), base.textColor),
                mutedTextColor = normalizeHexColor(pick("muted_text_color", "muted_color", "secondary_text_color"), base.mutedTextColor),
                borderColor = normalizeHexColor(pick("border_color"), base.borderColor),
                ctaBgColor = ctaBg,
                ctaTextColor = normalizeHexColor(pick("cta_text", "cta_text_color"), autoCtaText),
                ctaLabel = ctaLabel,
                accentColor = accent,
                badgeBgColor = normalizeHexColor(pick("badge_bg", "badge_bg_color"), base.badgeBgColor),
                badgeTextColor = normalizeHexColor(pick("badge_text", "badge_text_color"), base.badgeTextColor),
                cornerRadiusDp = parseDp(pick("border_radius", "corner_radius"), base.cornerRadiusDp, 0f, 32f),
                paddingDp = parseDp(pick("padding", "card_padding"), base.paddingDp, 4f, 32f),
                countdownSeconds = parseCountdown(pick("countdown_seconds", "countdown_sec"), base.countdownSeconds),
                fontFamily = pick("font_family", "font") ?: "",
                layout = layout,
                rawTokens = cleanTokens,
            )
        }

        private fun readStringList(arr: JSONArray?, fallback: List<String>): List<String> {
            if (arr == null || arr.length() == 0) return fallback
            val out = ArrayList<String>(arr.length())
            for (i in 0 until arr.length()) {
                val item = arr.optString(i, "").trim().lowercase(Locale.US)
                if (item.isNotEmpty()) out.add(item)
            }
            return if (out.isEmpty()) fallback else out
        }

        fun escapeHtml(raw: String): String {
            val sb = StringBuilder(raw.length + 16)
            for (ch in raw) {
                when (ch) {
                    '&' -> sb.append("&amp;")
                    '<' -> sb.append("&lt;")
                    '>' -> sb.append("&gt;")
                    '"' -> sb.append("&quot;")
                    '\'' -> sb.append("&#39;")
                    else -> sb.append(ch)
                }
            }
            return sb.toString()
        }
    }
}
