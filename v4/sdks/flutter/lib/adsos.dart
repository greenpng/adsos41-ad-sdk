import 'dart:convert';
import 'dart:io';
import 'dart:math';

import 'adsos_security_bridge.dart';

export 'adsos_security_bridge.dart';
export 'adsos_style.dart';

/// AdsOS 4.0 Flutter host SDK client.
/// Targets 4.0 endpoints: /v1/ad/request, /v1/events/batch, /v1/vast, /v1/vast/event,
/// /v1/reservations/release, /v1/public/ad-feedback, /v1/public/cmp/receipt with
/// server-signed tracker proofs (rid, exp, sig), strict consent propagation,
/// passback rendering, lifecycle hooks, and guarded landing fallback.
class AdsosClient {
  final Uri endpoint;
  final String requestIdPrefix;
  final String brandId;
  final String appId;
  final String sdkVersion;
  final String pinnedManifestRootPubB64u;
  final AdsosSecurityBridge? securityBridge;
  final int Function() nowMsProvider;
  bool _foreground = true;
  final Set<String> _claimedRewardRequests = <String>{};
  AdsosAppCryptoConfig? _appCryptoConfig;
  int _clockOffsetMs = 0;

  AdsosClient({
    required this.endpoint,
    this.requestIdPrefix = 'flt',
    this.brandId = '',
    this.appId = '',
    this.sdkVersion = 'flutter/4.2.0',
    this.pinnedManifestRootPubB64u = '',
    this.securityBridge,
    int Function()? nowMsProvider,
  }) : nowMsProvider = nowMsProvider ?? (() => DateTime.now().millisecondsSinceEpoch);

  AdsosAppCryptoConfig? get appCryptoConfig => _appCryptoConfig;
  int get clockOffsetMs => _clockOffsetMs;

  Future<bool> setAppCryptoConfig(AdsosAppCryptoConfig? config, {bool verifyManifest = true}) async {
    if (config == null) {
      _appCryptoConfig = null;
      return true;
    }
    if (verifyManifest && pinnedManifestRootPubB64u.trim().isNotEmpty && securityBridge != null) {
      final ok = await securityBridge!.verifyKeyManifest(
        appCryptoConfig: config,
        pinnedRootPubB64u: pinnedManifestRootPubB64u.trim(),
      );
      if (!ok) return false;
    }
    _appCryptoConfig = config;
    return true;
  }

  Future<Map<String, dynamic>?> fetchSdkConfig({
    String siteId = '',
    String zoneId = '',
    String? overrideBrandId,
  }) async {
    final effectiveBrand = _resolveEffectiveBrand(overrideBrandId);
    final uri = buildEndpointUri('/v1/sdk/config', queryParameters: <String, String>{
      'platform': 'flutter',
      if (effectiveBrand.isNotEmpty) 'brand_id': effectiveBrand,
      if (siteId.isNotEmpty) 'site_id': siteId,
      if (zoneId.isNotEmpty) 'zone_id': zoneId,
    });
    final client = HttpClient()..connectionTimeout = const Duration(seconds: 5);
    try {
      final req = await client.getUrl(uri);
      req.headers.set(HttpHeaders.acceptHeader, 'application/json');
      if (effectiveBrand.isNotEmpty) {
        req.headers.set('X-AdsOS-Brand-ID', effectiveBrand);
      }
      final resp = await req.close();
      final text = await utf8.decoder.bind(resp).join();
      if (resp.statusCode < 200 || resp.statusCode >= 300 || text.isEmpty) return null;
      final decoded = jsonDecode(text);
      if (decoded is! Map<String, dynamic>) return null;
      final parsedCrypto = AdsosSecurityBridge.parseAppCryptoConfig(decoded);
      await setAppCryptoConfig(parsedCrypto, verifyManifest: true);
      return decoded;
    } finally {
      client.close();
    }
  }

