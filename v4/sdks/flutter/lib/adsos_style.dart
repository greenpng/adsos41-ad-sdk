import 'dart:math' as math;

/// L2 declarative layout configuration conforming to `adsos.ad-style/v1`.
/// Pure Dart (zero Flutter imports) so `dart run` and Flutter widgets share identical token parsing.
class AdsosStyleLayout {
  final String direction;
  final double gap;
  final String align;
  final List<String> blocks;
  final List<String> requiredBlocks;

  const AdsosStyleLayout({
    this.direction = 'column',
    this.gap = 8.0,
    this.align = 'stretch',
    this.blocks = const <String>['media', 'title', 'body', 'cta'],
    this.requiredBlocks = const <String>['title', 'cta'],
  });

  List<String> sanitizedBlockOrder() {
    const allowed = <String>{
      'media',
      'image',
      'video',
      'title',
      'body',
      'cta',
      'sponsor',
      'badge',
      'text',
    };
    final out = <String>[];
    for (final raw in blocks) {
      final norm = raw.trim().toLowerCase();
      if (allowed.contains(norm) && !out.contains(norm)) {
        out.add(norm);
      }
    }
    return out.isEmpty ? const <String>['media', 'title', 'body', 'cta'] : out;
  }
}

/// Publisher-configured zone UI harmony & runtime controls synced from Publisher Console.
class AdsosZoneControls {
  final String themeMode;
  final String? bgColor;
  final String? textColor;
  final String? accentColor;
  final int? borderRadiusPx;
  final String? fontFamily;
  final int? autoRefreshSec;
  final int? lazyLoadMarginPx;
  final int? maxAdsPerPage;
  final bool? closeable;
  final int? closeDelaySec;
  final bool? videoStartMuted;
  final bool? responsiveScale;
  final bool? appNativeRequireViewport1px;
  final String? vastExternalCpmTrigger;
  final String? gamAdUnit;

  const AdsosZoneControls({
    this.themeMode = '',
    this.bgColor,
    this.textColor,
    this.accentColor,
    this.borderRadiusPx,
    this.fontFamily,
    this.autoRefreshSec,
    this.lazyLoadMarginPx,
    this.maxAdsPerPage,
    this.closeable,
    this.closeDelaySec,
    this.videoStartMuted,
    this.responsiveScale,
    this.appNativeRequireViewport1px,
    this.vastExternalCpmTrigger,
    this.gamAdUnit,
  });

  static AdsosZoneControls? parse(Object? raw) {
    if (raw is! Map) return null;
    String? pickStr(List<String> keys) {
      for (final k in keys) {
        final v = raw[k];
        if (v != null) {
          final s = v.toString().trim();
          if (s.isNotEmpty) return s;
        }
      }
      return null;
    }

    int? pickInt(List<String> keys) {
      for (final k in keys) {
        final v = raw[k];
        if (v is int) return v;
        if (v is num) return v.toInt();
        if (v is String) {
          final parsed = int.tryParse(v.trim());
          if (parsed != null) return parsed;
        }
      }
      return null;
    }

    bool? pickBool(List<String> keys) {
      for (final k in keys) {
        final v = raw[k];
        if (v is bool) return v;
        if (v is String) {
          final low = v.trim().toLowerCase();
          if (low == 'true' || low == '1') return true;
          if (low == 'false' || low == '0') return false;
        }
      }
      return null;
    }

    final delay = pickInt(const <String>['closeDelaySec', 'close_delay_sec']);
    return AdsosZoneControls(
      themeMode: pickStr(const <String>['themeMode', 'theme_mode']) ?? '',
      bgColor: pickStr(const <String>['bgColor', 'bg_color']),
      textColor: pickStr(const <String>['textColor', 'text_color']),
      accentColor: pickStr(const <String>['accentColor', 'accent_color']),
      borderRadiusPx: pickInt(const <String>['borderRadiusPx', 'border_radius_px']),
      fontFamily: pickStr(const <String>['fontFamily', 'font_family']),
      autoRefreshSec: pickInt(const <String>['autoRefreshSec', 'auto_refresh_sec']),
      lazyLoadMarginPx: pickInt(const <String>['lazyLoadMarginPx', 'lazy_load_margin_px']),
      maxAdsPerPage: pickInt(const <String>['maxAdsPerPage', 'max_ads_per_page']),
      closeable: pickBool(const <String>['closeable']),
      closeDelaySec: delay?.clamp(0, 5).toInt(),
      videoStartMuted: pickBool(const <String>['videoStartMuted', 'video_start_muted']),
      responsiveScale: pickBool(const <String>['responsiveScale', 'responsive_scale']),
      appNativeRequireViewport1px: pickBool(const <String>[
        'appNativeRequireViewport1px',
        'app_native_require_viewport_1px_before_imp',
        'app_native_require_viewport_1px',
      ]),
      vastExternalCpmTrigger: pickStr(const <String>['vastExternalCpmTrigger', 'vast_external_cpm_trigger']),
      gamAdUnit: pickStr(const <String>['gamAdUnit', 'gam_ad_unit']),
    );
  }
}

