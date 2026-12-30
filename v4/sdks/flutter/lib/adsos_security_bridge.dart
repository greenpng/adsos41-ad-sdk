import 'dart:async';
import 'package:flutter/services.dart';

/// Parsed key entry inside `/v1/sdk/config` -> `app_crypto.keys`.
class AdsosAppCryptoKey {
  final String kid;
  final String alg;
  final String pub;
  final String expiresAt;

  const AdsosAppCryptoKey({
    required this.kid,
    required this.alg,
    required this.pub,
    this.expiresAt = '',
  });

  Map<String, dynamic> toMap() => <String, dynamic>{
        'kid': kid,
        'alg': alg,
        'pub': pub,
        'expires_at': expiresAt,
      };

  static AdsosAppCryptoKey? fromMap(Map<dynamic, dynamic>? raw) {
    if (raw == null) return null;
    final kid = (raw['kid'] as String? ?? '').trim();
    final alg = (raw['alg'] as String? ?? '').trim();
    final pub = (raw['pub'] as String? ?? '').trim();
    final exp = (raw['expires_at'] as String? ?? '').trim();
    if (kid.isEmpty || pub.isEmpty) return null;
    return AdsosAppCryptoKey(kid: kid, alg: alg, pub: pub, expiresAt: exp);
  }
}

/// Parsed dual-slot `app_crypto` configuration returned by `/v1/sdk/config`.
class AdsosAppCryptoConfig {
  final int version;
  final String activeKid;
  final List<AdsosAppCryptoKey> keys;
  final String manifestSigAlg;
  final String manifestSigKid;
  final String manifestSig;
  final List<String> spkiPinsSha256;
  final String mode;

  const AdsosAppCryptoConfig({
    this.version = 1,
    required this.activeKid,
    required this.keys,
    this.manifestSigAlg = '',
    this.manifestSigKid = '',
    this.manifestSig = '',
    this.spkiPinsSha256 = const <String>[],
    this.mode = 'off',
  });

  AdsosAppCryptoKey? activeKey() {
    for (final k in keys) {
      if (k.kid == activeKid && k.alg == AdsosSecurityBridge.algP256 && k.pub.isNotEmpty) {
        return k;
      }
    }
    for (final k in keys) {
      if (k.alg == AdsosSecurityBridge.algP256 && k.pub.isNotEmpty) {
        return k;
      }
    }
    return null;
  }

  bool get isEnabled => mode.trim().toLowerCase() != 'off' && activeKey() != null;

  Map<String, dynamic> toMap() => <String, dynamic>{
        'version': version,
        'active_kid': activeKid,
        'keys': keys.map((k) => k.toMap()).toList(),
        'manifest_sig_alg': manifestSigAlg,
        'manifest_sig_kid': manifestSigKid,
        'manifest_sig': manifestSig,
        'spki_pins_sha256': spkiPinsSha256,
        'mode': mode,
      };

  static AdsosAppCryptoConfig? fromMap(Map<dynamic, dynamic>? raw) {
    if (raw == null) return null;
    final rawKeys = raw['keys'];
    final parsedKeys = <AdsosAppCryptoKey>[];
    if (rawKeys is List) {
      for (final item in rawKeys) {
        if (item is Map) {
          final parsed = AdsosAppCryptoKey.fromMap(item);
          if (parsed != null) parsedKeys.add(parsed);
        }
      }
    }
    final rawPins = raw['spki_pins_sha256'];
    final pins = <String>[];
    if (rawPins is List) {
      for (final p in rawPins) {
        final s = p?.toString().trim() ?? '';
        if (s.isNotEmpty) pins.add(s);
      }
    }
    return AdsosAppCryptoConfig(
      version: (raw['version'] as int?) ?? 1,
      activeKid: (raw['active_kid'] as String? ?? '').trim(),
      keys: parsedKeys,
      manifestSigAlg: (raw['manifest_sig_alg'] as String? ?? '').trim(),
      manifestSigKid: (raw['manifest_sig_kid'] as String? ?? '').trim(),
      manifestSig: (raw['manifest_sig'] as String? ?? '').trim(),
      spkiPinsSha256: pins,
      mode: (raw['mode'] as String? ?? 'off').trim().toLowerCase(),
    );
  }
}

typedef AdsosSecurityMethodInvoker = Future<dynamic> Function(String method, [dynamic arguments]);

/// Flutter MethodChannel bridge to Android (`AdsosDeviceIntegrity` + `AdsosPlayIntegrity` +
/// `AdsosCryptoEnvelope`) and iOS (`AdsosDeviceIntegrity` + `AdsosAppAttest` +
/// `AdsosCryptoEnvelope`) native implementations.
class AdsosSecurityBridge {
  static const String channelName = 'io.adsos.sdk/security';
  static const String mediaType = 'application/vnd.adsos.enc.v1+json';
  static const String algP256 = 'P256-HKDF-SHA256-AES256GCM';
  static const String headerServerTimeMs = 'X-AdsOS-Server-Time-Ms';

  final MethodChannel _channel;
  final AdsosSecurityMethodInvoker? _customInvoker;

  AdsosSecurityBridge({
    MethodChannel? channel,
    AdsosSecurityMethodInvoker? invoker,
  })  : _channel = channel ?? const MethodChannel(channelName),
        _customInvoker = invoker;