  Future<({int statusCode, String bodyText})> _postProtectedJson({
    required String path,
    required Map<String, dynamic> payload,
    String zoneId = '',
    String? overrideBrandId,
    String? appIdOverride,
    bool allowRetry = true,
  }) async {
    final effectiveBrand = _resolveEffectiveBrand(overrideBrandId);
    final effectiveAppId = (appIdOverride != null && appIdOverride.trim().isNotEmpty)
        ? appIdOverride.trim()
        : appId.trim();
    final plaintext = jsonEncode(payload);
    final activeKey = (_appCryptoConfig != null && _appCryptoConfig!.isEnabled)
        ? _appCryptoConfig!.activeKey()
        : null;

    String wireBody = plaintext;
    String contentType = 'application/json';
    String sessionId = '';
    bool encrypted = false;

    if (activeKey != null && securityBridge != null) {
      final sealed = await securityBridge!.sealRequestEnvelope(
        plaintext: plaintext,
        serverPubB64u: activeKey.pub,
        kid: activeKey.kid,
        alg: activeKey.alg,
        brandId: effectiveBrand,
        appId: effectiveAppId,
        zoneId: zoneId,
        sdkVer: sdkVersion,
        tsMs: nowMsProvider() + _clockOffsetMs,
        httpMethod: 'POST',
        httpPath: path,
      );
      if (sealed != null && sealed['envelope'] is Map) {
        wireBody = jsonEncode(sealed['envelope']);
        sessionId = (sealed['session_id'] as String?) ?? '';
        contentType = AdsosSecurityBridge.mediaType;
        encrypted = true;
      }
    }

    final client = HttpClient()..connectionTimeout = const Duration(seconds: 5);
    int statusCode = 0;
    String respText = '';
    String respCt = '';
    String serverTimeHdr = '';
    try {
      final req = await client.postUrl(buildEndpointUri(path));
      req.headers.set(HttpHeaders.contentTypeHeader, contentType);
      req.headers.set(HttpHeaders.cacheControlHeader, 'no-store');
      if (encrypted) {
        req.headers.set(HttpHeaders.acceptHeader, AdsosSecurityBridge.mediaType);
      }
      if (effectiveBrand.isNotEmpty) {
        req.headers.set('X-AdsOS-Brand-ID', effectiveBrand);
      }
      req.write(wireBody);
      final resp = await req.close();
      statusCode = resp.statusCode;
      respCt = (resp.headers.value(HttpHeaders.contentTypeHeader) ?? '').toLowerCase();
      serverTimeHdr = resp.headers.value(AdsosSecurityBridge.headerServerTimeMs) ?? '';
      respText = statusCode == 204 ? '' : await utf8.decoder.bind(resp).join();
    } finally {
      client.close();
    }

    if (encrypted && allowRetry && statusCode == 401 && serverTimeHdr.trim().isNotEmpty) {
      try {
        final err = jsonDecode(respText);
        final srvMs = int.tryParse(serverTimeHdr.trim());
        if (err is Map && err['error'] == 'app_crypto_clock_skew' && srvMs != null) {
          _clockOffsetMs = srvMs - nowMsProvider();
          return _postProtectedJson(
            path: path,
            payload: payload,
            zoneId: zoneId,
            overrideBrandId: overrideBrandId,
            appIdOverride: appIdOverride,
            allowRetry: false,
          );
        }
      } catch (_) {}
    }

    if (encrypted && allowRetry && statusCode == 409) {
      try {
        final err = jsonDecode(respText);
        if (err is Map && err['error'] == 'app_crypto_key_expired') {
          await fetchSdkConfig(zoneId: zoneId, overrideBrandId: overrideBrandId);
          return _postProtectedJson(
            path: path,
            payload: payload,
            zoneId: zoneId,
            overrideBrandId: overrideBrandId,
            appIdOverride: appIdOverride,
            allowRetry: false,
          );
        }
      } catch (_) {}
    }

    if (encrypted && respText.isNotEmpty && respCt.contains(AdsosSecurityBridge.mediaType)) {
      final decodedEnv = jsonDecode(respText);
      if (decodedEnv is Map<String, dynamic>) {
        final opened = await securityBridge!.openResponseEnvelope(
          envelope: decodedEnv,
          sessionId: sessionId,
          httpStatus: statusCode,
        );
        if (opened != null) {
          respText = opened;
        }
      }
    }
    return (statusCode: statusCode, bodyText: respText);
  }