/// Advertiser rewarded policy metadata emitted on rewarded decisions.
class AdsosRewardPolicy {
  final String rewardItem;
  final int rewardAmount;
  final String? verifyMode;

  const AdsosRewardPolicy({
    this.rewardItem = 'Reward',
    this.rewardAmount = 1,
    this.verifyMode,
  });

  static AdsosRewardPolicy? parse(Object? raw) {
    if (raw is! Map) return null;
    final item = ((raw['rewardItem'] ?? raw['reward_item']) ?? '').toString().trim();
    final amtRaw = raw['rewardAmount'] ?? raw['reward_amount'];
    final amt = amtRaw is num ? amtRaw.toInt() : int.tryParse((amtRaw ?? '').toString().trim()) ?? 0;
    if (item.isEmpty && amt <= 0) return null;
    final vm = ((raw['verifyMode'] ?? raw['verify_mode']) ?? '').toString().trim();
    return AdsosRewardPolicy(
      rewardItem: item.isEmpty ? 'Reward' : item,
      rewardAmount: amt > 0 ? amt : 1,
      verifyMode: vm.isEmpty ? null : vm,
    );
  }
}

/// Advertiser DPA SKU product item.
class AdsosProductItem {
  final String skuId;
  final String title;
  final String? imageUrl;
  final String? price;
  final String? originalPrice;
  final String? discountText;
  final String? landingUrl;

  const AdsosProductItem({
    this.skuId = '',
    this.title = '',
    this.imageUrl,
    this.price,
    this.originalPrice,
    this.discountText,
    this.landingUrl,
  });

  static List<AdsosProductItem> parseList(Object? raw) {
    if (raw is! List) return const <AdsosProductItem>[];
    final out = <AdsosProductItem>[];
    for (final entry in raw) {
      if (entry is! Map) continue;
      final sku = ((entry['skuId'] ?? entry['sku_id']) ?? '').toString().trim();
      final title = (entry['title'] ?? '').toString().trim();
      if (sku.isEmpty && title.isEmpty) continue;
      String? optStr(String a, [String? b]) {
        final v = entry[a] ?? (b != null ? entry[b] : null);
        if (v == null) return null;
        final s = v.toString().trim();
        return s.isEmpty ? null : s;
      }

      out.add(AdsosProductItem(
        skuId: sku,
        title: title,
        imageUrl: optStr('imageUrl', 'image_url'),
        price: optStr('price'),
        originalPrice: optStr('originalPrice', 'original_price'),
        discountText: optStr('discountText', 'discount_text'),
        landingUrl: optStr('landingUrl', 'landing_url'),
      ));
    }
    return out;
  }
}

/// L1/L2 commercial style token parser conforming to `adsos.ad-style/v1`.
/// Rejects CSS/script injection tokens and falls back cleanly to crisp light/dark palettes.
class AdsosStyleTokens {
  static const String schemaVersionDefault = 'adsos.ad-style/v1';
  static const String defaultLightBg = '#FFFFFF';
  static const String defaultLightText = '#0F172A';
  static const String defaultLightMuted = '#475569';
  static const String defaultLightBorder = '#E2E8F0';
  static const String defaultDarkBg = '#0F172A';
  static const String defaultDarkText = '#F8FAFC';
  static const String defaultDarkMuted = '#94A3B8';
  static const String defaultDarkBorder = '#334155';
  static const String defaultAccent = '#2563EB';
  static const String defaultBadgeBg = '#B30F172A';
  static const String defaultBadgeText = '#F8FAFC';

  static final RegExp _safeTokenRe = RegExp(r'''^[A-Za-z0-9#(),.% _:/'"-]{1,128}$''');
  static final RegExp _hexColorRe = RegExp(r'^#(?:[0-9A-Fa-f]{3}|[0-9A-Fa-f]{6}|[0-9A-Fa-f]{8})$');
  static final RegExp _rgbaColorRe = RegExp(r'^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})(?:\s*,\s*([0-9]*\.?[0-9]+))?\s*\)$', caseSensitive: false);
  static final RegExp _numPrefixRe = RegExp(r'^([0-9]+(?:\.[0-9]+)?)');

