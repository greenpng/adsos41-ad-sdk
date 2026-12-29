using System;
using System.Collections.Generic;
using System.Globalization;
using System.Text;
using System.Text.RegularExpressions;

namespace Adsos.Sdk.Core
{
    /// <summary>
    /// Engine-free normalized RGBA color struct (0..1 per channel) compatible with both .NET 8 and Unity C# 9.
    /// </summary>
    public readonly struct AdsosColorRgba : IEquatable<AdsosColorRgba>
    {
        public readonly float R;
        public readonly float G;
        public readonly float B;
        public readonly float A;

        public AdsosColorRgba(float r, float g, float b, float a = 1f)
        {
            R = Clamp01(r);
            G = Clamp01(g);
            B = Clamp01(b);
            A = Clamp01(a);
        }

        private static float Clamp01(float v)
        {
            if (v < 0f) return 0f;
            if (v > 1f) return 1f;
            return v;
        }

        public string ToCssString()
        {
            int ri = (int)Math.Round(R * 255f);
            int gi = (int)Math.Round(G * 255f);
            int bi = (int)Math.Round(B * 255f);
            if (A >= 0.999f)
            {
                return string.Format(CultureInfo.InvariantCulture, "#{0:X2}{1:X2}{2:X2}", ri, gi, bi);
            }
            return string.Format(CultureInfo.InvariantCulture, "rgba({0},{1},{2},{3:0.00})", ri, gi, bi, A);
        }

        public bool Equals(AdsosColorRgba other)
        {
            return Math.Abs(R - other.R) < 0.0005f &&
                   Math.Abs(G - other.G) < 0.0005f &&
                   Math.Abs(B - other.B) < 0.0005f &&
                   Math.Abs(A - other.A) < 0.0005f;
        }

        public override bool Equals(object obj)
        {
            return obj is AdsosColorRgba other && Equals(other);
        }

        public override int GetHashCode()
        {
            unchecked
            {
                int h = 17;
                h = h * 31 + ((int)Math.Round(R * 255f));
                h = h * 31 + ((int)Math.Round(G * 255f));
                h = h * 31 + ((int)Math.Round(B * 255f));
                h = h * 31 + ((int)Math.Round(A * 255f));
                return h;
            }
        }
    }

    /// <summary>
    /// L2 declarative layout configuration conforming to `adsos.ad-style/v1`.
    /// </summary>
    [Serializable]
    public sealed class AdsosStyleLayout
    {
        public string direction = "column";
        public string gap = "8px";
        public float gapPx = 8f;
        public string align = "stretch";
        public string[] blocks = new[] { "media", "title", "body", "cta" };
        public string[] required_blocks = new[] { "title", "cta" };

        private static readonly HashSet<string> AllowedBlocks = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
        {
            "media", "image", "video", "title", "body", "cta", "sponsor", "badge", "text"
        };

        public string[] SanitizedBlockOrder()
        {
            var result = new List<string>();
            if (blocks != null)
            {
                for (int i = 0; i < blocks.Length; i++)
                {
                    var raw = blocks[i];
                    if (string.IsNullOrWhiteSpace(raw)) continue;
                    var norm = raw.Trim().ToLowerInvariant();
                    if (AllowedBlocks.Contains(norm) && !result.Contains(norm))
                    {
                        result.Add(norm);
                    }
                }
            }
            if (result.Count == 0)
            {
                return new[] { "media", "title", "body", "cta" };
            }
            return result.ToArray();
        }
    }

    [Serializable]
    public sealed class AdsosStyleTokenEntry
    {
        public string key = "";
        public string value = "";
    }

    [Serializable]
    public sealed class AdsosStyleDescriptor
    {
        public string schema_version = AdsosStyleTokens.SchemaVersionDefault;
        public string style_id = "";
        public string version = "1.0.0";
        public string level = "L1";
        public AdsosStyleTokenEntry[] token_entries;
        public AdsosStyleLayout layout;
    }

    /// <summary>
    /// Publisher-configured zone UI harmony &amp; runtime controls synced from Publisher Console.
    /// </summary>
    [Serializable]
    public sealed class AdsosZoneControls
    {
        public string themeMode = "";
        public string bgColor = "";
        public string textColor = "";
        public string accentColor = "";
        public int borderRadiusPx = -1;
        public string fontFamily = "";
        public int autoRefreshSec = 0;
        public int lazyLoadMarginPx = 0;
        public int maxAdsPerPage = 0;
        public bool hasCloseable = false;
        public bool closeable = false;
        public int closeDelaySec = -1;
        public bool hasVideoStartMuted = false;
        public bool videoStartMuted = false;
        public bool hasResponsiveScale = false;
        public bool responsiveScale = true;
        public bool appNativeRequireViewport1px = false;
        public string vastExternalCpmTrigger = "";
        public string gamAdUnit = "";