  static const Map<String, Map<String, String>> complianceI18nLabels = {
    'zh-CN': {'adLabel': '广告', 'whyThisAd': '为什么看到此广告', 'doNotSell': '请勿出售个人信息', 'aiLabel': '由AI生成', 'reportOrMute': '举报 / 屏蔽', 'feedbackSubmitted': '已提交反馈', 'closeAd': '关闭'},
    'zh-TW': {'adLabel': '廣告', 'whyThisAd': '為什麼看到此廣告', 'doNotSell': '請勿出售個人資訊', 'aiLabel': '由AI生成', 'reportOrMute': '檢舉 / 屏蔽', 'feedbackSubmitted': '已提交回饋', 'closeAd': '關閉'},
    'en': {'adLabel': 'Sponsored', 'whyThisAd': 'Why this ad', 'doNotSell': 'Do Not Sell My Info', 'aiLabel': 'AI-generated', 'reportOrMute': 'Report / Mute', 'feedbackSubmitted': 'Feedback submitted', 'closeAd': 'Close'},
    'ja': {'adLabel': '広告', 'whyThisAd': 'この広告について', 'doNotSell': '個人情報の販売を拒否', 'aiLabel': 'AI生成', 'reportOrMute': '報告 / 非表示', 'feedbackSubmitted': '送信しました', 'closeAd': '閉じる'},
    'ko': {'adLabel': '광고', 'whyThisAd': '이 광고 정보', 'doNotSell': '개인정보 판매 거부', 'aiLabel': 'AI 생성', 'reportOrMute': '신고 / 숨기기', 'feedbackSubmitted': '제출됨', 'closeAd': '닫기'},
    'es': {'adLabel': 'Publicidad', 'whyThisAd': 'Por qué este anuncio', 'doNotSell': 'No vender mi información', 'aiLabel': 'Generado por IA', 'reportOrMute': 'Reportar / Silenciar', 'feedbackSubmitted': 'Enviado', 'closeAd': 'Cerrar'},
    'pt': {'adLabel': 'Publicidade', 'whyThisAd': 'Por que este anúncio', 'doNotSell': 'Não vender minhas informações', 'aiLabel': 'Gerado por IA', 'reportOrMute': 'Denunciar / Silenciar', 'feedbackSubmitted': 'Enviado', 'closeAd': 'Fechar'},
    'ru': {'adLabel': 'Реклама', 'whyThisAd': 'Почему эта реклама', 'doNotSell': 'Не продавать данные', 'aiLabel': 'Создано ИИ', 'reportOrMute': 'Пожаловаться / Скрыть', 'feedbackSubmitted': 'Отправлено', 'closeAd': 'Закрыть'},
    'de': {'adLabel': 'Anzeige', 'whyThisAd': 'Warum diese Anzeige', 'doNotSell': 'Daten nicht verkaufen', 'aiLabel': 'KI-generiert', 'reportOrMute': 'Melden / Stummschalten', 'feedbackSubmitted': 'Gesendet', 'closeAd': 'Schließen'},
    'fr': {'adLabel': 'Publicité', 'whyThisAd': 'Pourquoi cette publicité', 'doNotSell': 'Ne pas vendre mes infos', 'aiLabel': 'Généré par IA', 'reportOrMute': 'Signaler / Masquer', 'feedbackSubmitted': 'Envoyé', 'closeAd': 'Fermer'},
  };

  void onForeground() => _foreground = true;
  void onBackground() => _foreground = false;
  bool get isForeground => _foreground;

  String _resolveEffectiveBrand(String? overrideBrand) =>
      (overrideBrand ?? brandId).trim();

  Uri buildEndpointUri(String subPath, {Map<String, String>? queryParameters}) {
    final cleanSub = subPath.startsWith('/') ? subPath : '/$subPath';
    if (endpoint.queryParameters.containsKey('path')) {
      final innerUri = Uri(
        path: cleanSub,
        queryParameters: queryParameters != null && queryParameters.isNotEmpty ? queryParameters : null,
      );
      final updatedParams = Map<String, String>.from(endpoint.queryParameters);
      updatedParams['path'] = innerUri.toString();
      return endpoint.replace(queryParameters: updatedParams);
    }
    final basePath = endpoint.path.replaceFirst(RegExp(r'/+$'), '');
    final fullPath = '$basePath$cleanSub';
    if (endpoint.queryParameters.isEmpty && (queryParameters == null || queryParameters.isEmpty)) {
      return endpoint.replace(path: fullPath);
    }
    final merged = <String, String>{
      ...endpoint.queryParameters,
      if (queryParameters != null) ...queryParameters,
    };
    return endpoint.replace(path: fullPath, queryParameters: merged);
  }

  static String sanitizePassbackHtml(String html) {
    var out = html;
    final scriptBlockRe = RegExp(r'<script\b[^>]*>[\s\S]*?</script\s*>', caseSensitive: false);
    final strayScriptRe = RegExp(r'</?script\b[^>]*>', caseSensitive: false);
    final inlineHandlerRe = RegExp(r'''(?:[\s/]+)on[a-z0-9_-]*\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)''', caseSensitive: false);
    final quotedAdjHandlerRe = RegExp(r'''(["'])on[a-z0-9_-]*\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)''', caseSensitive: false);
    final unsafeUriRe = RegExp(r'(?:javascript|vbscript|data)\s*:', caseSensitive: false);
    for (var i = 0; i < 8; i++) {
      var next = out.replaceAll(scriptBlockRe, '');
      next = next.replaceAll(strayScriptRe, '');
      next = next.replaceAll(inlineHandlerRe, '');
      next = next.replaceAllMapped(quotedAdjHandlerRe, (m) => m.group(1) ?? '');
      next = next.replaceAll(unsafeUriRe, 'about:blank#');
      if (next == out) break;
      out = next;
    }
    return out;
  }

