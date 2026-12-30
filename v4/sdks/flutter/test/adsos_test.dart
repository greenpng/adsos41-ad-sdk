import 'dart:convert';
import 'dart:io';

import 'package:adsos_sdk/adsos_widgets.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';

class _DirectHttpOverrides extends HttpOverrides {}

class _RecordedReq {
  final String method;
  final String path;
  final Map<String, dynamic> body;
  _RecordedReq(this.method, this.path, this.body);
}

Future<({HttpServer server, List<_RecordedReq> requests, Uri endpoint})> _startMockServer({
  int adStatus = 200,
  String title = 'Hello AdsOS',
}) async {
  final requests = <_RecordedReq>[];
  final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
  server.listen((HttpRequest req) async {
    final raw = await utf8.decoder.bind(req).join();
    final parsed = raw.isEmpty ? <String, dynamic>{} : (jsonDecode(raw) as Map<String, dynamic>);
    requests.add(_RecordedReq(req.method, req.uri.path, parsed));
    req.response.headers.contentType = ContentType.json;
    if (req.uri.path == '/v1/ad/request' || req.uri.path == '/wp-json/adsos4/v1/proxy/v1/ad/request') {
      if (adStatus == 204) {
        req.response.statusCode = 204;
        await req.response.close();
        return;
      }
      if (adStatus != 200) {
        req.response.statusCode = adStatus;
        req.response.write(jsonEncode({'error': 'fail'}));
        await req.response.close();
        return;
      }
      final rid = parsed['requestId'] ?? 'flt_1';
      req.response.statusCode = 200;
      req.response.write(jsonEncode({
        'ok': true,
        'decision': {
          'requestId': rid,
          'campaignId': 'cmp_1',
          'creativeId': 'cre_1',
          'title': title,
          'landingUrl': 'https://advertiser.example/landing',
          'trackers': {
            'impression': 'http://127.0.0.1:${server.port}/v1/imp?rid=$rid&exp=1999999999&sig=sigimp',
            'viewability': 'http://127.0.0.1:${server.port}/v1/view?rid=$rid&exp=1999999999&sig=sigview',
            'click': 'http://127.0.0.1:${server.port}/v1/click?rid=$rid&exp=1999999999&sig=sigclk',
          },
        },
      }));
      await req.response.close();
      return;
    }
    req.response.statusCode = 200;
    req.response.write(jsonEncode({'ok': true}));
    await req.response.close();
  });
  return (
    server: server,
    requests: requests,
    endpoint: Uri.parse('http://127.0.0.1:${server.port}'),
  );
}