        public static AdsosZoneControls ParseJson(string json)
        {
            if (string.IsNullOrWhiteSpace(json)) return null;
            var zc = new AdsosZoneControls
            {
                themeMode = AdsosStyleTokens.ExtractStringField(json, "themeMode", "theme_mode") ?? "",
                bgColor = AdsosStyleTokens.ExtractStringField(json, "bgColor", "bg_color") ?? "",
                textColor = AdsosStyleTokens.ExtractStringField(json, "textColor", "text_color") ?? "",
                accentColor = AdsosStyleTokens.ExtractStringField(json, "accentColor", "accent_color") ?? "",
                fontFamily = AdsosStyleTokens.ExtractStringField(json, "fontFamily", "font_family") ?? "",
                vastExternalCpmTrigger = AdsosStyleTokens.ExtractStringField(json, "vastExternalCpmTrigger", "vast_external_cpm_trigger") ?? "",
                gamAdUnit = AdsosStyleTokens.ExtractStringField(json, "gamAdUnit", "gam_ad_unit") ?? ""
            };
            if (AdsosStyleTokens.TryExtractIntField(json, out int rad, "borderRadiusPx", "border_radius_px"))
                zc.borderRadiusPx = rad;
            if (AdsosStyleTokens.TryExtractIntField(json, out int ar, "autoRefreshSec", "auto_refresh_sec"))
                zc.autoRefreshSec = ar;
            if (AdsosStyleTokens.TryExtractIntField(json, out int lm, "lazyLoadMarginPx", "lazy_load_margin_px"))
                zc.lazyLoadMarginPx = lm;
            if (AdsosStyleTokens.TryExtractIntField(json, out int mp, "maxAdsPerPage", "max_ads_per_page"))
                zc.maxAdsPerPage = mp;
            if (AdsosStyleTokens.TryExtractBoolField(json, out bool cl, "closeable"))
            {
                zc.hasCloseable = true;
                zc.closeable = cl;
            }
            if (AdsosStyleTokens.TryExtractIntField(json, out int cd, "closeDelaySec", "close_delay_sec"))
                zc.closeDelaySec = Math.Max(0, Math.Min(5, cd));
            if (AdsosStyleTokens.TryExtractBoolField(json, out bool vm, "videoStartMuted", "video_start_muted"))
            {
                zc.hasVideoStartMuted = true;
                zc.videoStartMuted = vm;
            }
            if (AdsosStyleTokens.TryExtractBoolField(json, out bool rs, "responsiveScale", "responsive_scale"))
            {
                zc.hasResponsiveScale = true;
                zc.responsiveScale = rs;
            }
            if (AdsosStyleTokens.TryExtractBoolField(json, out bool req1px, "appNativeRequireViewport1px", "app_native_require_viewport_1px_before_imp", "app_native_require_viewport_1px"))
                zc.appNativeRequireViewport1px = req1px;
            return zc;
        }
    }

    /// <summary>
    /// Advertiser rewarded policy metadata emitted on rewarded decisions.
    /// </summary>
    [Serializable]
    public sealed class AdsosRewardPolicy
    {
        public string rewardItem = "Reward";
        public int rewardAmount = 1;
        public string verifyMode = "";

        public static AdsosRewardPolicy ParseJson(string json)
        {
            if (string.IsNullOrWhiteSpace(json)) return null;
            var item = (AdsosStyleTokens.ExtractStringField(json, "rewardItem", "reward_item") ?? "").Trim();
            int amt = 0;
            AdsosStyleTokens.TryExtractIntField(json, out amt, "rewardAmount", "reward_amount");
            if (string.IsNullOrEmpty(item) && amt <= 0) return null;
            return new AdsosRewardPolicy
            {
                rewardItem = string.IsNullOrEmpty(item) ? "Reward" : item,
                rewardAmount = amt > 0 ? amt : 1,
                verifyMode = AdsosStyleTokens.ExtractStringField(json, "verifyMode", "verify_mode") ?? ""
            };
        }
    }

    /// <summary>
    /// Advertiser DPA SKU product item.
    /// </summary>
    [Serializable]
    public sealed class AdsosProductItem
    {
        public string skuId = "";
        public string title = "";
        public string imageUrl = "";
        public string price = "";
        public string originalPrice = "";
        public string discountText = "";
        public string landingUrl = "";
    }

    /// <summary>
    /// L1/L2 commercial style token parser conforming to `adsos.ad-style/v1`.
    /// Pure engine-free C# (zero UnityEngine or System.Text.Json dependencies) so both
    /// Unity IL2CPP/Mono and .NET 8 xUnit CoreTests share identical token sanitization.
    /// </summary>
    public sealed class AdsosStyleTokens
    {
        public const string SchemaVersionDefault = "adsos.ad-style/v1";
        public const string DefaultLightBg = "#FFFFFF";
        public const string DefaultLightText = "#0F172A";
        public const string DefaultLightMuted = "#475569";
        public const string DefaultLightBorder = "#E2E8F0";
        public const string DefaultDarkBg = "#0F172A";
        public const string DefaultDarkText = "#F8FAFC";
        public const string DefaultDarkMuted = "#94A3B8";
        public const string DefaultDarkBorder = "#334155";
        public const string DefaultAccent = "#2563EB";
        public const string DefaultBadgeBg = "#B30F172A";
        public const string DefaultBadgeText = "#F8FAFC";

        private static readonly Regex SafeTokenRegex = new Regex("^[A-Za-z0-9#(),.% _:/'\"-]{1,128}$", RegexOptions.Compiled);
        private static readonly Regex HexColorRegex = new Regex("^#(?:[0-9A-Fa-f]{3}|[0-9A-Fa-f]{6}|[0-9A-Fa-f]{8})$", RegexOptions.Compiled);
        private static readonly Regex RgbaColorRegex = new Regex("^rgba?\\(\\s*(\\d{1,3})\\s*,\\s*(\\d{1,3})\\s*,\\s*(\\d{1,3})(?:\\s*,\\s*([0-9]*\\.?[0-9]+))?\\s*\\)$", RegexOptions.Compiled | RegexOptions.IgnoreCase);
        private static readonly Regex NumberPrefixRegex = new Regex("^([0-9]+(?:\\.[0-9]+)?)", RegexOptions.Compiled);
        private static readonly Regex JsonPropStringRegex = new Regex("\"([A-Za-z0-9_\\-]+)\"\\s*:\\s*\"((?:\\\\.|[^\"\\\\])*)\"", RegexOptions.Compiled);
        private static readonly Regex JsonPropPrimRegex = new Regex("\"([A-Za-z0-9_\\-]+)\"\\s*:\\s*(true|false|-?[0-9]+(?:\\.[0-9]+)?)", RegexOptions.Compiled | RegexOptions.IgnoreCase);