  Map<String, dynamic> consent(
    String region, {
    String? tcf,
    String? gpp,
    String? gppSid,
    String? ccpa,
    bool gpc = false,
    Map<String, String>? consentModeV2,
    bool? piplConsent,
    bool? piplCrossBorderConsent,
    bool coppaChildDirected = false,
    int? visitorAge,
    List<String>? purposeConsents,
    bool withdrawn = false,
    bool denied = false,
  }) {
    final c = <String, dynamic>{
      'region': region,
      'withdrawn': withdrawn,
      'denied': denied,
    };
    if (tcf != null) c['tcf'] = tcf;
    if (gpp != null) c['gpp'] = gpp;
    if (gppSid != null) c['gppSid'] = gppSid;
    if (ccpa != null) c['ccpa'] = ccpa;
    if (gpc) c['gpc'] = true;
    if (consentModeV2 != null) c['consentModeV2'] = consentModeV2;
    if (piplConsent != null) c['piplConsent'] = piplConsent;
    if (piplCrossBorderConsent != null) c['piplCrossBorderConsent'] = piplCrossBorderConsent;
    if (coppaChildDirected) c['coppaChildDirected'] = true;
    if (visitorAge != null && visitorAge > 0) c['visitorAge'] = visitorAge;
    if (purposeConsents != null) c['purposeConsents'] = purposeConsents;
    return c;
  }

  Future<Map<String, dynamic>?> requestAd({
    String? requestBrandId,
    required String siteId,
    required String zoneId,
    String? publisherId,
    required String deviceType,
    String? language,
    int? width,
    int? height,
    String? geoCountry,
    Map<String, dynamic>? attestation,
    Map<String, dynamic>? mobileSignals,
    String? appIdOverride,
    required Map<String, dynamic> consent,
    List<String>? keywords,
    String? userKey,
    String? sessionId,
  }) async {
    final now = nowMsProvider();
    final rnd = Random().nextInt(0xFFFFFFFF).toRadixString(36);
    final effectiveBrand = _resolveEffectiveBrand(requestBrandId);
    final effectiveAppId = (appIdOverride != null && appIdOverride.trim().isNotEmpty)
        ? appIdOverride.trim()
        : ((attestation?['app_id'] as String?)?.trim().isNotEmpty == true
            ? (attestation!['app_id'] as String).trim()
            : appId.trim());
    final resolvedMobile = mobileSignals ?? (securityBridge != null ? await securityBridge!.collectMobileSignals() : null);
    final payload = <String, dynamic>{
      'requestId': '${requestIdPrefix}_${now.toRadixString(36)}_$rnd',
      if (effectiveBrand.isNotEmpty) 'brand_id': effectiveBrand,
      if (effectiveAppId.isNotEmpty) 'app_id': effectiveAppId,
      'siteId': siteId,
      'zoneId': zoneId,
      if (publisherId != null) 'publisherId': publisherId,
      if (userKey != null) 'userKey': userKey,
      if (sessionId != null) 'sessionId': sessionId,
      'device': {
        'type': deviceType,
        'os': Platform.operatingSystem,
        if (language != null) 'language': language,
        if (width != null) 'width': width,
        if (height != null) 'height': height,
        if (attestation != null) 'attestation': attestation,
      },
      if (resolvedMobile != null && resolvedMobile.isNotEmpty) 'mobile_signals': resolvedMobile,
      'geo': {if (geoCountry != null) 'country': geoCountry},
      'consent': consent,
      if (keywords != null && keywords.isNotEmpty) 'keywords': keywords,
    };

    final res = await _postProtectedJson(
      path: '/v1/ad/request',
      payload: payload,
      zoneId: zoneId,
      overrideBrandId: effectiveBrand,
      appIdOverride: effectiveAppId,
    );
    if (res.statusCode == 204) return null;
    if (res.statusCode != 200) {
      throw StateError('ad request failed: HTTP ${res.statusCode}');
    }
    final decoded = jsonDecode(res.bodyText) as Map<String, dynamic>;
    final dec = decoded['decision'] as Map<String, dynamic>?;
    final isPassback = decoded['passback'] == true ||
        (dec != null && dec['passback'] == true) ||
        (decoded['fill'] == false && (decoded['passback_html'] as String? ?? '').isNotEmpty);
    if (isPassback) {
      final rawPb = (decoded['passback_html'] as String?) ??
          (dec?['passbackHtml'] as String?) ??
          (dec?['passback_html'] as String?) ??
          '';
      return <String, dynamic>{
        'passback': true,
        'fill': false,
        'passback_html': sanitizePassbackHtml(rawPb),
        'width': dec?['width'] ?? width ?? 300,
        'height': dec?['height'] ?? height ?? 250,
        'reason': decoded['reason'] ?? dec?['reason'] ?? 'no_fill',
      };
    }
    return dec;
  }

  Future<Map<String, dynamic>> postEventsBatchWithResult(List<Map<String, dynamic>> events) async {
    final res = await _postProtectedJson(
      path: '/v1/events/batch',
      payload: <String, dynamic>{'events': events},
    );
    String viewAnchorSig = '';
    String firstViewableAt = '';
    try {
      final decoded = jsonDecode(res.bodyText);
      if (decoded is Map<String, dynamic>) {
        final results = decoded['results'];
        if (results is List && results.isNotEmpty && results.first is Map) {
          final first = results.first as Map;
          viewAnchorSig = (first['view_anchor_sig'] as String?) ?? '';
          firstViewableAt = (first['first_viewable_at'] as String?) ?? '';
        } else {
          viewAnchorSig = (decoded['view_anchor_sig'] as String?) ?? '';
          firstViewableAt = (decoded['first_viewable_at'] as String?) ?? '';
        }
      }
    } catch (_) {}
    return {
      'status': res.statusCode,
      'viewAnchorSig': viewAnchorSig,
      'firstViewableAt': firstViewableAt,
    };
  }