void main() {
  test('AdsosClient requestAd, tracking, release, VAST, and landing safety', () async {
    await HttpOverrides.runWithHttpOverrides(() async {
      final mock = await _startMockServer();
      try {
        final client = AdsosClient(endpoint: mock.endpoint);
        final consent = client.consent(
          'GPP',
          gpp: 'DBABLA~BVVV',
          gppSid: '2,7',
          gpc: true,
          purposeConsents: ['1', '2'],
        );
        final decision = await client.requestAd(
          siteId: 'site_1',
          zoneId: 'zone_1',
          publisherId: 'pub_1',
          deviceType: 'mobile',
          width: 320,
          height: 50,
          geoCountry: 'US',
          consent: consent,
          keywords: ['tech'],
        );
        expect(decision, isNotNull);
        expect(decision!['campaignId'], 'cmp_1');
        expect(mock.requests[0].path, '/v1/ad/request');
        expect(mock.requests[0].body.containsKey('brand_id'), isFalse);
        expect((mock.requests[0].body['consent'] as Map)['gppSid'], '2,7');
        expect((mock.requests[0].body['consent'] as Map)['gpc'], true);

        final impCode = await client.trackImpression(decision, rendered: true);
        expect(impCode, 200);
        final impEv = (mock.requests[1].body['events'] as List).first as Map<String, dynamic>;
        expect(impEv['event_type'], 'impression');
        expect(impEv['sig'], 'sigimp');
        expect(impEv['rendered'], true);

        final viewCode = await client.trackViewability(
          decision,
          visibleRatioBps: 8000,
          continuousVisibleMs: 1100,
        );
        expect(viewCode, 200);
        final viewEv = (mock.requests[2].body['events'] as List).first as Map<String, dynamic>;
        expect(viewEv['event_type'], 'viewability');
        expect(viewEv['visible_ratio_bps'], 8000);
        expect(viewEv['continuous_visible_ms'], 1100);
        expect(viewEv['page_visible'], true);

        final relCode = await client.releaseOnNoRender(decision, reason: 'asset_load_error');
        expect(relCode, 200);
        expect(mock.requests[3].path, '/v1/reservations/release');
        expect(mock.requests[3].body['reason'], 'asset_load_error');

        final clickCode = await client.trackClick(decision, timeToClickMs: 310, visibleRatioBps: 8000);
        expect(clickCode, 200);
        final fbCode = await client.reportAdFeedback(decision: decision, reasonCode: 'misleading', action: 'report');
        expect(fbCode, 200);
        final cmpCode = await client.submitCmpReceipt(siteId: 'site_1', consentMode: 'tcf_v2', region: 'GDPR', gdprApplies: true);
        expect(cmpCode, 200);

        final vast = client.buildVastUri(siteId: 'site_1', zoneId: 'zone_1', placement: 'rewarded');
        expect(vast.path, '/v1/vast');
        expect(vast.queryParameters['placement'], 'rewarded');

        final proof = client.parseProof('https://ads.example/v1/imp?rid=r1&exp=99&sig=s1');
        expect(proof['rid'], 'r1');
        expect(proof['exp'], '99');
        expect(proof['sig'], 's1');

        expect(
          client.resolveSafeLanding({
            'deepLinkUrl': 'javascript:alert(1)',
            'landingUrl': 'https://safe.example/ok',
          })?.toString(),
          'https://safe.example/ok',
        );
        expect(
          client.resolveSafeLanding({
            'deepLinkUrl': 'vbscript:bad',
            'landingUrl': 'data:text/html,bad',
          }),
          isNull,
        );
      } finally {
        await mock.server.close(force: true);
      }

      final noFill = await _startMockServer(adStatus: 204);
      try {
        final client = AdsosClient(endpoint: noFill.endpoint);
        final res = await client.requestAd(
          siteId: 's',
          zoneId: 'z',
          deviceType: 'mobile',
          consent: client.consent('NONE'),
        );
        expect(res, isNull);
      } finally {
        await noFill.server.close(force: true);
      }

      // Proxy path prefix preservation (e.g. /wp-json/adsos4/v1/proxy)
      final proxyMock = await _startMockServer();
      try {
        final proxyBase = proxyMock.endpoint.replace(path: '/wp-json/adsos4/v1/proxy');
        final proxyClient = AdsosClient(endpoint: proxyBase);
        final dec = await proxyClient.requestAd(
          siteId: 's_px',
          zoneId: 'z_px',
          deviceType: 'mobile',
          consent: proxyClient.consent('NONE'),
        );
        expect(dec, isNotNull);
        expect(proxyMock.requests.last.path, '/wp-json/adsos4/v1/proxy/v1/ad/request');
        await proxyClient.trackImpression(dec!, rendered: true);
        expect(proxyMock.requests.last.path, '/wp-json/adsos4/v1/proxy/v1/events/batch');
        await proxyClient.reportAdFeedback(decision: dec, reasonCode: 'misleading', action: 'report');
        expect(proxyMock.requests.last.path, '/wp-json/adsos4/v1/proxy/v1/public/ad-feedback');
        await proxyClient.submitCmpReceipt(siteId: 's_px', consentMode: 'custom');
        expect(proxyMock.requests.last.path, '/wp-json/adsos4/v1/proxy/v1/public/cmp/receipt');
        await proxyClient.releaseOnNoRender(dec, reason: 'test_release');
        expect(proxyMock.requests.last.path, '/wp-json/adsos4/v1/proxy/v1/reservations/release');
        final vastUri = proxyClient.buildVastUri(siteId: 's_px', zoneId: 'z_px');
        expect(vastUri.path, '/wp-json/adsos4/v1/proxy/v1/vast');
      } finally {
        await proxyMock.server.close(force: true);
      }
    }, _DirectHttpOverrides());
  });

  testWidgets('AdsosBanner renders text creative, tracks impression, and handles tap', (WidgetTester tester) async {
    await tester.runAsync(() async {
      await HttpOverrides.runWithHttpOverrides(() async {
        final mock = await _startMockServer(title: 'Sponsored Widget Ad');
        try {
          final client = AdsosClient(endpoint: mock.endpoint);
          Uri? opened;
          Map<String, dynamic>? filled;

          await tester.pumpWidget(
            Directionality(
              textDirection: TextDirection.ltr,
              child: AdsosBanner(
                client: client,
                siteId: 's1',
                zoneId: 'z1',
                consent: client.consent('NONE'),
                onFilled: (d) => filled = d,
                onOpenLanding: (u) => opened = u,
              ),
            ),
          );

          for (var i = 0; i < 20 && filled == null; i++) {
            await Future<void>.delayed(const Duration(milliseconds: 25));
          }
          await tester.pump();
          await tester.pump();

          expect(filled, isNotNull);
          expect(find.text('Sponsored Widget Ad'), findsOneWidget);

          await tester.tap(find.text('Sponsored Widget Ad'));
          await tester.pump();
          expect(opened?.toString(), 'https://advertiser.example/landing');

          await Future<void>.delayed(const Duration(milliseconds: 50));
          expect(mock.requests.any((r) => r.path == '/v1/events/batch'), isTrue);
        } finally {
          await mock.server.close(force: true);
        }
      }, _DirectHttpOverrides());
    });
  });

  test('AdsosStyleTokens parses L1/L2 tokens and rejects CSS injection', () {
    final tokens = AdsosStyleTokens.parse(<String, dynamic>{
      'schema_version': 'adsos.ad-style/v1',
      'style_id': 'flt_editorial',
      'version': '1.1.0',
      'level': 'L2',
      'tokens': <String, dynamic>{
        'dark_mode': true,
        'bg_color': '#111',
        'cta_bg': '#2563eb; background:url(javascript:alert(1))',
        'accent_color': '#10b981',
        'border_radius': '14px',
        'padding': '16px',
        'countdown_seconds': 6,
      },
      'layout': <String, dynamic>{
        'direction': 'row',
        'gap': '10px',
        'blocks': <String>['title', 'media', 'evil_block', 'cta', 'title'],
      },
    });

    expect(tokens.schemaVersion, 'adsos.ad-style/v1');
    expect(tokens.level, 'L2');
    expect(tokens.darkMode, isTrue);
    expect(tokens.bgColor, '#111111');
    expect(tokens.bgColorArgb, 0xFF111111);
    expect(tokens.ctaBgColor, '#10B981');
    expect(tokens.cornerRadius, 14.0);
    expect(tokens.padding, 16.0);
    expect(tokens.countdownSeconds, 6);
    expect(tokens.layout.direction, 'row');
    expect(tokens.layout.sanitizedBlockOrder(), const <String>['title', 'media', 'cta']);
    expect(AdsosStyleTokens.sanitizeTokenValue('expression(alert(1))'), isNull);
    expect(AdsosStyleTokens.sanitizeTokenValue('url(https://evil.example)'), isNull);
  });

  testWidgets('AdsosBanner commercial pill keeps 320x50 geometry, opens feedback overlay, and exposes 44x44 close', (WidgetTester tester) async {
    final client = AdsosClient(endpoint: Uri.parse('http://127.0.0.1:9'));
    String? feedbackReason;
    final preset = <String, dynamic>{
      'requestId': 'flt_banner_ui',
      'campaignId': 'cmp_ui',
      'creativeId': 'cre_ui',
      'title': 'Cloud Workspace Pro',
      'cta': 'Try Free',
      'landingUrl': 'https://advertiser.example/cloud',
      'trackers': const <String, String>{
        'impression': 'http://127.0.0.1:9/v1/imp?rid=flt_banner_ui&exp=1999999999&sig=s1',
        'viewability': 'http://127.0.0.1:9/v1/view?rid=flt_banner_ui&exp=1999999999&sig=s2',
        'click': 'http://127.0.0.1:9/v1/click?rid=flt_banner_ui&exp=1999999999&sig=s3',
      },
      'compliance': const <String, dynamic>{
        'ad_label_required': true,
        'ad_label_text': 'Ad',
        'one_click_close_required': true,
        'why_this_ad_required': true,
        'why_this_ad_url': 'https://dsa.adsos.example/why',
        'do_not_sell_link': true,
      },
    };

    await tester.pumpWidget(
      Directionality(
        textDirection: TextDirection.ltr,
        child: Center(
          child: AdsosBanner(
            client: client,
            siteId: 's1',
            zoneId: 'z1',
            consent: client.consent('NONE'),
            initialDecision: preset,
            onReportFeedback: (_, String reason, __) => feedbackReason = reason,
          ),
        ),
      ),
    );
    await tester.pump();

    expect(tester.getSize(find.byType(AdsosBanner)), const Size(320, 50));
    expect(find.byKey(const Key('adsos_banner_pill')), findsOneWidget);
    final closeSize = tester.getSize(find.byKey(const Key('adsos_banner_close')));
    expect(closeSize.width, greaterThanOrEqualTo(44));
    expect(closeSize.height, greaterThanOrEqualTo(44));

    await tester.tap(find.byKey(const Key('adsos_banner_pill')));
    await tester.pump();
    expect(find.byKey(const Key('adsos_banner_feedback_overlay')), findsOneWidget);

    await tester.tap(find.byKey(const Key('adsos_banner_mute_btn')));
    await tester.pump();
    expect(feedbackReason, 'not_interested');
    expect(find.text('Ad closed · Feedback received ✓'), findsOneWidget);
  });

  testWidgets('AdsosNativeAd renders narrow and wide layouts with L1/L2 tokens and zero overflow', (WidgetTester tester) async {
    final client = AdsosClient(endpoint: Uri.parse('http://127.0.0.1:9'));
    Uri? opened;
    final preset = <String, dynamic>{
      'requestId': 'flt_native_ui',
      'campaignId': 'cmp_nat',
      'creativeId': 'cre_nat',
      'sponsor': 'Aurora Audio',
      'title': 'Studio Wireless Headphones',
      'body': 'Adaptive noise cancellation with crisp spatial sound.',
      'cta': 'Shop Now',
      'landingUrl': 'https://advertiser.example/headphones',
      'trackers': const <String, String>{
        'impression': 'http://127.0.0.1:9/v1/imp?rid=flt_native_ui&exp=1999999999&sig=s1',
        'viewability': 'http://127.0.0.1:9/v1/view?rid=flt_native_ui&exp=1999999999&sig=s2',
        'click': 'http://127.0.0.1:9/v1/click?rid=flt_native_ui&exp=1999999999&sig=s3',
      },
      'compliance': const <String, dynamic>{
        'ad_label_required': true,
        'ad_label_text': 'Sponsored',
        'one_click_close_required': true,
      },
      'style': const <String, dynamic>{
        'schema_version': 'adsos.ad-style/v1',
        'level': 'L2',
        'tokens': <String, dynamic>{
          'dark_mode': true,
          'bg_color': '#0F172A',
          'text_color': '#F8FAFC',
          'cta_bg': '#2563EB',
          'border_radius': '14px',
        },
      },
    };

    // Narrow (<480px) card
    await tester.pumpWidget(
      Directionality(
        textDirection: TextDirection.ltr,
        child: Center(
          child: SizedBox(
            width: 360,
            child: AdsosNativeAd(
              client: client,
              siteId: 's1',
              zoneId: 'z1',
              consent: client.consent('NONE'),
              initialDecision: preset,
              onOpenLanding: (Uri u) => opened = u,
            ),
          ),
        ),
      ),
    );
    await tester.pump();
    expect(find.byKey(const Key('adsos_native_narrow_col')), findsOneWidget);
    expect(find.text('Studio Wireless Headphones'), findsOneWidget);
    await tester.tap(find.byKey(const Key('adsos_native_cta')));
    await tester.pump();
    expect(opened?.toString(), 'https://advertiser.example/headphones');

    // Wide (>=480px) card
    await tester.pumpWidget(
      Directionality(
        textDirection: TextDirection.ltr,
        child: Center(
          child: SizedBox(
            width: 560,
            child: AdsosNativeAd(
              client: client,
              siteId: 's1',
              zoneId: 'z1',
              consent: client.consent('NONE'),
              initialDecision: preset,
            ),
          ),
        ),
      ),
    );
    await tester.pump();
    expect(find.byKey(const Key('adsos_native_wide_row')), findsOneWidget);
    final closeSize = tester.getSize(find.byKey(const Key('adsos_native_close')));
    expect(closeSize.width, greaterThanOrEqualTo(44));
    expect(closeSize.height, greaterThanOrEqualTo(44));
  });

  testWidgets('AdsosInterstitialAd locks close during countdown then unlocks 44x44 close and End-Card', (WidgetTester tester) async {
    final client = AdsosClient(endpoint: Uri.parse('http://127.0.0.1:9'));
    var dismissed = 0;
    final decision = <String, dynamic>{
      'requestId': 'flt_inter_1',
      'campaignId': 'cmp_inter',
      'creativeId': 'cre_inter',
      'sponsor': 'Nimbus Cloud',
      'title': 'Launch Week Offer',
      'body': 'Save 30% on team plans.',
      'cta': 'Claim Offer',
      'landingUrl': 'https://advertiser.example/inter',
      'trackers': const <String, String>{
        'impression': 'http://127.0.0.1:9/v1/imp?rid=flt_inter_1&exp=1999999999&sig=s1',
        'viewability': 'http://127.0.0.1:9/v1/view?rid=flt_inter_1&exp=1999999999&sig=s2',
        'click': 'http://127.0.0.1:9/v1/click?rid=flt_inter_1&exp=1999999999&sig=s3',
      },
    };

    await tester.pumpWidget(
      Directionality(
        textDirection: TextDirection.ltr,
        child: Stack(
          children: [
            AdsosInterstitialAd(
              client: client,
              decision: decision,
              countdownSeconds: 2,
              onDismissed: () => dismissed += 1,
            ),
          ],
        ),
      ),
    );
    await tester.pump();

    expect(find.text('2s'), findsOneWidget);
    final closeSize = tester.getSize(find.byKey(const Key('adsos_interstitial_close')));
    expect(closeSize.width, greaterThanOrEqualTo(44));
    expect(closeSize.height, greaterThanOrEqualTo(44));

    // Tap before countdown expires must NOT dismiss.
    await tester.tap(find.byKey(const Key('adsos_interstitial_close')));
    await tester.pump();
    expect(dismissed, 0);

    // Advance 2 seconds to unlock close and show End-Card.
    await tester.pump(const Duration(seconds: 2));
    expect(find.byKey(const Key('adsos_interstitial_endcard')), findsOneWidget);
    expect(find.text('×'), findsOneWidget);

    await tester.tap(find.byKey(const Key('adsos_interstitial_close')));
    await tester.pump();
    expect(dismissed, 1);
  });

  testWidgets('AdsosRewardedAd transitions reward capsule, toggles mute, and fires reward exactly once', (WidgetTester tester) async {
    final client = AdsosClient(endpoint: Uri.parse('http://127.0.0.1:9'));
    final earned = <AdsosRewardItem>[];
    final decision = <String, dynamic>{
      'requestId': 'flt_rew_1',
      'campaignId': 'cmp_rew',
      'creativeId': 'cre_rew',
      'sponsor': 'Quest Studio',
      'title': 'Epic Quest Rewards',
      'body': 'Claim your bonus chest now.',
      'cta': 'Install Game',
      'landingUrl': 'https://advertiser.example/quest',
      'trackers': const <String, String>{
        'impression': 'http://127.0.0.1:9/v1/imp?rid=flt_rew_1&exp=1999999999&sig=s1',
        'viewability': 'http://127.0.0.1:9/v1/view?rid=flt_rew_1&exp=1999999999&sig=s2',
        'click': 'http://127.0.0.1:9/v1/click?rid=flt_rew_1&exp=1999999999&sig=s3',
      },
    };

    await tester.pumpWidget(
      Directionality(
        textDirection: TextDirection.ltr,
        child: Stack(
          children: [
            AdsosRewardedAd(
              client: client,
              decision: decision,
              durationSeconds: 2,
              verifyRewardWithServer: false,
              rewardItem: const AdsosRewardItem(type: 'gems', amount: 50),
              onUserEarnedReward: earned.add,
            ),
          ],
        ),
      ),
    );
    await tester.pump();

    expect(find.text('Watch 2s for Reward'), findsOneWidget);
    final muteSize = tester.getSize(find.byKey(const Key('adsos_rewarded_mute')));
    final closeSize = tester.getSize(find.byKey(const Key('adsos_rewarded_close')));
    expect(muteSize.width, greaterThanOrEqualTo(44));
    expect(closeSize.width, greaterThanOrEqualTo(44));

    await tester.tap(find.byKey(const Key('adsos_rewarded_mute')));
    await tester.pump();
    expect(find.text('Audio muted'), findsOneWidget);

    await tester.pump(const Duration(seconds: 2));
    expect(find.text('Reward Unlocked ✓'), findsOneWidget);
    expect(find.byKey(const Key('adsos_rewarded_endcard')), findsOneWidget);
    expect(earned, const <AdsosRewardItem>[AdsosRewardItem(type: 'gems', amount: 50)]);

    // Extra ticks must never duplicate reward callback.
    await tester.pump(const Duration(seconds: 3));
    expect(earned.length, 1);
  });

  testWidgets('Wave 2 zoneControls, rewardPolicy, promoCode, products, and hideAfterClickSec work across Flutter widgets', (WidgetTester tester) async {
    final client = AdsosClient(endpoint: Uri.parse('http://127.0.0.1:9'));
    final decision = <String, dynamic>{
      'requestId': 'flt_w2_1',
      'campaignId': 'cmp_w2',
      'creativeId': 'cre_w2',
      'sponsor': 'Emerald Co',
      'title': 'Custom Theme Deal',
      'body': 'Harmonized with publisher green accent.',
      'cta': 'Shop Now',
      'landingUrl': 'https://advertiser.example/emerald',
      'promoCode': 'SAVE20',
      'hideAfterClickSec': 30,
      'zoneControls': const <String, dynamic>{
        'themeMode': 'custom',
        'bgColor': '#0B1120',
        'textColor': '#F8FAFC',
        'accentColor': '#059669',
        'borderRadiusPx': 16,
        'fontFamily': 'Inter, sans-serif',
        'closeable': true,
        'closeDelaySec': 2,
        'videoStartMuted': true,
        'appNativeRequireViewport1px': true,
      },
      'rewardPolicy': const <String, dynamic>{
        'rewardItem': 'Gems',
        'rewardAmount': 500,
        'verifyMode': 's2s',
      },
      'products': const <Map<String, dynamic>>[
        <String, dynamic>{'skuId': 'sku_1', 'title': 'Pro Mic', 'price': '\$99', 'discountText': '-20%'},
      ],
      'trackers': const <String, String>{
        'impression': 'http://127.0.0.1:9/v1/imp?rid=flt_w2_1&exp=1999999999&sig=s1',
        'viewability': 'http://127.0.0.1:9/v1/view?rid=flt_w2_1&exp=1999999999&sig=s2',
        'click': 'http://127.0.0.1:9/v1/click?rid=flt_w2_1&exp=1999999999&sig=s3',
      },
    };

    final resolved = AdsosStyleTokens.resolveForDecision(decision);
    expect(resolved.accentColor, '#059669');
    expect(resolved.ctaBgColor, '#059669');
    expect(resolved.cornerRadius, 16.0);
    expect(resolved.countdownSeconds, 2);

    // Native renders promoCode + products and hides on click via hideAfterClickSec.
    await tester.pumpWidget(
      Directionality(
        textDirection: TextDirection.ltr,
        child: Center(
          child: SizedBox(
            width: 360,
            child: AdsosNativeAd(
              client: client,
              siteId: 's1',
              zoneId: 'z1',
              consent: client.consent('NONE'),
              initialDecision: decision,
            ),
          ),
        ),
      ),
    );
    await tester.pump();
    expect(find.byKey(const Key('adsos_native_promo')), findsOneWidget);
    expect(find.text('Code: SAVE20'), findsOneWidget);
    expect(find.byKey(const Key('adsos_native_products')), findsOneWidget);
    await tester.tap(find.byKey(const Key('adsos_native_cta')));
    await tester.pump();
    expect(find.byKey(const Key('adsos_native_cta')), findsNothing);

    // Rewarded honors videoStartMuted=true, rewardPolicy (+500 Gems), and promoCode.
    expect(AdsosRewardedAd(client: client, decision: decision).verifyRewardWithServer, isTrue);
    final earned = <AdsosRewardItem>[];
    await tester.pumpWidget(
      Directionality(
        textDirection: TextDirection.ltr,
        child: Stack(
          children: [
            AdsosRewardedAd(
              client: client,
              decision: decision,
              durationSeconds: 1,
              verifyRewardWithServer: false,
              onUserEarnedReward: earned.add,
            ),
          ],
        ),
      ),
    );
    await tester.pump();
    expect(find.text('Audio muted'), findsOneWidget);
    expect(find.text('Watch 1s for +500 Gems'), findsOneWidget);
    await tester.pump(const Duration(seconds: 1));
    expect(find.text('+500 Gems Unlocked ✓'), findsOneWidget);
    expect(find.byKey(const Key('adsos_rewarded_promo')), findsOneWidget);
    expect(earned, const <AdsosRewardItem>[AdsosRewardItem(type: 'Gems', amount: 500)]);
  });

  test('AdsosSecurityBridge bridges native integrity, attestation, manifest canonicalization, and encrypted transport', () async {
    final calls = <String>[];
    final bridge = AdsosSecurityBridge(
      invoker: (String method, [dynamic args]) async {
        calls.add(method);
        switch (method) {
          case 'collectMobileSignals':
            return <String, dynamic>{
              'is_emulator': false,
              'is_rooted': false,
              'hook_detected': false,
              'sensor_count': 12,
              'platform': 'android',
              'app_bundle_id': 'com.example.flutter.app',
            };
          case 'verifyKeyManifest':
            final m = args as Map<String, dynamic>;
            return (m['canonical_manifest'] as String).startsWith('adsos-enc-manifest-v1\n1\nak_2026_12_vec1\noptional\n');
          case 'sealRequestEnvelope':
            final m = args as Map<String, dynamic>;
            return <String, dynamic>{
              'session_id': 'sess_flt_1',
              'envelope': <String, dynamic>{
                'v': 1,
                'alg': AdsosSecurityBridge.algP256,
                'kid': m['kid'],
                'brand_id': m['brand_id'],
                'app_id': m['app_id'],
                'zone_id': m['zone_id'],
                'sdk_ver': m['sdk_ver'],
                'ts_ms': m['ts_ms'],
                'nonce': 'ABEiM0RVZneImaq7zN3u_w',
                'epk': 'BOldH-Esbs6Fu3HdQsS4aYVkmVt0OeX3tRNCyVe7vBTpNK7J0Ica1xQN-JimS-VgjEsAX6-bVHdbNOmnV1VoxtU',
                'ct': base64Url.encode(utf8.encode(m['plaintext'] as String)),
              },
            };
          case 'openResponseEnvelope':
            final m = args as Map<String, dynamic>;
            final env = m['envelope'] as Map<String, dynamic>;
            return utf8.decode(base64Url.decode(env['ct'] as String));
          case 'requestAttestation':
            return <String, dynamic>{'kind': 'play_integrity', 'token': 'example_pi_native_tok_1'};
          default:
            return null;
        }
      },
    );

    const cfgObj = AdsosAppCryptoConfig(
      version: 1,
      activeKid: 'ak_2026_12_vec1',
      keys: <AdsosAppCryptoKey>[
        AdsosAppCryptoKey(
          kid: 'ak_2026_12_vec1',
          alg: AdsosSecurityBridge.algP256,
          pub: 'BCOTDVVR7h2evif0ZW73xdbjfG42rEYiAjs1h4sYmWrsdCqrMvJ7Pa3GlsWY1BLSUnC2Js-WHVcZ3Kg2uGmJHCQ',
          expiresAt: '2027-01-30T00:00:00Z',
        ),
      ],
      manifestSigAlg: 'ed25519',
      manifestSigKid: 'mk_root_vec1',
      manifestSig: '833112bc0141887072a3edd4b9efb247793636583990d6e70801bb819f4cab6d7a55a16004a5917479e6b2a52a4af60faea0e85f4d8e04a1b32f17ce11d31c0e',
      mode: 'optional',
    );
    expect(
      AdsosSecurityBridge.buildCanonicalManifestString(cfgObj),
      'adsos-enc-manifest-v1\n1\nak_2026_12_vec1\noptional\nak_2026_12_vec1|P256-HKDF-SHA256-AES256GCM|BCOTDVVR7h2evif0ZW73xdbjfG42rEYiAjs1h4sYmWrsdCqrMvJ7Pa3GlsWY1BLSUnC2Js-WHVcZ3Kg2uGmJHCQ|2027-01-30T00:00:00Z',
    );

    final att = await bridge.requestAttestation(
      platform: 'android',
      publisherId: 'pub_1',
      appId: 'com.example.flutter.app',
      nonce: 'n_1',
    );
    expect(att?['token'], 'example_pi_native_tok_1');

    await HttpOverrides.runWithHttpOverrides(() async {
      var adCalls = 0;
      const serverNow = 1798608000000;
      final srv = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
      srv.listen((HttpRequest req) async {
        final raw = await utf8.decoder.bind(req).join();
        if (req.uri.path == '/v1/sdk/config') {
          req.response.statusCode = 200;
          req.response.headers.contentType = ContentType.json;
          req.response.write(jsonEncode(<String, dynamic>{'ok': true, 'app_crypto': cfgObj.toMap()}));
          await req.response.close();
          return;
        }
        if (req.uri.path == '/v1/ad/request') {
          adCalls++;
          if (adCalls == 1) {
            req.response.statusCode = 401;
            req.response.headers.contentType = ContentType.json;
            req.response.headers.set(AdsosSecurityBridge.headerServerTimeMs, serverNow.toString());
            req.response.write(jsonEncode(<String, dynamic>{'ok': false, 'error': 'app_crypto_clock_skew'}));
            await req.response.close();
            return;
          }
          expect(req.headers.value(HttpHeaders.contentTypeHeader), contains(AdsosSecurityBridge.mediaType));
          final env = jsonDecode(raw) as Map<String, dynamic>;
          final inner = jsonDecode(utf8.decode(base64Url.decode(env['ct'] as String))) as Map<String, dynamic>;
          expect((inner['mobile_signals'] as Map)['sensor_count'], 12);
          final decisionJson = jsonEncode(<String, dynamic>{
            'ok': true,
            'decision': <String, dynamic>{
              'requestId': inner['requestId'],
              'campaignId': 'cmp_flt_enc',
              'creativeId': 'cre_flt_enc',
              'trackers': const <String, String>{
                'impression': 'http://127.0.0.1/v1/imp?rid=1&exp=9&sig=s',
                'viewability': 'http://127.0.0.1/v1/view?rid=1&exp=9&sig=s',
                'click': 'http://127.0.0.1/v1/click?rid=1&exp=9&sig=s',
              },
            },
          });
          req.response.statusCode = 200;
          req.response.headers.set(HttpHeaders.contentTypeHeader, AdsosSecurityBridge.mediaType);
          req.response.write(jsonEncode(<String, dynamic>{
            'v': 1,
            'kid': env['kid'],
            'nonce': env['nonce'],
            'ct': base64Url.encode(utf8.encode(decisionJson)),
          }));
          await req.response.close();
          return;
        }
        req.response.statusCode = 404;
        await req.response.close();
      });

      try {
        final client = AdsosClient(
          endpoint: Uri.parse('http://127.0.0.1:${srv.port}'),
          brandId: 'br_vec_alpha',
          appId: 'com.example.flutter.app',
          pinnedManifestRootPubB64u: '0KPV9MguM83_CjWQJV2vPDtjlzIgzhd9Bid1pMtW5Z0',
          securityBridge: bridge,
          nowMsProvider: () => serverNow - 600000,
        );
        await client.fetchSdkConfig(siteId: 's1', zoneId: 'zn_1');
        expect(client.appCryptoConfig?.activeKid, 'ak_2026_12_vec1');

        final dec = await client.requestAd(
          siteId: 's1',
          zoneId: 'zn_1',
          deviceType: 'mobile',
          consent: client.consent('NONE'),
        );
        expect(dec?['campaignId'], 'cmp_flt_enc');
        expect(adCalls, 2);
        expect(client.clockOffsetMs, 600000);
        expect(calls, containsAll(<String>['verifyKeyManifest', 'collectMobileSignals', 'sealRequestEnvelope', 'openResponseEnvelope']));
      } finally {
        await srv.close(force: true);
      }
    }, _DirectHttpOverrides());
  });
}