        public string SchemaVersion { get; private set; } = SchemaVersionDefault;
        public string StyleId { get; private set; } = "";
        public string Version { get; private set; } = "1.0.0";
        public string Level { get; private set; } = "L1";
        public bool DarkMode { get; private set; }
        public string BgColor { get; private set; } = DefaultLightBg;
        public string TextColor { get; private set; } = DefaultLightText;
        public string MutedTextColor { get; private set; } = DefaultLightMuted;
        public string BorderColor { get; private set; } = DefaultLightBorder;
        public string CtaBgColor { get; private set; } = DefaultAccent;
        public string CtaTextColor { get; private set; } = "#FFFFFF";
        public string CtaLabel { get; private set; } = "Learn more";
        public string AccentColor { get; private set; } = DefaultAccent;
        public string BadgeBgColor { get; private set; } = DefaultBadgeBg;
        public string BadgeTextColor { get; private set; } = DefaultBadgeText;
        public float CornerRadiusPx { get; private set; } = 12f;
        public float PaddingPx { get; private set; } = 12f;
        public int CountdownSeconds { get; private set; } = 5;
        public string FontFamily { get; private set; } = "";
        public AdsosStyleLayout Layout { get; private set; } = new AdsosStyleLayout();
        public IReadOnlyDictionary<string, string> RawTokens { get; private set; } = new Dictionary<string, string>();

        public AdsosColorRgba BgRgba => ParseHexColor(BgColor, DarkMode ? new AdsosColorRgba(0.059f, 0.09f, 0.165f) : new AdsosColorRgba(1f, 1f, 1f));
        public AdsosColorRgba TextRgba => ParseHexColor(TextColor, DarkMode ? new AdsosColorRgba(0.973f, 0.98f, 0.988f) : new AdsosColorRgba(0.059f, 0.09f, 0.165f));
        public AdsosColorRgba MutedTextRgba => ParseHexColor(MutedTextColor, DarkMode ? new AdsosColorRgba(0.58f, 0.639f, 0.722f) : new AdsosColorRgba(0.278f, 0.333f, 0.412f));
        public AdsosColorRgba BorderRgba => ParseHexColor(BorderColor, DarkMode ? new AdsosColorRgba(0.2f, 0.255f, 0.333f) : new AdsosColorRgba(0.886f, 0.91f, 0.941f));
        public AdsosColorRgba CtaBgRgba => ParseHexColor(CtaBgColor, new AdsosColorRgba(0.145f, 0.388f, 0.922f));
        public AdsosColorRgba CtaTextRgba => ParseHexColor(CtaTextColor, new AdsosColorRgba(1f, 1f, 1f));
        public AdsosColorRgba AccentRgba => ParseHexColor(AccentColor, new AdsosColorRgba(0.145f, 0.388f, 0.922f));
        public AdsosColorRgba BadgeBgRgba => ParseHexColor(BadgeBgColor, new AdsosColorRgba(0.059f, 0.09f, 0.165f, 0.70f));
        public AdsosColorRgba BadgeTextRgba => ParseHexColor(BadgeTextColor, new AdsosColorRgba(0.973f, 0.98f, 0.988f));

        public static AdsosStyleTokens Defaults(bool darkMode = false)
        {
            return new AdsosStyleTokens
            {
                DarkMode = darkMode,
                BgColor = darkMode ? DefaultDarkBg : DefaultLightBg,
                TextColor = darkMode ? DefaultDarkText : DefaultLightText,
                MutedTextColor = darkMode ? DefaultDarkMuted : DefaultLightMuted,
                BorderColor = darkMode ? DefaultDarkBorder : DefaultLightBorder
            };
        }

        public static string SanitizeTokenValue(string raw)
        {
            if (string.IsNullOrWhiteSpace(raw)) return null;
            var v = raw.Trim();
            if (v.Length == 0 || v.Length > 128) return null;
            var low = v.ToLowerInvariant();
            if (low.IndexOf("url(", StringComparison.Ordinal) >= 0 ||
                low.IndexOf("javascript:", StringComparison.Ordinal) >= 0 ||
                low.IndexOf("expression(", StringComparison.Ordinal) >= 0)
            {
                return null;
            }
            if (v.IndexOfAny(new[] { ';', '{', '}', '<', '>', '\\' }) >= 0)
            {
                return null;
            }
            return SafeTokenRegex.IsMatch(v) ? v : null;
        }

        public static string NormalizeHexColor(string raw, string fallback)
        {
            var safe = SanitizeTokenValue(raw);
            if (safe == null) return fallback;
            if (HexColorRegex.IsMatch(safe))
            {
                if (safe.Length == 4)
                {
                    return ("#" + safe[1] + safe[1] + safe[2] + safe[2] + safe[3] + safe[3]).ToUpperInvariant();
                }
                return safe.ToUpperInvariant();
            }
            var m = RgbaColorRegex.Match(safe);
            if (m.Success &&
                int.TryParse(m.Groups[1].Value, NumberStyles.Integer, CultureInfo.InvariantCulture, out int r) &&
                int.TryParse(m.Groups[2].Value, NumberStyles.Integer, CultureInfo.InvariantCulture, out int g) &&
                int.TryParse(m.Groups[3].Value, NumberStyles.Integer, CultureInfo.InvariantCulture, out int b))
            {
                r = Math.Max(0, Math.Min(255, r));
                g = Math.Max(0, Math.Min(255, g));
                b = Math.Max(0, Math.Min(255, b));
                if (!m.Groups[4].Success || string.IsNullOrEmpty(m.Groups[4].Value))
                {
                    return string.Format(CultureInfo.InvariantCulture, "#{0:X2}{1:X2}{2:X2}", r, g, b);
                }
                if (float.TryParse(m.Groups[4].Value, NumberStyles.Float, CultureInfo.InvariantCulture, out float af))
                {
                    int ai = Math.Max(0, Math.Min(255, (int)Math.Round(Math.Max(0f, Math.Min(1f, af)) * 255f)));
                    return string.Format(CultureInfo.InvariantCulture, "#{0:X2}{1:X2}{2:X2}{3:X2}", ai, r, g, b);
                }
            }
            return fallback;
        }