  Future<int> postEventsBatch(List<Map<String, dynamic>> events) async {
    final res = await postEventsBatchWithResult(events);
    return (res['status'] as int?) ?? 0;
  }

  Uri buildVastUri({
    required String siteId,
    required String zoneId,
    String placement = 'in_stream',
    String consentRegion = 'NONE',
    String? overrideBrandId,
  }) {
    final effectiveBrand = _resolveEffectiveBrand(overrideBrandId);
    return buildEndpointUri(
      '/v1/vast',
      queryParameters: {
        'site': siteId,
        'zone': zoneId,
        'placement': placement,
        'consent_region': consentRegion,
        if (effectiveBrand.isNotEmpty) 'brand_id': effectiveBrand,
      },
    );
  }

  Map<String, String> parseProof(String trackerUrl) {
    final uri = Uri.parse(trackerUrl);
    return {
      'rid': uri.queryParameters['rid'] ?? '',
      'exp': uri.queryParameters['exp'] ?? '',
      'sig': uri.queryParameters['sig'] ?? '',
    };
  }

  Future<Map<String, dynamic>> trackImpressionWithAnchor(Map<String, dynamic> decision, {bool rendered = true}) async {
    if (decision['passback'] == true) return {'status': 204, 'viewAnchorSig': '', 'firstViewableAt': ''};
    final trackers = decision['trackers'] as Map<String, dynamic>? ?? const {};
    final proof = parseProof((trackers['impression'] ?? '') as String);
    return postEventsBatchWithResult([
      {
        'request_id': proof['rid'],
        'event_type': 'impression',
        'exp': proof['exp'],
        'sig': proof['sig'],
        'rendered': rendered,
      },
    ]);
  }

  Future<int> trackImpression(Map<String, dynamic> decision, {bool rendered = true}) async {
    final res = await trackImpressionWithAnchor(decision, rendered: rendered);
    return (res['status'] as int?) ?? 0;
  }

  Future<Map<String, dynamic>> trackViewabilityWithAnchor(
    Map<String, dynamic> decision, {
    required int visibleRatioBps,
    required int continuousVisibleMs,
    bool? pageVisible,
    String? viewAnchorSig,
    String? firstViewableAt,
  }) async {
    if (decision['passback'] == true) return {'status': 204, 'viewAnchorSig': '', 'firstViewableAt': ''};
    final trackers = decision['trackers'] as Map<String, dynamic>? ?? const {};
    final proof = parseProof((trackers['viewability'] ?? '') as String);
    final anchor = (viewAnchorSig != null && viewAnchorSig.isNotEmpty)
        ? viewAnchorSig
        : ((decision['viewAnchorToken'] as String?) ?? (decision['view_anchor_token'] as String?) ?? '');
    return postEventsBatchWithResult([
      {
        'request_id': proof['rid'],
        'event_type': 'viewability',
        'exp': proof['exp'],
        'sig': proof['sig'],
        'visible_ratio_bps': visibleRatioBps,
        'continuous_visible_ms': continuousVisibleMs,
        'page_visible': pageVisible ?? _foreground,
        'occluded': false,
        if (anchor.isNotEmpty) 'view_anchor_sig': anchor,
        if (firstViewableAt != null && firstViewableAt.isNotEmpty) 'first_viewable_at': firstViewableAt,
      },
    ]);
  }

  Future<int> trackViewability(
    Map<String, dynamic> decision, {
    required int visibleRatioBps,
    required int continuousVisibleMs,
    bool? pageVisible,
    String? viewAnchorSig,
    String? firstViewableAt,
  }) async {
    final res = await trackViewabilityWithAnchor(
      decision,
      visibleRatioBps: visibleRatioBps,
      continuousVisibleMs: continuousVisibleMs,
      pageVisible: pageVisible,
      viewAnchorSig: viewAnchorSig,
      firstViewableAt: firstViewableAt,
    );
    return (res['status'] as int?) ?? 0;
  }

  Future<int> trackClick(
    Map<String, dynamic> decision, {
    int timeToClickMs = 0,
    int visibleRatioBps = 10000,
    bool? pageVisible,
  }) async {
    if (decision['passback'] == true) return 204;
    final trackers = decision['trackers'] as Map<String, dynamic>? ?? const {};
    final proof = parseProof((trackers['click'] ?? '') as String);
    final clickId = ((decision['clickId'] as String?) ?? (decision['click_id'] as String?) ?? '').trim();
    return postEventsBatch([
      {
        'request_id': proof['rid'],
        if (clickId.isNotEmpty) 'event_id': clickId,
        'event_type': 'click',
        'exp': proof['exp'],
        'sig': proof['sig'],
        'time_to_click_ms': timeToClickMs,
        'visible_ratio_bps': visibleRatioBps,
        'page_visible': pageVisible ?? _foreground,
      },
    ]);
  }

