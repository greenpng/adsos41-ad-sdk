<?php
/**
 * Strict-TLS First-Party Proxy & /ads.txt Controller for Drupal (MIT License).
 */
declare(strict_types=1);

namespace Drupal\adsos4_publisher\Controller;

use Drupal\Core\Controller\ControllerBase;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;

class Adsos4ProxyController extends ControllerBase {
  public const LICENSE = 'MIT';

  private const ALLOWED_PATHS = [
    '/v1/ad/request' => 'application/json',
    '/v1/ad/url' => 'application/json',
    '/v1/bid' => 'application/json',
    '/v1/events' => 'application/json',
    '/v1/events/batch' => 'application/json',
    '/v1/imp' => 'application/json',
    '/v1/view' => 'application/json',
    '/v1/click' => 'application/json',
    '/v1/track/click' => 'application/json',
    '/v1/sdk/config' => 'application/json',
    '/sdk/adsos.js' => 'application/javascript; charset=utf-8',
    '/sdk/adsos-vast.js' => 'application/javascript; charset=utf-8',
    '/sdk/adsos4-universal.js' => 'application/javascript; charset=utf-8',
    '/sdk/adsos-rt.js' => 'application/javascript; charset=utf-8',
    '/sdk/adsos-cmp.js' => 'application/javascript; charset=utf-8',
    '/sdk/adsos-verify-wrapper.js' => 'application/javascript; charset=utf-8',
    '/v1/vast' => 'application/xml; charset=utf-8',
    '/v1/ad/vast' => 'application/xml; charset=utf-8',
    '/v1/reservations/release' => 'application/json',
    '/v1/verification/events' => 'application/json',
    '/v1/spc' => 'application/json',
    '/v1/why-this-ad' => 'text/html; charset=utf-8',
    '/v1/public/ad-feedback' => 'application/json',
    '/v1/public/cmp/receipt' => 'application/json',
    '/v1/public/privacy/visitor-dsar' => 'application/json',
  ];

  private static function resolveAllowedContentType(string $norm): ?string {
    if (isset(self::ALLOWED_PATHS[$norm])) {
      return self::ALLOWED_PATHS[$norm];
    }
    if (\str_contains($norm, '//')) {
      return NULL;
    }
    if (\preg_match('#^/sdk/v[0-9A-Za-z._-]{1,32}/[A-Za-z0-9._-]+\.(js|mjs|json|css|map)$#', $norm, $m) ||
      \preg_match('#^/sdk/custom/[0-9a-f]{64}/[A-Za-z0-9._/-]+\.(js|mjs|json|css|map)$#', $norm, $m)) {
      $ext = \strtolower($m[1]);
      if ($ext === 'css') return 'text/css; charset=utf-8';
      if ($ext === 'json' || $ext === 'map') return 'application/json';
      return 'application/javascript; charset=utf-8';
    }
    return NULL;
  }

  public function proxy(Request $request, string $path): Response {
    $cfg = \adsos4_publisher_get_settings();
    $origin = $cfg['display_origin'];
    $brandId = trim($cfg['brand_id']);
    $antiAdblock = (bool) $cfg['anti_adblock_proxy'];
    $method = strtoupper($request->getMethod());
    if (!\in_array($method, ['GET', 'POST', 'OPTIONS'], TRUE)) {
      return new Response('{"ok":false,"error":"method_not_allowed"}', 405, ['Content-Type' => 'application/json']);
    }
    if (\str_contains($path, '..')) {
      return new Response('{"ok":false,"error":"forbidden_proxy_path"}', 403, ['Content-Type' => 'application/json']);
    }
    $norm = '/' . ltrim($path, '/');
    $defaultCt = self::resolveAllowedContentType($norm);
    if (!$antiAdblock || $origin === '' || $defaultCt === NULL) {
      return new Response('{"ok":false,"error":"forbidden_proxy_path"}', 403, ['Content-Type' => 'application/json']);
    }
    if ($method === 'OPTIONS') {
      return new Response('', 204);
    }
    $query = (string) ($request->getQueryString() ?? '');
    $requestUri = $norm . ($query !== '' ? '?' . $query : '');
    $fwdFor = trim((string) ($request->server->get('REMOTE_ADDR') ?? $request->getClientIp() ?? ''));
    $fwdUA = substr(trim((string) $request->headers->get('User-Agent', '')), 0, 512);
    $siteId = trim($cfg['site_id']);
    $ts = (string) time();
    $headers = [
      'Accept' => '*/*',
      'X-AdsOS-Proxy-Site-ID' => $siteId,
      'X-AdsOS-Proxy-Timestamp' => $ts,
    ];
    if ($method === 'POST') {
      $headers['Content-Type'] = 'application/json';
      $headers['Accept'] = 'application/json';
    }
    if ($brandId !== '') {
      $headers['X-AdsOS-Brand-ID'] = $brandId;
    }
    if ($fwdFor !== '') {
      $headers['X-AdsOS-Forwarded-For'] = $fwdFor;
    }
    if ($fwdUA !== '') {
      $headers['X-AdsOS-Forwarded-UA'] = $fwdUA;
      $headers['User-Agent'] = $fwdUA;
    }
    if ($fwdFor !== '' && ($signingKey = trim($cfg['proxy_secret'])) !== '') {
      $canonical = $ts . "\n" . $siteId . "\n" . $fwdFor . "\n" . $fwdUA . "\n" . $method . "\n" . $requestUri;
      $headers['X-AdsOS-Proxy-Signature'] = hash_hmac('sha256', $canonical, $signingKey);
    }

    $client = \Drupal::httpClient();
    $resp = $client->request($method, $origin . $requestUri, [
      'verify' => TRUE,
      'timeout' => 5.0,
      'headers' => $headers,
      'body' => $method === 'POST' ? (string) $request->getContent() : NULL,
    ]);
    $ct = $resp->getHeaderLine('Content-Type') ?: $defaultCt;
    return new Response((string) $resp->getBody(), $resp->getStatusCode(), ['Content-Type' => $ct]);
  }

  public function adsTxt(): Response {
    $cfg = \adsos4_publisher_get_settings();
    $pubApi = $cfg['publisher_api_origin'] !== '' ? $cfg['publisher_api_origin'] : $cfg['display_origin'];
    $siteId = $cfg['site_id'];
    if ($pubApi === '' || $siteId === '') {
      return new Response('', 200, ['Content-Type' => 'text/plain; charset=utf-8']);
    }
    $headers = ['Accept' => 'text/plain'];
    if ($cfg['brand_id'] !== '') {
      $headers['X-AdsOS-Brand-ID'] = $cfg['brand_id'];
    }
    $candidates = [
      $pubApi . '/v1/public/ads.txt?site_id=' . rawurlencode($siteId),
      $pubApi . '/v1/sites/' . rawurlencode($siteId) . '/ads-txt',
    ];
    foreach ($candidates as $url) {
      try {
        $resp = \Drupal::httpClient()->request('GET', $url, [
          'verify' => TRUE,
          'timeout' => 5.0,
          'headers' => $headers,
        ]);
        $body = (string) $resp->getBody();
        if ($resp->getStatusCode() === 200 && trim($body) !== '') {
          return new Response($body, 200, ['Content-Type' => 'text/plain; charset=utf-8']);
        }
      } catch (\Throwable $e) {
        continue;
      }
    }
    return new Response('', 200, ['Content-Type' => 'text/plain; charset=utf-8']);
  }
}