        public static string EscapeHtml(string raw)
        {
            if (string.IsNullOrEmpty(raw)) return "";
            var sb = new StringBuilder(raw.Length + 16);
            for (int i = 0; i < raw.Length; i++)
            {
                char ch = raw[i];
                switch (ch)
                {
                    case '&': sb.Append("&amp;"); break;
                    case '<': sb.Append("&lt;"); break;
                    case '>': sb.Append("&gt;"); break;
                    case '"': sb.Append("&quot;"); break;
                    case '\'': sb.Append("&#39;"); break;
                    default: sb.Append(ch); break;
                }
            }
            return sb.ToString();
        }

        public static bool TryParseHexColor(string raw, out AdsosColorRgba color)
        {
            color = default(AdsosColorRgba);
            var norm = NormalizeHexColor(raw, "");
            if (string.IsNullOrEmpty(norm) || !norm.StartsWith("#", StringComparison.Ordinal))
            {
                return false;
            }
            var hex = norm.Substring(1);
            if (!uint.TryParse(hex, NumberStyles.HexNumber, CultureInfo.InvariantCulture, out uint val))
            {
                return false;
            }
            if (hex.Length == 6)
            {
                float r = ((val >> 16) & 0xFF) / 255f;
                float g = ((val >> 8) & 0xFF) / 255f;
                float b = (val & 0xFF) / 255f;
                color = new AdsosColorRgba(r, g, b, 1f);
                return true;
            }
            if (hex.Length == 8)
            {
                float a = ((val >> 24) & 0xFF) / 255f;
                float r = ((val >> 16) & 0xFF) / 255f;
                float g = ((val >> 8) & 0xFF) / 255f;
                float b = (val & 0xFF) / 255f;
                color = new AdsosColorRgba(r, g, b, a);
                return true;
            }
            return false;
        }

        public static AdsosColorRgba ParseHexColor(string raw, AdsosColorRgba fallback)
        {
            return TryParseHexColor(raw, out AdsosColorRgba parsed) ? parsed : fallback;
        }

        public static float ParseDimension(string raw, float fallback, float minVal = 0f, float maxVal = 48f)
        {
            var safe = SanitizeTokenValue(raw);
            if (safe == null) return fallback;
            var match = NumberPrefixRegex.Match(safe);
            if (!match.Success) return fallback;
            if (!float.TryParse(match.Groups[1].Value, NumberStyles.Float, CultureInfo.InvariantCulture, out float parsed))
            {
                return fallback;
            }
            if (parsed < minVal) return minVal;
            if (parsed > maxVal) return maxVal;
            return parsed;
        }

        public static int ParseCountdown(string raw, int fallback = 5)
        {
            return (int)ParseDimension(raw, fallback, 0f, 60f);
        }

        public static AdsosStyleTokens FromDescriptor(AdsosStyleDescriptor descriptor, bool systemDark = false)
        {
            if (descriptor == null) return Defaults(systemDark);
            var map = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            if (descriptor.token_entries != null)
            {
                for (int i = 0; i < descriptor.token_entries.Length; i++)
                {
                    var e = descriptor.token_entries[i];
                    if (e != null && !string.IsNullOrWhiteSpace(e.key))
                    {
                        map[e.key.Trim().ToLowerInvariant()] = e.value ?? "";
                    }
                }
            }
            return FromRawTokens(
                map,
                descriptor.schema_version,
                descriptor.style_id,
                descriptor.version,
                descriptor.level,
                descriptor.layout,
                systemDark);
        }