  Future<Map<String, dynamic>> trackRewardComplete(
    Map<String, dynamic> decision, {
    int completionPctBps = 10000,
    String? eventType,
  }) async {
    if (decision['passback'] == true) {
      return {'status': 204, 'rewardClaimed': false, 'rewardStatus': 'passback', 'rewardId': ''};
    }
    final trackers = decision['trackers'] as Map<String, dynamic>? ?? const {};
    final trackerUrl = (trackers['progress'] ?? trackers['complete'] ?? trackers['viewability'] ?? trackers['impression'] ?? '') as String;
    final proof = parseProof(trackerUrl);
    final reqKey = ((decision['requestId'] as String?) ?? proof['rid'] ?? '').trim();
    if (reqKey.isNotEmpty && _claimedRewardRequests.contains(reqKey)) {
      return {'status': 200, 'rewardClaimed': false, 'rewardStatus': 'replay', 'rewardId': ''};
    }
    final hasVideo = ((decision['videoUrl'] as String?) ?? (decision['video_url'] as String?) ?? '').trim().isNotEmpty;
    final evType = eventType ?? (hasVideo ? 'vast_complete' : 'reward_complete');
    final client = HttpClient()..connectionTimeout = const Duration(seconds: 5);
    try {
      final req = await client.postUrl(buildEndpointUri('/v1/events/batch'));
      req.headers.contentType = ContentType.json;
      final effectiveBrand = _resolveEffectiveBrand(null);
      if (effectiveBrand.isNotEmpty) {
        req.headers.set('X-AdsOS-Brand-ID', effectiveBrand);
      }
      req.write(jsonEncode({
        'events': [
          {
            'request_id': proof['rid'],
            'event_type': evType,
            'exp': proof['exp'],
            'sig': proof['sig'],
            'completion_pct_bps': completionPctBps,
            'visible_ratio_bps': 10000,
            'page_visible': _foreground,
          },
        ],
      }));
      final resp = await req.close();
      final text = await utf8.decoder.bind(resp).join();
      final httpOk = resp.statusCode >= 200 && resp.statusCode < 300;
      bool? explicitClaim;
      String rewardStatus = '';
      String rewardId = '';
      bool bodyExplicitFail = false;
      bool isBillingReplay = false;
      try {
        final decoded = jsonDecode(text);
        if (decoded is Map<String, dynamic>) {
          final results = decoded['results'];
          final Map<dynamic, dynamic> first = (results is List && results.isNotEmpty && results.first is Map)
              ? (results.first as Map)
              : decoded;
          if (first['reward_claimed'] is bool) explicitClaim = first['reward_claimed'] as bool;
          else if (decoded['reward_claimed'] is bool) explicitClaim = decoded['reward_claimed'] as bool;
          rewardStatus = ((first['reward_status'] ?? decoded['reward_status']) as String? ?? '').trim().toLowerCase();
          rewardId = ((first['reward_id'] ?? decoded['reward_id']) as String? ?? '').trim();
          bodyExplicitFail = first['ok'] == false || decoded['ok'] == false;
          final reasons = first['reasons'];
          isBillingReplay = first['replay'] == true ||
              (reasons is List && reasons.any((r) => r.toString().toLowerCase() == 'duplicate_completion'));
        }
      } catch (_) {}
      final isRewardReplay = rewardStatus == 'replay';
      final rejected = !httpOk || explicitClaim == false || rewardStatus == 'rejected' || rewardStatus == 'denied' || rewardStatus == 'invalid' || rewardStatus == 'failed' || bodyExplicitFail;
      final rp = decision['rewardPolicy'] ?? decision['reward_policy'];
      final strictVerify = rp is Map && ((rp['verifyMode'] ?? rp['verify_mode'])?.toString().toLowerCase() == 'server_strict');
      final freshRewardClaim = explicitClaim == true || rewardStatus == 'claimed';
      final claimed = !rejected && !isRewardReplay && (freshRewardClaim || (!isBillingReplay && !strictVerify && explicitClaim == null && httpOk));
      if (claimed && reqKey.isNotEmpty) {
        _claimedRewardRequests.add(reqKey);
      }
      final effectiveStatus = rewardStatus.isNotEmpty ? rewardStatus : ((isRewardReplay || (isBillingReplay && !freshRewardClaim)) ? 'replay' : '');
      return {
        'status': resp.statusCode,
        'rewardClaimed': claimed,
        'rewardStatus': effectiveStatus,
        'rewardId': rewardId,
      };
    } finally {
      client.close();
    }
  }