  Future<dynamic> _invoke(String method, [Map<String, dynamic>? args]) async {
    if (_customInvoker != null) {
      return _customInvoker!(method, args);
    }
    return _channel.invokeMethod<dynamic>(method, args);
  }

  static AdsosAppCryptoConfig? parseAppCryptoConfig(Map<String, dynamic>? sdkConfig) {
    if (sdkConfig == null) return null;
    final raw = sdkConfig['app_crypto'];
    if (raw is Map) {
      return AdsosAppCryptoConfig.fromMap(raw);
    }
    return null;
  }

  /// Canonical manifest string signed by Ed25519 in `wave15-multitraffic-app-crypto-v1.json`.
  static String buildCanonicalManifestString(AdsosAppCryptoConfig config) {
    final sortedKeys = List<AdsosAppCryptoKey>.from(config.keys)
      ..sort((a, b) => a.kid.compareTo(b.kid));
    final lines = <String>[
      'adsos-enc-manifest-v1',
      config.version.toString(),
      config.activeKid,
      config.mode,
      for (final k in sortedKeys) '${k.kid}|${k.alg}|${k.pub}|${k.expiresAt}',
    ];
    return lines.join('\n');
  }

  static String buildRequestAad({
    required String kid,
    required String alg,
    required String brandId,
    required String appId,
    required String zoneId,
    required int tsMs,
    required String nonceB64u,
    required String sdkVer,
    required String httpMethod,
    required String httpPath,
  }) {
    return [
      'adsos-enc-v1',
      'req',
      kid,
      alg,
      brandId,
      appId,
      zoneId,
      tsMs.toString(),
      nonceB64u,
      sdkVer,
      httpMethod.toUpperCase(),
      httpPath,
    ].join('|');
  }

  static String buildResponseAad({
    required String kid,
    required String brandId,
    required String appId,
    required String nonceB64u,
    required int httpStatus,
  }) {
    return [
      'adsos-enc-v1',
      'resp',
      kid,
      brandId,
      appId,
      nonceB64u,
      httpStatus.toString(),
    ].join('|');
  }

  /// Collects privacy-safe `mobile_signals` from native Android/iOS integrity collectors.
  Future<Map<String, dynamic>?> collectMobileSignals() async {
    try {
      final res = await _invoke('collectMobileSignals');
      if (res is Map) {
        return Map<String, dynamic>.from(res);
      }
    } on MissingPluginException {
      return null;
    } catch (_) {
      return null;
    }
    return null;
  }

  /// Requests native Play Integrity (Android) or App Attest (iOS) proof via MethodChannel.
  Future<Map<String, dynamic>?> requestAttestation({
    required String platform,
    required String publisherId,
    required String appId,
    required String nonce,
    String requestHash = '',
    String phase = '',
    String keyId = '',
  }) async {
    final res = await _invoke('requestAttestation', <String, dynamic>{
      'platform': platform,
      'publisher_id': publisherId,
      'app_id': appId,
      'nonce': nonce,
      if (requestHash.isNotEmpty) 'request_hash': requestHash,
      if (phase.isNotEmpty) 'phase': phase,
      if (keyId.isNotEmpty) 'key_id': keyId,
    });
    if (res is Map) {
      return Map<String, dynamic>.from(res);
    }
    return null;
  }

  /// Verifies server `app_crypto` Ed25519 manifest signature in native Android/iOS crypto module.
  Future<bool> verifyKeyManifest({
    required AdsosAppCryptoConfig appCryptoConfig,
    required String pinnedRootPubB64u,
  }) async {
    final res = await _invoke('verifyKeyManifest', <String, dynamic>{
      'canonical_manifest': buildCanonicalManifestString(appCryptoConfig),
      'app_crypto': appCryptoConfig.toMap(),
      'pinned_root_pub_b64u': pinnedRootPubB64u,
    });
    return res == true;
  }

  /// Seals a UTF-8 JSON request into an `adsos-enc-v1` envelope using native Android/iOS crypto.
  Future<Map<String, dynamic>?> sealRequestEnvelope({
    required String plaintext,
    required String serverPubB64u,
    required String kid,
    required String alg,
    required String brandId,
    required String appId,
    required String zoneId,
    required String sdkVer,
    required int tsMs,
    required String httpMethod,
    required String httpPath,
  }) async {
    final res = await _invoke('sealRequestEnvelope', <String, dynamic>{
      'plaintext': plaintext,
      'server_pub_b64u': serverPubB64u,
      'kid': kid,
      'alg': alg,
      'brand_id': brandId,
      'app_id': appId,
      'zone_id': zoneId,
      'sdk_ver': sdkVer,
      'ts_ms': tsMs,
      'http_method': httpMethod.toUpperCase(),
      'http_path': httpPath,
    });
    if (res is Map) {
      return Map<String, dynamic>.from(res);
    }
    return null;
  }

  /// Opens an `adsos-enc-v1` encrypted response envelope using native Android/iOS crypto session.
  Future<String?> openResponseEnvelope({
    required Map<String, dynamic> envelope,
    required String sessionId,
    required int httpStatus,
  }) async {
    final res = await _invoke('openResponseEnvelope', <String, dynamic>{
      'envelope': envelope,
      'session_id': sessionId,
      'http_status': httpStatus,
    });
    return res is String ? res : null;
  }
}