        public static AdsosStyleTokens FromRawTokens(
            IDictionary<string, string> rawTokens,
            string schemaVersion = SchemaVersionDefault,
            string styleId = "",
            string version = "1.0.0",
            string level = "L1",
            AdsosStyleLayout layout = null,
            bool systemDark = false)
        {
            var clean = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            if (rawTokens != null)
            {
                foreach (var kv in rawTokens)
                {
                    if (string.IsNullOrWhiteSpace(kv.Key)) continue;
                    var nk = kv.Key.Trim().ToLowerInvariant();
                    if (nk.Length > 48) continue;
                    var sv = SanitizeTokenValue(kv.Value);
                    if (sv != null)
                    {
                        clean[nk] = sv;
                    }
                }
            }

            string Pick(params string[] keys)
            {
                for (int i = 0; i < keys.Length; i++)
                {
                    if (clean.TryGetValue(keys[i], out string val) && !string.IsNullOrEmpty(val))
                    {
                        return val;
                    }
                }
                return null;
            }

            var darkTok = Pick("dark_mode", "theme", "color_scheme", "mode");
            bool isDark = systemDark;
            if (!string.IsNullOrEmpty(darkTok))
            {
                var dl = darkTok.ToLowerInvariant();
                if (dl == "true" || dl == "1" || dl == "dark") isDark = true;
                else if (dl == "false" || dl == "0" || dl == "light") isDark = false;
            }

            var baseTokens = Defaults(isDark);
            var accent = NormalizeHexColor(Pick("accent_color", "cta_bg", "cta_bg_color"), baseTokens.AccentColor);
            var ctaBg = NormalizeHexColor(Pick("cta_bg", "cta_bg_color", "accent_color"), accent);

            var resolvedLayout = new AdsosStyleLayout();
            if (layout != null)
            {
                var dir = (layout.direction ?? "column").Trim().ToLowerInvariant();
                resolvedLayout.direction = dir == "row" ? "row" : "column";
                var align = (layout.align ?? "stretch").Trim().ToLowerInvariant();
                resolvedLayout.align = (align == "start" || align == "center" || align == "end" || align == "stretch") ? align : "stretch";
                resolvedLayout.gap = layout.gap ?? "8px";
                resolvedLayout.gapPx = ParseDimension(layout.gap, layout.gapPx > 0f ? layout.gapPx : 8f, 0f, 32f);
                resolvedLayout.blocks = (layout.blocks != null && layout.blocks.Length > 0) ? layout.blocks : resolvedLayout.blocks;
                resolvedLayout.required_blocks = (layout.required_blocks != null && layout.required_blocks.Length > 0) ? layout.required_blocks : resolvedLayout.required_blocks;
            }

            var normLevel = (level ?? "L1").Trim().ToUpperInvariant();
            if (normLevel != "L1" && normLevel != "L2" && normLevel != "L3") normLevel = "L1";

            return new AdsosStyleTokens
            {
                SchemaVersion = string.IsNullOrWhiteSpace(schemaVersion) ? SchemaVersionDefault : schemaVersion.Trim(),
                StyleId = (styleId ?? "").Trim(),
                Version = string.IsNullOrWhiteSpace(version) ? "1.0.0" : version.Trim(),
                Level = normLevel,
                DarkMode = isDark,
                BgColor = NormalizeHexColor(Pick("bg_color", "background_color", "surface_color", "card_bg"), baseTokens.BgColor),
                TextColor = NormalizeHexColor(Pick("text_color", "foreground_color"), baseTokens.TextColor),
                MutedTextColor = NormalizeHexColor(Pick("muted_text_color", "muted_color", "secondary_text_color"), baseTokens.MutedTextColor),
                BorderColor = NormalizeHexColor(Pick("border_color"), baseTokens.BorderColor),
                CtaBgColor = ctaBg,
                CtaTextColor = NormalizeHexColor(Pick("cta_text", "cta_text_color"), baseTokens.CtaTextColor),
                CtaLabel = Pick("cta_label", "cta_text_label") ?? baseTokens.CtaLabel,
                AccentColor = accent,
                BadgeBgColor = NormalizeHexColor(Pick("badge_bg", "badge_bg_color"), baseTokens.BadgeBgColor),
                BadgeTextColor = NormalizeHexColor(Pick("badge_text", "badge_text_color"), baseTokens.BadgeTextColor),
                CornerRadiusPx = ParseDimension(Pick("border_radius", "corner_radius"), baseTokens.CornerRadiusPx, 0f, 32f),
                PaddingPx = ParseDimension(Pick("padding", "card_padding"), baseTokens.PaddingPx, 4f, 32f),
                CountdownSeconds = ParseCountdown(Pick("countdown_seconds", "countdown_sec"), baseTokens.CountdownSeconds),
                FontFamily = Pick("font_family", "font") ?? "",
                Layout = resolvedLayout,
                RawTokens = clean
            };
        }

        /// <summary>
        /// Parses an `adsos.ad-style/v1` JSON object string without external JSON libraries.
        /// </summary>
        public static AdsosStyleTokens ParseJson(string styleJson, bool systemDark = false)
        {
            if (string.IsNullOrWhiteSpace(styleJson)) return Defaults(systemDark);

            string topSchema = ExtractTopString(styleJson, "schema_version") ?? SchemaVersionDefault;
            string topStyleId = ExtractTopString(styleJson, "style_id") ?? "";
            string topVersion = ExtractTopString(styleJson, "version") ?? "1.0.0";
            string topLevel = ExtractTopString(styleJson, "level") ?? "L1";

            var rawTokens = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            var tokensBlock = ExtractNestedObject(styleJson, "tokens");
            if (!string.IsNullOrEmpty(tokensBlock))
            {
                foreach (Match m in JsonPropStringRegex.Matches(tokensBlock))
                {
                    rawTokens[m.Groups[1].Value] = UnescapeJsonString(m.Groups[2].Value);
                }
                foreach (Match m in JsonPropPrimRegex.Matches(tokensBlock))
                {
                    if (!rawTokens.ContainsKey(m.Groups[1].Value))
                    {
                        rawTokens[m.Groups[1].Value] = m.Groups[2].Value;
                    }
                }
            }

            AdsosStyleLayout layout = null;
            var layoutBlock = ExtractNestedObject(styleJson, "layout");
            if (!string.IsNullOrEmpty(layoutBlock))
            {
                layout = new AdsosStyleLayout
                {
                    direction = ExtractTopString(layoutBlock, "direction") ?? "column",
                    gap = ExtractTopString(layoutBlock, "gap") ?? "8px",
                    align = ExtractTopString(layoutBlock, "align") ?? "stretch",
                    blocks = ExtractStringArray(layoutBlock, "blocks") ?? new[] { "media", "title", "body", "cta" },
                    required_blocks = ExtractStringArray(layoutBlock, "required_blocks") ?? new[] { "title", "cta" }
                };
            }

            return FromRawTokens(rawTokens, topSchema, topStyleId, topVersion, topLevel, layout, systemDark);
        }