  final String schemaVersion;
  final String styleId;
  final String version;
  final String level;
  final bool darkMode;
  final String bgColor;
  final String textColor;
  final String mutedTextColor;
  final String borderColor;
  final String ctaBgColor;
  final String ctaTextColor;
  final String ctaLabel;
  final String accentColor;
  final String badgeBgColor;
  final String badgeTextColor;
  final double cornerRadius;
  final double padding;
  final int countdownSeconds;
  final String fontFamily;
  final AdsosStyleLayout layout;
  final Map<String, String> rawTokens;

  const AdsosStyleTokens({
    this.schemaVersion = schemaVersionDefault,
    this.styleId = '',
    this.version = '1.0.0',
    this.level = 'L1',
    this.darkMode = false,
    this.bgColor = defaultLightBg,
    this.textColor = defaultLightText,
    this.mutedTextColor = defaultLightMuted,
    this.borderColor = defaultLightBorder,
    this.ctaBgColor = defaultAccent,
    this.ctaTextColor = '#FFFFFF',
    this.ctaLabel = 'Learn more',
    this.accentColor = defaultAccent,
    this.badgeBgColor = defaultBadgeBg,
    this.badgeTextColor = defaultBadgeText,
    this.cornerRadius = 12.0,
    this.padding = 12.0,
    this.countdownSeconds = 5,
    this.fontFamily = '',
    this.layout = const AdsosStyleLayout(),
    this.rawTokens = const <String, String>{},
  });

  int get bgColorArgb => parseHexArgb(bgColor, darkMode ? 0xFF0F172A : 0xFFFFFFFF);
  int get textColorArgb => parseHexArgb(textColor, darkMode ? 0xFFF8FAFC : 0xFF0F172A);
  int get mutedTextColorArgb => parseHexArgb(mutedTextColor, darkMode ? 0xFF94A3B8 : 0xFF475569);
  int get borderColorArgb => parseHexArgb(borderColor, darkMode ? 0xFF334155 : 0xFFE2E8F0);
  int get ctaBgColorArgb => parseHexArgb(ctaBgColor, 0xFF2563EB);
  int get ctaTextColorArgb => parseHexArgb(ctaTextColor, 0xFFFFFFFF);
  int get accentColorArgb => parseHexArgb(accentColor, 0xFF2563EB);
  int get badgeBgColorArgb => parseHexArgb(badgeBgColor, 0xB30F172A);
  int get badgeTextColorArgb => parseHexArgb(badgeTextColor, 0xFFF8FAFC);

  static AdsosStyleTokens defaults({bool darkMode = false}) {
    return AdsosStyleTokens(
      darkMode: darkMode,
      bgColor: darkMode ? defaultDarkBg : defaultLightBg,
      textColor: darkMode ? defaultDarkText : defaultLightText,
      mutedTextColor: darkMode ? defaultDarkMuted : defaultLightMuted,
      borderColor: darkMode ? defaultDarkBorder : defaultLightBorder,
    );
  }