  Future<int> reportAdFeedback({
    Map<String, dynamic>? decision,
    String reasonCode = 'misleading',
    String action = 'report',
    String comment = '',
    String pageUrl = '',
    String userKey = '',
    String siteId = '',
    String zoneId = '',
    String publisherId = '',
    String? overrideBrandId,
  }) async {
    final effectiveBrand = _resolveEffectiveBrand(overrideBrandId);
    final payload = <String, dynamic>{
      if (effectiveBrand.isNotEmpty) 'brand_id': effectiveBrand,
      'request_id': decision?['requestId'] ?? '',
      'campaign_id': decision?['campaignId'] ?? '',
      'creative_id': decision?['creativeId'] ?? '',
      'site_id': siteId,
      'zone_id': zoneId,
      'publisher_id': publisherId,
      'reason_code': reasonCode,
      'action': action,
      if (comment.isNotEmpty) 'comment': comment,
      if (pageUrl.isNotEmpty) 'page_url': pageUrl,
      if (userKey.isNotEmpty) 'user_key': userKey,
    };
    final client = HttpClient()..connectionTimeout = const Duration(seconds: 5);
    try {
      final req = await client.postUrl(buildEndpointUri('/v1/public/ad-feedback'));
      req.headers.contentType = ContentType.json;
      if (effectiveBrand.isNotEmpty) {
        req.headers.set('X-AdsOS-Brand-ID', effectiveBrand);
      }
      req.write(jsonEncode(payload));
      final resp = await req.close();
      await resp.drain<void>();
      return resp.statusCode;
    } finally {
      client.close();
    }
  }

  Future<int> submitCmpReceipt({
    required String siteId,
    required String consentMode,
    String region = 'NONE',
    bool gdprApplies = false,
    String tcfString = '',
    String usPrivacy = '',
    String gppString = '',
    String userKey = '',
    String zoneId = '',
    String cmpVendor = '',
    String receiptId = '',
    String? overrideBrandId,
  }) async {
    final effectiveBrand = _resolveEffectiveBrand(overrideBrandId);
    final payload = <String, dynamic>{
      if (effectiveBrand.isNotEmpty) 'brand_id': effectiveBrand,
      if (receiptId.isNotEmpty) 'receipt_id': receiptId,
      'site_id': siteId,
      if (zoneId.isNotEmpty) 'zone_id': zoneId,
      if (userKey.isNotEmpty) 'user_key': userKey,
      if (cmpVendor.isNotEmpty) 'cmp_vendor': cmpVendor,
      'consent_mode': consentMode,
      'region': region,
      'gdpr_applies': gdprApplies,
      if (tcfString.isNotEmpty) 'tcf_string': tcfString,
      if (usPrivacy.isNotEmpty) 'us_privacy': usPrivacy,
      if (gppString.isNotEmpty) 'gpp_string': gppString,
    };
    final client = HttpClient()..connectionTimeout = const Duration(seconds: 5);
    try {
      final req = await client.postUrl(buildEndpointUri('/v1/public/cmp/receipt'));
      req.headers.contentType = ContentType.json;
      if (effectiveBrand.isNotEmpty) {
        req.headers.set('X-AdsOS-Brand-ID', effectiveBrand);
      }
      req.write(jsonEncode(payload));
      final resp = await req.close();
      await resp.drain<void>();
      return resp.statusCode;
    } finally {
      client.close();
    }
  }

  Future<int> releaseOnNoRender(Map<String, dynamic> decision, {String reason = 'no_render'}) async {
    if (decision['passback'] == true) return 204;
    final trackers = decision['trackers'] as Map<String, dynamic>? ?? const {};
    final proof = parseProof((trackers['impression'] ?? '') as String);
    final client = HttpClient()..connectionTimeout = const Duration(seconds: 5);
    try {
      final req = await client.postUrl(buildEndpointUri('/v1/reservations/release'));
      req.headers.contentType = ContentType.json;
      final effectiveBrand = _resolveEffectiveBrand(null);
      if (effectiveBrand.isNotEmpty) {
        req.headers.set('X-AdsOS-Brand-ID', effectiveBrand);
      }
      req.write(jsonEncode({
        'request_id': proof['rid'],
        'exp': proof['exp'],
        'sig': proof['sig'],
        'reason': reason,
      }));
      final resp = await req.close();
      await resp.drain<void>();
      return resp.statusCode;
    } finally {
      client.close();
    }
  }

  Uri _injectClickId(Uri uri, String clickId) {
    if (clickId.isEmpty || uri.queryParameters.containsKey('cid')) return uri;
    final params = Map<String, String>.from(uri.queryParameters)..['cid'] = clickId;
    return uri.replace(queryParameters: params);
  }