        /// <summary>
        /// Extracts the nested `"style":{...}` JSON object from a raw `/v1/ad/request` response payload
        /// so Unity clients can preserve dynamic `tokens` maps beyond `JsonUtility` limitations.
        /// </summary>
        public static string ExtractStyleJsonFromPayload(string responseJson)
        {
            if (string.IsNullOrWhiteSpace(responseJson)) return "";
            return ExtractNestedObject(responseJson, "style") ?? "";
        }

        public static string ExtractZoneControlsJsonFromPayload(string responseJson)
        {
            if (string.IsNullOrWhiteSpace(responseJson)) return "";
            return ExtractNestedObject(responseJson, "zoneControls")
                ?? ExtractNestedObject(responseJson, "zone_controls")
                ?? "";
        }

        public static string ExtractRewardPolicyJsonFromPayload(string responseJson)
        {
            if (string.IsNullOrWhiteSpace(responseJson)) return "";
            return ExtractNestedObject(responseJson, "rewardPolicy")
                ?? ExtractNestedObject(responseJson, "reward_policy")
                ?? "";
        }

        public AdsosStyleTokens ApplyZoneControls(AdsosZoneControls controls)
        {
            if (controls == null) return this;
            var mode = (controls.themeMode ?? "").Trim().ToLowerInvariant();
            bool nextDark = DarkMode;
            string nextBg = BgColor;
            string nextText = TextColor;
            string nextMuted = MutedTextColor;
            string nextBorder = BorderColor;

            if (mode == "dark" && !DarkMode)
            {
                nextDark = true;
                nextBg = DefaultDarkBg;
                nextText = DefaultDarkText;
                nextMuted = DefaultDarkMuted;
                nextBorder = DefaultDarkBorder;
            }
            else if (mode == "light" && DarkMode)
            {
                nextDark = false;
                nextBg = DefaultLightBg;
                nextText = DefaultLightText;
                nextMuted = DefaultLightMuted;
                nextBorder = DefaultLightBorder;
            }

            string customBg = NormalizeHexColor(controls.bgColor, "");
            string customText = NormalizeHexColor(controls.textColor, "");
            string customAccent = NormalizeHexColor(controls.accentColor, "");
            float nextRadius = controls.borderRadiusPx >= 0
                ? Math.Max(0f, Math.Min(32f, (float)controls.borderRadiusPx))
                : CornerRadiusPx;
            string nextFont = SanitizeTokenValue(controls.fontFamily) ?? FontFamily;
            int nextCountdown = controls.closeDelaySec >= 0
                ? Math.Max(0, Math.Min(5, controls.closeDelaySec))
                : CountdownSeconds;
            Func<int, double> srgbLin = ch =>
            {
                double c = ch / 255.0;
                return c <= 0.03928 ? c / 12.92 : Math.Pow((c + 0.055) / 1.055, 2.4);
            };
            Func<string, double?> relLum = hex =>
            {
                if (string.IsNullOrEmpty(hex)) return null;
                string s = hex.Trim().TrimStart('#');
                if (s.Length != 6) return null;
                if (!int.TryParse(s, NumberStyles.HexNumber, CultureInfo.InvariantCulture, out int val)) return null;
                return 0.2126 * srgbLin((val >> 16) & 0xFF) + 0.7152 * srgbLin((val >> 8) & 0xFF) + 0.0722 * srgbLin(val & 0xFF);
            };
            if (!string.IsNullOrEmpty(customBg) && mode != "light" && mode != "dark")
            {
                double? bgLum = relLum(customBg);
                if (bgLum.HasValue)
                {
                    nextDark = bgLum.Value < 0.22;
                    if (string.IsNullOrEmpty(customText)) nextText = nextDark ? DefaultDarkText : DefaultLightText;
                    nextMuted = nextDark ? DefaultDarkMuted : DefaultLightMuted;
                    nextBorder = nextDark ? DefaultDarkBorder : DefaultLightBorder;
                }
            }
            string nextCtaBg = string.IsNullOrEmpty(customAccent) ? CtaBgColor : customAccent;
            string nextCtaText = CtaTextColor;
            if (!string.IsNullOrEmpty(customAccent))
            {
                double? ctaLum = relLum(nextCtaBg);
                if (ctaLum.HasValue)
                {
                    double cWhite = 1.05 / (ctaLum.Value + 0.05);
                    double cDark = (ctaLum.Value + 0.05) / (0.00881 + 0.05);
                    nextCtaText = cDark >= cWhite ? "#0F172A" : "#FFFFFF";
                }
            }

            return new AdsosStyleTokens
            {
                SchemaVersion = SchemaVersion,
                StyleId = StyleId,
                Version = Version,
                Level = Level,
                DarkMode = nextDark,
                BgColor = string.IsNullOrEmpty(customBg) ? nextBg : customBg,
                TextColor = string.IsNullOrEmpty(customText) ? nextText : customText,
                MutedTextColor = nextMuted,
                BorderColor = nextBorder,
                CtaBgColor = nextCtaBg,
                CtaTextColor = nextCtaText,
                CtaLabel = CtaLabel,
                AccentColor = string.IsNullOrEmpty(customAccent) ? AccentColor : customAccent,
                BadgeBgColor = BadgeBgColor,
                BadgeTextColor = BadgeTextColor,
                CornerRadiusPx = nextRadius,
                PaddingPx = PaddingPx,
                CountdownSeconds = nextCountdown,
                FontFamily = nextFont ?? "",
                Layout = Layout,
                RawTokens = RawTokens
            };
        }