  static String? sanitizeTokenValue(Object? raw) {
    if (raw == null) return null;
    final v = raw.toString().trim();
    if (v.isEmpty || v.length > 128) return null;
    final low = v.toLowerCase();
    if (low.contains('url(') || low.contains('javascript:') || low.contains('expression(')) {
      return null;
    }
    if (v.contains(';') ||
        v.contains('{') ||
        v.contains('}') ||
        v.contains('<') ||
        v.contains('>') ||
        v.contains(r'\')) {
      return null;
    }
    return _safeTokenRe.hasMatch(v) ? v : null;
  }

  static String normalizeHexColor(Object? raw, String fallback) {
    final safe = sanitizeTokenValue(raw);
    if (safe == null) return fallback;
    final rgba = _rgbaColorRe.firstMatch(safe);
    if (rgba != null) {
      final r = (int.tryParse(rgba.group(1) ?? '0') ?? 0).clamp(0, 255);
      final g = (int.tryParse(rgba.group(2) ?? '0') ?? 0).clamp(0, 255);
      final b = (int.tryParse(rgba.group(3) ?? '0') ?? 0).clamp(0, 255);
      final aFloat = rgba.group(4) != null ? (double.tryParse(rgba.group(4)!) ?? 1.0).clamp(0.0, 1.0) : 1.0;
      final a = (aFloat * 255).round().clamp(0, 255);
      String h2(int n) => n.toRadixString(16).padLeft(2, '0').toUpperCase();
      return '#${h2(a)}${h2(r)}${h2(g)}${h2(b)}';
    }
    if (!_hexColorRe.hasMatch(safe)) return fallback;
    if (safe.length == 4) {
      final r = safe[1];
      final g = safe[2];
      final b = safe[3];
      return '#$r$r$g$g$b$b'.toUpperCase();
    }
    return safe.toUpperCase();
  }

  static int parseHexArgb(String? raw, int fallback) {
    final norm = normalizeHexColor(raw, '');
    if (norm.isEmpty) return fallback;
    final hex = norm.substring(1);
    final parsed = int.tryParse(hex, radix: 16);
    if (parsed == null) return fallback;
    if (hex.length == 6) {
      return 0xFF000000 | parsed;
    }
    if (hex.length == 8) {
      return parsed;
    }
    return fallback;
  }

  static double parseDimension(Object? raw, double fallback, {double minVal = 0.0, double maxVal = 48.0}) {
    final safe = sanitizeTokenValue(raw);
    if (safe == null) return fallback;
    final match = _numPrefixRe.firstMatch(safe);
    if (match == null) return fallback;
    final parsed = double.tryParse(match.group(1) ?? '');
    if (parsed == null) return fallback;
    return parsed.clamp(minVal, maxVal).toDouble();
  }

  static int parseCountdown(Object? raw, {int fallback = 5}) {
    final d = parseDimension(raw, fallback.toDouble(), minVal: 0.0, maxVal: 60.0);
    return d.floor();
  }

  static AdsosStyleTokens parse(Map<String, dynamic>? rawStyle, {bool systemDark = false}) {
    if (rawStyle == null) return defaults(darkMode: systemDark);
    final cleanTokens = <String, String>{};
    final tokRaw = rawStyle['tokens'];
    if (tokRaw is Map) {
      tokRaw.forEach((dynamic k, dynamic v) {
        final nk = k.toString().trim().toLowerCase();
        if (nk.isEmpty || nk.length > 48) return;
        final clean = sanitizeTokenValue(v);
        if (clean != null) {
          cleanTokens[nk] = clean;
        }
      });
    }

    String? pick(List<String> keys) {
      for (final k in keys) {
        final v = cleanTokens[k];
        if (v != null && v.isNotEmpty) return v;
      }
      return null;
    }

    final darkChoice = pick(const <String>['dark_mode', 'theme', 'mode', 'color_scheme'])?.toLowerCase();
    final isDark = darkChoice == 'true' || darkChoice == '1' || darkChoice == 'dark'
        ? true
    final rawBgCandidate = pick(const <String>['bg_color', 'background_color', 'surface_color', 'card_bg']);
    final parsedBgArgb = rawBgCandidate != null ? parseHexToArgb(normalizeHexColor(rawBgCandidate, ''), 0) : 0;
    double _srgbLin(int ch) {
      final c = ch / 255.0;
      return c <= 0.03928 ? c / 12.92 : math.pow((c + 0.055) / 1.055, 2.4).toDouble();
    }
    double _relLum(int argb) {
      return 0.2126 * _srgbLin((argb >> 16) & 0xFF) +
          0.7152 * _srgbLin((argb >> 8) & 0xFF) +
          0.0722 * _srgbLin(argb & 0xFF);
    }
    String _contrastText(String hexBg, String fallback) {
      final argb = parseHexToArgb(hexBg, 0);
      if (argb == 0) return fallback;
      final lum = _relLum(argb);
      final cWhite = 1.05 / (lum + 0.05);
      final cDark = (lum + 0.05) / (0.00881 + 0.05);
      return cDark >= cWhite ? '#0F172A' : '#FFFFFF';
    }
    final isDark = darkChoice == 'true' || darkChoice == '1' || darkChoice == 'dark'
        ? true
        : (darkChoice == 'false' || darkChoice == '0' || darkChoice == 'light'
            ? false
            : (parsedBgArgb != 0 ? _relLum(parsedBgArgb) < 0.22 : systemDark));

    final base = defaults(darkMode: isDark);
    final accent = normalizeHexColor(
      pick(const <String>['accent_color', 'cta_bg', 'cta_bg_color']),
      base.accentColor,
    );
    final ctaBg = normalizeHexColor(
      pick(const <String>['cta_bg', 'cta_bg_color', 'accent_color']),
      accent,
    );
    final autoCtaText = _contrastText(ctaBg, base.ctaTextColor);

    AdsosStyleLayout layout = const AdsosStyleLayout();
    final rawLayout = rawStyle['layout'];
    if (rawLayout is Map) {
      final dir = (rawLayout['direction'] ?? 'column').toString().trim().toLowerCase();
      final safeDir = dir == 'row' ? 'row' : 'column';
      final align = (rawLayout['align'] ?? 'stretch').toString().trim().toLowerCase();
      final safeAlign = const <String>{'start', 'center', 'end', 'stretch'}.contains(align) ? align : 'stretch';
      final blocks = _readStringList(rawLayout['blocks'], const <String>['media', 'title', 'body', 'cta']);
      final reqBlocks = _readStringList(rawLayout['required_blocks'], const <String>['title', 'cta']);
      layout = AdsosStyleLayout(
        direction: safeDir,
        gap: parseDimension(rawLayout['gap'], 8.0, minVal: 0.0, maxVal: 32.0),
        align: safeAlign,
        blocks: blocks,
        requiredBlocks: reqBlocks,
      );
    }

    final rawLevel = (rawStyle['level'] ?? 'L1').toString().trim().toUpperCase();
    final safeLevel = const <String>{'L1', 'L2', 'L3'}.contains(rawLevel) ? rawLevel : 'L1';
    final rawSchema = (rawStyle['schema_version'] ?? schemaVersionDefault).toString().trim();
    final rawVer = (rawStyle['version'] ?? '1.0.0').toString().trim();

    return AdsosStyleTokens(
      schemaVersion: rawSchema.isEmpty ? schemaVersionDefault : rawSchema,
      styleId: (rawStyle['style_id'] ?? '').toString().trim(),
      version: rawVer.isEmpty ? '1.0.0' : rawVer,
      level: safeLevel,
      darkMode: isDark,
      bgColor: normalizeHexColor(
        pick(const <String>['bg_color', 'background_color', 'surface_color', 'card_bg']),
        base.bgColor,
      ),
      textColor: normalizeHexColor(
        pick(const <String>['text_color', 'foreground_color']),
        base.textColor,
      ),
      mutedTextColor: normalizeHexColor(
        pick(const <String>['muted_color', 'muted_text_color', 'secondary_text_color']),
        base.mutedTextColor,
      ),
      borderColor: normalizeHexColor(pick(const <String>['border_color']), base.borderColor),
      ctaBgColor: ctaBg,
      ctaTextColor: normalizeHexColor(pick(const <String>['cta_text', 'cta_text_color']), autoCtaText),
      ctaLabel: pick(const <String>['cta_label', 'cta_text_label']) ?? base.ctaLabel,
      accentColor: accent,
      badgeBgColor: normalizeHexColor(pick(const <String>['badge_bg', 'badge_bg_color']), base.badgeBgColor),
      badgeTextColor: normalizeHexColor(pick(const <String>['badge_text', 'badge_text_color']), base.badgeTextColor),
      cornerRadius: parseDimension(pick(const <String>['border_radius', 'corner_radius']), base.cornerRadius, minVal: 0.0, maxVal: 32.0),
      padding: parseDimension(pick(const <String>['padding', 'card_padding']), base.padding, minVal: 4.0, maxVal: 32.0),
      countdownSeconds: parseCountdown(pick(const <String>['countdown_seconds', 'countdown_sec']), fallback: base.countdownSeconds),
      fontFamily: pick(const <String>['font_family']) ?? '',
      layout: layout,
      rawTokens: Map<String, String>.unmodifiable(cleanTokens),
    );
  }

  static List<String> _readStringList(Object? raw, List<String> fallback) {
    if (raw is! List || raw.isEmpty) return fallback;
    final out = <String>[];
    for (final item in raw) {
      final norm = item.toString().trim().toLowerCase();
      if (norm.isNotEmpty) out.add(norm);
    }
    return out.isEmpty ? fallback : out;
  }

  static String toCssColor(String raw, String fallback) {
    final norm = normalizeHexColor(raw, fallback);
    if (norm.length == 9 && norm.startsWith('#')) {
      final a = int.tryParse(norm.substring(1, 3), radix: 16) ?? 255;
      final r = int.tryParse(norm.substring(3, 5), radix: 16) ?? 15;
      final g = int.tryParse(norm.substring(5, 7), radix: 16) ?? 23;
      final b = int.tryParse(norm.substring(7, 9), radix: 16) ?? 42;
      return 'rgba($r,$g,$b,${(a / 255.0).toStringAsFixed(2)})';
    }
    return norm;
  }

  AdsosStyleTokens applyZoneControls(AdsosZoneControls? controls) {
    if (controls == null) return this;
    final mode = controls.themeMode.trim().toLowerCase();
    var nextDark = darkMode;
    var nextBg = bgColor;
    var nextText = textColor;
    var nextMuted = mutedTextColor;
    var nextBorder = borderColor;
    if (mode == 'dark' && !darkMode) {
      nextDark = true;
      nextBg = defaultDarkBg;
      nextText = defaultDarkText;
      nextMuted = defaultDarkMuted;
      nextBorder = defaultDarkBorder;
    } else if (mode == 'light' && darkMode) {
      nextDark = false;
      nextBg = defaultLightBg;
      nextText = defaultLightText;
      nextMuted = defaultLightMuted;
      nextBorder = defaultLightBorder;
    }

    final customBg = normalizeHexColor(controls.bgColor, '');
    final customText = normalizeHexColor(controls.textColor, '');
    final customAccent = normalizeHexColor(controls.accentColor, '');
    final nextRadius = controls.borderRadiusPx != null
        ? controls.borderRadiusPx!.clamp(0, 32).toDouble()
        : cornerRadius;
    final nextFont = sanitizeTokenValue(controls.fontFamily) ?? fontFamily;
    final nextCountdown = controls.closeDelaySec != null
        ? controls.closeDelaySec!.clamp(0, 5).toInt()
        : countdownSeconds;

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
      ctaBgColor: customAccent.isEmpty ? ctaBgColor : customAccent,
      ctaTextColor: ctaTextColor,
      ctaLabel: ctaLabel,
      accentColor: customAccent.isEmpty ? accentColor : customAccent,
      badgeBgColor: badgeBgColor,
      badgeTextColor: badgeTextColor,
      cornerRadius: nextRadius,
      padding: padding,
      countdownSeconds: nextCountdown,
      fontFamily: nextFont,
      layout: layout,
      rawTokens: rawTokens,
    );
  }

