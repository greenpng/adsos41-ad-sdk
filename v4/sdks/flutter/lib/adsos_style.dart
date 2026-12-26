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
    if (safe == null || !_hexColorRe.hasMatch(safe)) return fallback;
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

    final darkChoice = pick(const <String>['dark_mode', 'theme', 'color_scheme'])?.toLowerCase();
    final isDark = darkChoice == 'true' || darkChoice == '1' || darkChoice == 'dark'
        ? true
        : (darkChoice == 'false' || darkChoice == '0' || darkChoice == 'light' ? false : systemDark);

    final base = defaults(darkMode: isDark);
    final accent = normalizeHexColor(
      pick(const <String>['accent_color', 'cta_bg', 'cta_bg_color']),
      base.accentColor,
    );
    final ctaBg = normalizeHexColor(
      pick(const <String>['cta_bg', 'cta_bg_color', 'accent_color']),
      accent,
    );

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
        pick(const <String>['bg_color', 'background_color', 'surface_color']),
        base.bgColor,
      ),
      textColor: normalizeHexColor(
        pick(const <String>['text_color', 'foreground_color']),
        base.textColor,
      ),
      mutedTextColor: normalizeHexColor(
        pick(const <String>['muted_text_color', 'secondary_text_color']),
        base.mutedTextColor,
      ),
      borderColor: normalizeHexColor(pick(const <String>['border_color']), base.borderColor),
      ctaBgColor: ctaBg,
      ctaTextColor: normalizeHexColor(pick(const <String>['cta_text', 'cta_text_color']), base.ctaTextColor),
      ctaLabel: pick(const <String>['cta_label', 'cta_text_label']) ?? base.ctaLabel,
      accentColor: accent,
      badgeBgColor: normalizeHexColor(pick(const <String>['badge_bg', 'badge_bg_color']), base.badgeBgColor),
      badgeTextColor: normalizeHexColor(pick(const <String>['badge_text', 'badge_text_color']), base.badgeTextColor),
      cornerRadius: parseDimension(pick(const <String>['border_radius', 'corner_radius']), base.cornerRadius, minVal: 0.0, maxVal: 32.0),
      padding: parseDimension(pick(const <String>['padding', 'card_padding']), base.padding, minVal: 4.0, maxVal: 32.0),
      countdownSeconds: parseCountdown(pick(const <String>['countdown_seconds', 'countdown_sec']), fallback: base.countdownSeconds),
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

  String toCssVariables() {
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
        '--adsos-pad:${padding.round()}px;';
  }
}