        public string ToCssVariables()
        {
            var sb = new StringBuilder(256);
            sb.Append("--adsos-bg:").Append(BgRgba.ToCssString()).Append(';');
            sb.Append("--adsos-text:").Append(TextRgba.ToCssString()).Append(';');
            sb.Append("--adsos-muted:").Append(MutedTextRgba.ToCssString()).Append(';');
            sb.Append("--adsos-border:").Append(BorderRgba.ToCssString()).Append(';');
            sb.Append("--adsos-cta-bg:").Append(CtaBgRgba.ToCssString()).Append(';');
            sb.Append("--adsos-cta-text:").Append(CtaTextRgba.ToCssString()).Append(';');
            sb.Append("--adsos-accent:").Append(AccentRgba.ToCssString()).Append(';');
            sb.Append("--adsos-badge-bg:").Append(BadgeBgRgba.ToCssString()).Append(';');
            sb.Append("--adsos-badge-text:").Append(BadgeTextRgba.ToCssString()).Append(';');
            sb.Append("--adsos-radius:").Append(((int)Math.Round(CornerRadiusPx)).ToString(CultureInfo.InvariantCulture)).Append("px;");
            sb.Append("--adsos-pad:").Append(((int)Math.Round(PaddingPx)).ToString(CultureInfo.InvariantCulture)).Append("px;");
            if (!string.IsNullOrEmpty(FontFamily))
            {
                sb.Append("--adsos-font:").Append(FontFamily).Append(';');
            }
            return sb.ToString();
        }

        internal static string ExtractStringField(string json, params string[] keys)
        {
            for (int i = 0; i < keys.Length; i++)
            {
                var val = ExtractTopString(json, keys[i]);
                if (val != null) return val;
            }
            return null;
        }

        internal static bool TryExtractIntField(string json, out int value, params string[] keys)
        {
            value = 0;
            for (int i = 0; i < keys.Length; i++)
            {
                var pat = "\"" + Regex.Escape(keys[i]) + "\"\\s*:\\s*(-?[0-9]+)";
                var m = Regex.Match(json, pat);
                if (m.Success && int.TryParse(m.Groups[1].Value, NumberStyles.Integer, CultureInfo.InvariantCulture, out value))
                {
                    return true;
                }
            }
            return false;
        }

        internal static bool TryExtractBoolField(string json, out bool value, params string[] keys)
        {
            value = false;
            for (int i = 0; i < keys.Length; i++)
            {
                var pat = "\"" + Regex.Escape(keys[i]) + "\"\\s*:\\s*(true|false)";
                var m = Regex.Match(json, pat, RegexOptions.IgnoreCase);
                if (m.Success)
                {
                    value = string.Equals(m.Groups[1].Value, "true", StringComparison.OrdinalIgnoreCase);
                    return true;
                }
            }
            return false;
        }

        private static string ExtractTopString(string json, string key)
        {
            var pat = "\"" + Regex.Escape(key) + "\"\\s*:\\s*\"((?:\\\\.|[^\"\\\\])*)\"";
            var m = Regex.Match(json, pat);
            return m.Success ? UnescapeJsonString(m.Groups[1].Value) : null;
        }

        private static string ExtractNestedObject(string json, string key)
        {
            var pat = "\"" + Regex.Escape(key) + "\"\\s*:\\s*\\{";
            var m = Regex.Match(json, pat);
            if (!m.Success) return null;
            int start = m.Index + m.Length - 1;
            int depth = 0;
            bool inStr = false;
            bool esc = false;
            for (int i = start; i < json.Length; i++)
            {
                char ch = json[i];
                if (inStr)
                {
                    if (esc) esc = false;
                    else if (ch == '\\') esc = true;
                    else if (ch == '"') inStr = false;
                    continue;
                }
                if (ch == '"') inStr = true;
                else if (ch == '{') depth++;
                else if (ch == '}')
                {
                    depth--;
                    if (depth == 0)
                    {
                        return json.Substring(start, i - start + 1);
                    }
                }
            }
            return null;
        }

        private static string[] ExtractStringArray(string json, string key)
        {
            var pat = "\"" + Regex.Escape(key) + "\"\\s*:\\s*\\[([^\\]]*)\\]";
            var m = Regex.Match(json, pat);
            if (!m.Success) return null;
            var items = new List<string>();
            foreach (Match sm in Regex.Matches(m.Groups[1].Value, "\"((?:\\\\.|[^\"\\\\])*)\""))
            {
                var v = UnescapeJsonString(sm.Groups[1].Value).Trim();
                if (!string.IsNullOrEmpty(v)) items.Add(v);
            }
            return items.Count > 0 ? items.ToArray() : null;
        }

        private static string UnescapeJsonString(string raw)
        {
            if (string.IsNullOrEmpty(raw) || raw.IndexOf('\\') < 0) return raw ?? "";
            var sb = new StringBuilder(raw.Length);
            for (int i = 0; i < raw.Length; i++)
            {
                if (raw[i] == '\\' && i + 1 < raw.Length)
                {
                    char n = raw[++i];
                    switch (n)
                    {
                        case '"': sb.Append('"'); break;
                        case '\\': sb.Append('\\'); break;
                        case '/': sb.Append('/'); break;
                        case 'n': sb.Append('\n'); break;
                        case 'r': sb.Append('\r'); break;
                        case 't': sb.Append('\t'); break;
                        default: sb.Append(n); break;
                    }
                }
                else
                {
                    sb.Append(raw[i]);
                }
            }
            return sb.ToString();
        }
    }

    /// <summary>
    /// Pure C# countdown lock state machine for full-screen interstitial presentations.
    /// </summary>
    public sealed class AdsosCountdownState
    {
        public int TotalSeconds { get; private set; }
        public int RemainingSeconds { get; private set; }
        public bool IsCloseUnlocked => RemainingSeconds <= 0;

