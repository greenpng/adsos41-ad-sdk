import 'dart:convert';
import 'dart:io';

import 'package:adsos_sdk/adsos.dart';
import 'package:adsos_sdk/adsos_banner.dart';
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
}