  static AdsosStyleTokens resolveForDecision(Map<String, dynamic>? decision, {bool systemDark = false}) {
    final rawStyle = decision?['style'];
    final base = parse(rawStyle is Map<String, dynamic> ? rawStyle : null, systemDark: systemDark);
    final zc = AdsosZoneControls.parse(decision?['zoneControls'] ?? decision?['zone_controls']);
    return base.applyZoneControls(zc);
  }

  static String extractPromoCode(Map<String, dynamic>? decision) {
    if (decision == null) return '';
    return ((decision['promoCode'] ?? decision['promo_code']) ?? '').toString().trim();
  }

  static int extractHideAfterClickSec(Map<String, dynamic>? decision) {
    if (decision == null) return 0;
    final raw = decision['hideAfterClickSec'] ?? decision['hide_after_click_sec'];
    final secs = raw is num ? raw.toInt() : int.tryParse((raw ?? '').toString().trim()) ?? 0;
    return secs > 0 ? secs : 0;
  }

  String toCssVariables() {
    final fontPart = fontFamily.isNotEmpty ? '--adsos-font:$fontFamily;' : '';
    return '--adsos-bg:${toCssColor(bgColor, darkMode ? defaultDarkBg : defaultLightBg)};'
        '--adsos-text:${toCssColor(textColor, darkMode ? defaultDarkText : defaultLightText)};'
        '--adsos-muted:${toCssColor(mutedTextColor, darkMode ? defaultDarkMuted : defaultLightMuted)};'
        '--adsos-border:${toCssColor(borderColor, darkMode ? defaultDarkBorder : defaultLightBorder)};'
        '--adsos-cta-bg:${toCssColor(ctaBgColor, defaultAccent)};'
        '--adsos-cta-text:${toCssColor(ctaTextColor, '#FFFFFF')};'
        '--adsos-accent:${toCssColor(accentColor, defaultAccent)};'
        '--adsos-badge-bg:${toCssColor(badgeBgColor, defaultBadgeBg)};'
        '--adsos-badge-text:${toCssColor(badgeTextColor, defaultBadgeText)};'
        '--adsos-radius:${cornerRadius.round()}px;'
        '--adsos-pad:${padding.round()}px;$fontPart';
  }
}