        public AdsosCountdownState(int countdownSeconds)
        {
            TotalSeconds = countdownSeconds < 0 ? 0 : countdownSeconds;
            RemainingSeconds = TotalSeconds;
        }

        public bool TickSecond()
        {
            if (RemainingSeconds > 0)
            {
                RemainingSeconds -= 1;
            }
            return IsCloseUnlocked;
        }

        public string CloseButtonText => IsCloseUnlocked ? "×" : (RemainingSeconds.ToString(CultureInfo.InvariantCulture) + "s");
    }

    /// <summary>
    /// Reward payload granted strictly once upon rewarded ad completion.
    /// </summary>
    [Serializable]
    public sealed class AdsosRewardItem
    {
        public string type = "coins";
        public int amount = 1;

        public AdsosRewardItem() { }

        public AdsosRewardItem(string type, int amount)
        {
            this.type = string.IsNullOrWhiteSpace(type) ? "coins" : type.Trim();
            this.amount = amount > 0 ? amount : 1;
        }
    }

    /// <summary>
    /// Explicit rewarded lifecycle phase (`Watching -> Verifying -> Granted | Rejected`).
    /// </summary>
    public enum AdsosRewardLifecycleState
    {
        Watching,
        Verifying,
        Granted,
        Rejected
    }

    /// <summary>
    /// Pure C# rewarded playback &amp; single-fire reward state machine shared by Unity UGUI and CoreTests.
    /// Supports foreground pause, real media-readiness/error gating, and server verification transitions.
    /// </summary>
    public sealed class AdsosRewardState
    {
        public int TotalSeconds { get; private set; }
        public int RemainingSeconds { get; private set; }
        public bool IsMuted { get; private set; }
        public bool IsForeground { get; private set; } = true;
        public bool MediaFailed { get; private set; }
        public AdsosRewardLifecycleState Phase { get; private set; } = AdsosRewardLifecycleState.Watching;
        public bool HasEarnedReward { get; private set; }
        public bool IsUnlocked => HasEarnedReward || Phase == AdsosRewardLifecycleState.Granted;
        public AdsosRewardItem RewardItem { get; private set; }
        public bool UseExactRewardLabel { get; private set; }

        public AdsosRewardState(int durationSeconds, AdsosRewardItem rewardItem = null, bool initiallyMuted = false, bool useExactRewardLabel = false)
        {
            TotalSeconds = durationSeconds < 1 ? 1 : durationSeconds;
            RemainingSeconds = TotalSeconds;
            RewardItem = rewardItem ?? new AdsosRewardItem();
            IsMuted = initiallyMuted;
            UseExactRewardLabel = useExactRewardLabel;
        }

        public static AdsosRewardState FromPolicy(int durationSeconds, AdsosRewardPolicy policy, bool initiallyMuted = false)
        {
            if (policy != null)
            {
                return new AdsosRewardState(
                    durationSeconds,
                    new AdsosRewardItem(policy.rewardItem, policy.rewardAmount),
                    initiallyMuted,
                    useExactRewardLabel: true);
            }
            return new AdsosRewardState(durationSeconds, new AdsosRewardItem(), initiallyMuted, useExactRewardLabel: false);
        }

        public void ToggleMute()
        {
            IsMuted = !IsMuted;
        }

        public void SetForeground(bool active)
        {
            IsForeground = active;
        }

        public void MarkMediaError(bool posterOnly = false)
        {
            if (HasEarnedReward) return;
            MediaFailed = true;
            Phase = AdsosRewardLifecycleState.Rejected;
        }

        public bool BeginVerification()
        {
            if (MediaFailed || HasEarnedReward || Phase == AdsosRewardLifecycleState.Verifying || Phase == AdsosRewardLifecycleState.Rejected) return false;
            Phase = AdsosRewardLifecycleState.Verifying;
            return true;
        }

        public bool CompleteVerification(bool serverClaimed)
        {
            if (MediaFailed || HasEarnedReward) return false;
            if (!serverClaimed)
            {
                Phase = AdsosRewardLifecycleState.Rejected;
                return false;
            }
            HasEarnedReward = true;
            Phase = AdsosRewardLifecycleState.Granted;
            return true;
        }

        /// <summary>
        /// Advances 1 second when foregrounded and media is healthy. Returns true strictly ONCE on the transition that unlocks the reward.
        /// </summary>
        public bool TickSecond()
        {
            if (!IsForeground || MediaFailed || Phase != AdsosRewardLifecycleState.Watching) return false;
            if (RemainingSeconds > 0)
            {
                RemainingSeconds -= 1;
            }
            if (RemainingSeconds <= 0 && !HasEarnedReward)
            {
                HasEarnedReward = true;
                Phase = AdsosRewardLifecycleState.Granted;
                return true;
            }
            return false;
        }

        public float ProgressFraction
        {
            get
            {
                float frac = (float)(TotalSeconds - RemainingSeconds) / (float)Math.Max(1, TotalSeconds);
                if (frac < 0f) return 0f;
                if (frac > 1f) return 1f;
                return frac;
            }
        }

        private string RewardTargetLabel => UseExactRewardLabel
            ? ("+" + RewardItem.amount.ToString(CultureInfo.InvariantCulture) + " " + RewardItem.type)
            : "Reward";

        public string CapsuleText => Phase == AdsosRewardLifecycleState.Verifying
            ? ("Verifying " + RewardTargetLabel + "…")
            : (Phase == AdsosRewardLifecycleState.Rejected
                ? (RewardTargetLabel + " Unavailable")
                : (IsUnlocked
                    ? (RewardTargetLabel + " Unlocked ✓")
                    : ("Watch " + RemainingSeconds.ToString(CultureInfo.InvariantCulture) + "s for " + RewardTargetLabel)));
    }
}