  Map<String, dynamic>? resolveDualTrackClick(Map<String, dynamic> decision) {
    final mode = ((decision['clickNavigationMode'] as String?) ?? (decision['click_navigation_mode'] as String?) ?? '').trim().toLowerCase();
    final clickId = ((decision['clickId'] as String?) ?? (decision['click_id'] as String?) ?? '').trim();
    final deepLink = ((decision['resolvedDeepLinkUrl'] as String?) ?? (decision['resolved_deep_link_url'] as String?) ?? (decision['deepLinkUrl'] as String?) ?? '').trim();
    final landing = ((decision['resolvedLandingUrl'] as String?) ?? (decision['resolved_landing_url'] as String?) ?? (decision['landingUrl'] as String?) ?? '').trim();
    final redirectRaw = ((decision['clickRedirectUrl'] as String?) ?? (decision['click_redirect_url'] as String?) ?? '').trim();
    final isHttpLanding = landing.startsWith('https://') || landing.startsWith('http://');

    if (mode == 'redirect' || (mode.isEmpty && deepLink.isEmpty && redirectRaw.isNotEmpty && isHttpLanding)) {
      final redirUri = Uri.tryParse(redirectRaw);
      if (redirUri != null && (redirUri.scheme == 'https' || redirUri.scheme == 'http')) {
        return {
          'mode': 'redirect',
          'url': redirUri,
          'shouldPostAsyncClick': false,
          'clickId': clickId,
        };
      }
    }
    final safeUri = resolveSafeLanding(decision);
    if (safeUri == null) return null;
    return {
      'mode': 'direct_async',
      'url': _injectClickId(safeUri, clickId),
      'shouldPostAsyncClick': true,
      'clickId': clickId,
    };
  }

  Uri? resolveSafeLanding(Map<String, dynamic> decision) {
    final deepLink = ((decision['resolvedDeepLinkUrl'] as String?) ?? (decision['resolved_deep_link_url'] as String?) ?? (decision['deepLinkUrl'] as String?) ?? '').trim();
    final landing = ((decision['resolvedLandingUrl'] as String?) ?? (decision['resolved_landing_url'] as String?) ?? (decision['landingUrl'] as String?) ?? '').trim();
    final candidate = deepLink.isNotEmpty ? deepLink : landing;
    final lower = candidate.toLowerCase();
    if (lower.startsWith('javascript:') ||
        lower.startsWith('data:') ||
        lower.startsWith('vbscript:') ||
        lower.startsWith('//')) {
      if (landing.startsWith('https://') || landing.startsWith('http://')) {
        return Uri.tryParse(landing);
      }
      return null;
    }
    return candidate.isEmpty ? null : Uri.tryParse(candidate);
  }

  Future<String> requestAttestationChallenge({
    required String platform,
    required String publisherId,
    required String appId,
    String keyId = '',
  }) async {
    final client = HttpClient()..connectionTimeout = const Duration(seconds: 5);
    try {
      final req = await client.postUrl(buildEndpointUri('/v1/attestation/challenge'));
      req.headers.contentType = ContentType.json;
      final effectiveBrand = _resolveEffectiveBrand(null);
      if (effectiveBrand.isNotEmpty) {
        req.headers.set('X-AdsOS-Brand-ID', effectiveBrand);
      }
      req.write(jsonEncode({
        'platform': platform,
        'publisher_id': publisherId,
        'app_id': appId,
        if (keyId.isNotEmpty) 'key_id': keyId,
      }));
      final resp = await req.close();
      final text = await utf8.decoder.bind(resp).join();
      final decoded = jsonDecode(text) as Map<String, dynamic>;
      return (decoded['nonce_id'] as String?) ?? '';
    } finally {
      client.close();
    }
  }

  Future<Map<String, dynamic>> verifyAttestation({
    required String platform,
    required String publisherId,
    required String appId,
    required String nonceId,
    required String token,
    int counter = 1,
    String keyId = '',
  }) async {
    final client = HttpClient()..connectionTimeout = const Duration(seconds: 5);
    try {
      final req = await client.postUrl(buildEndpointUri('/v1/attestation/verify'));
      req.headers.contentType = ContentType.json;
      final effectiveBrand = _resolveEffectiveBrand(null);
      if (effectiveBrand.isNotEmpty) {
        req.headers.set('X-AdsOS-Brand-ID', effectiveBrand);
      }
      req.write(jsonEncode({
        'platform': platform,
        'publisher_id': publisherId,
        'app_id': appId,
        'nonce_id': nonceId,
        'token': token,
        'counter': counter,
        if (keyId.isNotEmpty) 'key_id': keyId,
      }));
      final resp = await req.close();
      final text = await utf8.decoder.bind(resp).join();
      return {
        'status': resp.statusCode,
        'body': text.isNotEmpty ? jsonDecode(text) : null,
        'attestation': {
          'kind': platform == 'ios' ? 'app_attest' : 'play_integrity',
          'token': token,
          'app_id': appId,
        },
      };
    } finally {
      client.close();
    }
  }
}
