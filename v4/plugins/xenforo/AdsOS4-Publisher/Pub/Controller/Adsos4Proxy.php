<?php
/**
 * AdsOS 4.0 XenForo 2.x Proxy & /ads.txt Controller (MIT License).
 */
declare(strict_types=1);

namespace AdsOS4\Publisher\Pub\Controller;

use XF\Pub\Controller\AbstractController;

class Adsos4Proxy extends AbstractController
{
    public const LICENSE = 'MIT';

    private const ALLOWED_PATHS = [
        '/v1/ad/request'              => 'application/json',
        '/v1/ad/url'                  => 'application/json',
        '/v1/bid'                     => 'application/json',
        '/v1/events'                  => 'application/json',
        '/v1/events/batch'            => 'application/json',
        '/v1/imp'                     => 'application/json',
        '/v1/view'                    => 'application/json',
        '/v1/click'                   => 'application/json',
        '/v1/track/click'             => 'application/json',
        '/v1/sdk/config'              => 'application/json',
        '/sdk/adsos.js'               => 'application/javascript; charset=utf-8',
        '/sdk/adsos-vast.js'          => 'application/javascript; charset=utf-8',
        '/sdk/adsos4-universal.js'    => 'application/javascript; charset=utf-8',
        '/sdk/adsos-rt.js'            => 'application/javascript; charset=utf-8',
        '/sdk/adsos-cmp.js'           => 'application/javascript; charset=utf-8',
        '/sdk/adsos-verify-wrapper.js' => 'application/javascript; charset=utf-8',
        '/v1/vast'                    => 'application/xml; charset=utf-8',
        '/v1/ad/vast'                 => 'application/xml; charset=utf-8',
        '/v1/reservations/release'    => 'application/json',
        '/v1/verification/events'     => 'application/json',
        '/v1/spc'                     => 'application/json',
        '/v1/why-this-ad'             => 'text/html; charset=utf-8',
        '/v1/public/ad-feedback'          => 'application/json',
        '/v1/public/cmp/receipt'          => 'application/json',
        '/v1/public/privacy/visitor-dsar' => 'application/json',
    ];

    public static function bundledConfig(): array
    {
        $file = dirname(__DIR__, 2) . '/adsos4-config.json';
        if (!is_file($file)) {
            return [];
        }
        $parsed = json_decode((string) file_get_contents($file), true);
        return is_array($parsed) ? $parsed : [];
    }

    public static function getSettings(): array
    {
        $opts = \XF::options();
        $bundled = self::bundledConfig();
        $configuredKey = (string) ($opts->adsos4_proxy_secret ?? '');
        $signingKey = $configuredKey !== '' ? $configuredKey : (string) ($bundled['proxy_secret'] ?? '');
        $brandId = (string) ($opts->adsos4_brand_id ?? '');
        if ($brandId === '' && isset($bundled['brand_id'])) {
            $brandId = (string) $bundled['brand_id'];
        }
        $siteId = (string) ($opts->adsos4_site_id ?? '');
        if ($siteId === '' && isset($bundled['site_id'])) {
            $siteId = (string) $bundled['site_id'];
        }
        $defaultZone = (string) ($opts->adsos4_default_zone_id ?? ($opts->adsos4_zone_id ?? ''));
        if ($defaultZone === '') {
            $defaultZone = (string) ($bundled['default_zone_id'] ?? ($bundled['zone_id'] ?? ''));
        }
        $displayOrigin = rtrim((string) ($opts->adsos4_display_origin ?? ''), '/');
        if ($displayOrigin === '') {
            $displayOrigin = rtrim((string) ($bundled['display_origin'] ?? ($bundled['sdk_origin'] ?? ($bundled['cdn_origin'] ?? ''))), '/');
        }
        $sdkOrigin = rtrim((string) (($opts->adsos4_sdk_origin ?? '') ?: ($bundled['sdk_origin'] ?? ($bundled['cdn_origin'] ?? ''))), '/');
        $cdnOrigin = rtrim((string) ($bundled['cdn_origin'] ?? ''), '/');
        $sdkUrl = trim((string) (($opts->adsos4_sdk_url ?? '') ?: ($bundled['sdk_url'] ?? '')));
        $universalSdkUrl = trim((string) (($opts->adsos4_universal_sdk_url ?? '') ?: ($bundled['universal_sdk_url'] ?? '')));
        $sriSha384 = trim((string) (($opts->adsos4_sri_sha384 ?? '') ?: ($bundled['sri_sha384'] ?? '')));
        $universalSriSha384 = trim((string) (($opts->adsos4_universal_sri_sha384 ?? '') ?: ($bundled['universal_sri_sha384'] ?? '')));
        $pubApiOrigin = rtrim((string) ($opts->adsos4_publisher_api_origin ?? ''), '/');
        if ($pubApiOrigin === '') {
            $pubApiOrigin = rtrim((string) ($bundled['publisher_api_origin'] ?? ''), '/');
        }
        $locale = (string) ($opts->adsos4_locale ?? 'auto');
        if (($locale === '' || $locale === 'auto') && !empty($bundled['locale'])) {
            $locale = (string) $bundled['locale'];
        }
        return [
            'brand_id'             => $brandId,
            'proxy_secret'         => $signingKey,
            'site_id'              => $siteId,
            'default_zone_id'      => $defaultZone,
            'display_origin'       => $displayOrigin,
            'sdk_origin'           => $sdkOrigin,
            'cdn_origin'           => $cdnOrigin,
            'sdk_url'              => $sdkUrl,
            'universal_sdk_url'    => $universalSdkUrl,
            'sri_sha384'           => $sriSha384,
            'universal_sri_sha384' => $universalSriSha384,
            'publisher_api_origin' => $pubApiOrigin,
            'locale'               => $locale,
            'cmp_enabled'          => (bool) ($opts->adsos4_cmp_enabled ?? true),
            'cmp_mode'             => (string) ($opts->adsos4_cmp_mode ?? ($bundled['cmp_mode'] ?? 'auto')),
            'format'               => (string) ($opts->adsos4_format ?? 'banner'),
            'anti_adblock_proxy'   => (bool) ($opts->adsos4_anti_adblock_proxy ?? true),
        ];
    }

    public static function resolveScriptTagAttributes(array $cfg): array
    {
        $origin = rtrim((string) ($cfg['display_origin'] ?? ''), '/');
        $scriptOrigin = trim((string) ($cfg['sdk_origin'] ?? '')) !== ''
            ? rtrim((string) $cfg['sdk_origin'], '/')
            : (trim((string) ($cfg['cdn_origin'] ?? '')) !== '' ? rtrim((string) $cfg['cdn_origin'], '/') : $origin);
        $uniUrl = trim((string) ($cfg['universal_sdk_url'] ?? ''));
        $sdkUrl = trim((string) ($cfg['sdk_url'] ?? ''));
        $resolvedUrl = $uniUrl !== '' ? $uniUrl : $sdkUrl;
        $resolvedSri = $uniUrl !== ''
            ? (trim((string) ($cfg['universal_sri_sha384'] ?? '')) !== '' ? trim((string) $cfg['universal_sri_sha384']) : trim((string) ($cfg['sri_sha384'] ?? '')))
            : (trim((string) ($cfg['sri_sha384'] ?? '')) !== '' ? trim((string) $cfg['sri_sha384']) : trim((string) ($cfg['universal_sri_sha384'] ?? '')));
        $sdkPath = '/sdk/adsos4-universal.js';
        if ($resolvedUrl !== '') {
            $parsedPath = (string) parse_url($resolvedUrl, PHP_URL_PATH);
            if ($parsedPath !== '' && str_starts_with($parsedPath, '/sdk/') && !str_contains($parsedPath, '..')) {
                $sdkPath = $parsedPath;
            }
        }
        $useProxy = !empty($cfg['anti_adblock_proxy']);
        $src = $useProxy ? ('/adsos4/proxy?path=' . rawurlencode($sdkPath)) : ($resolvedUrl !== '' ? $resolvedUrl : ($scriptOrigin . '/sdk/adsos4-universal.js'));
        $attrs = ['src' => $src];
        if ($resolvedSri !== '') {
            $attrs['integrity'] = $resolvedSri;
            $attrs['crossorigin'] = 'anonymous';
        }
        return $attrs;
    }

    private static function resolveAllowedContentType(string $path): ?string
    {
        if (isset(self::ALLOWED_PATHS[$path])) {
            return self::ALLOWED_PATHS[$path];
        }
        if (str_contains($path, '//')) {
            return null;
        }
        if (preg_match('#^/sdk/v[0-9A-Za-z._-]{1,32}/[A-Za-z0-9._-]+\.(js|mjs|json|css|map)$#', $path, $m) ||
            preg_match('#^/sdk/custom/[0-9a-f]{64}/[A-Za-z0-9._/-]+\.(js|mjs|json|css|map)$#', $path, $m)) {
            $ext = strtolower($m[1]);
            if ($ext === 'css') return 'text/css; charset=utf-8';
            if ($ext === 'json' || $ext === 'map') return 'application/json';
            return 'application/javascript; charset=utf-8';
        }
        return null;
    }

    public function actionProxy()
    {
        $cfg = self::getSettings();
        $method = strtoupper((string) $this->request->getRequestMethod());
        if (!\in_array($method, ['GET', 'POST', 'OPTIONS'], true)) {
            return $this->error('method_not_allowed', 405);
        }
        $rawPath = trim((string) $this->filter('path', 'str'));
        if ($rawPath === '' && isset($_SERVER['REQUEST_URI'])) {
            $reqPath = (string) strtok((string) $_SERVER['REQUEST_URI'], '?');
            $pos = strpos($reqPath, '/adsos4/proxy/');
            if ($pos !== false) {
                $rawPath = '/' . ltrim(substr($reqPath, $pos + strlen('/adsos4/proxy/')), '/');
            }
        }
        $qPos = strpos($rawPath, '?');
        $pathOnly = $qPos === false ? $rawPath : substr($rawPath, 0, $qPos);
        if ($qPos === false) {
            $qs = $_GET;
            unset($qs['path']);
            foreach (array_keys($qs) as $k) {
                if (str_starts_with((string) $k, 'adsos4/')) {
                    unset($qs[$k]);
                }
            }
            $query = http_build_query($qs);
        } else {
            $query = substr($rawPath, $qPos + 1);
        }
        if (str_contains($pathOnly, '..')) {
            return $this->error('forbidden_proxy_path', 403);
        }
        $path = '/' . ltrim($pathOnly, '/');
        $defaultCt = self::resolveAllowedContentType($path);
        if (empty($cfg['anti_adblock_proxy']) || $cfg['display_origin'] === '' || $defaultCt === null) {
            return $this->error('forbidden_proxy_path', 403);
        }
        if ($method === 'OPTIONS') {
            return $this->view('', '', ['body' => '', 'status' => 204]);
        }
        $requestUri = $path . ($query !== '' ? '?' . $query : '');
        $fwdFor = trim((string) ($_SERVER['REMOTE_ADDR'] ?? $this->request->getIp() ?? ''));
        $fwdUA = substr(trim((string) ($_SERVER['HTTP_USER_AGENT'] ?? '')), 0, 512);
        $siteId = trim($cfg['site_id']);
        $ts = (string) time();

        $headers = [
            'Accept'                  => '*/*',
            'X-AdsOS-Proxy-Site-ID'   => $siteId,
            'X-AdsOS-Proxy-Timestamp' => $ts,
        ];
        if ($method === 'POST') {
            $headers['Content-Type'] = 'application/json';
            $headers['Accept'] = 'application/json';
        }
        if ($cfg['brand_id'] !== '') {
            $headers['X-AdsOS-Brand-ID'] = $cfg['brand_id'];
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

        $client = \XF::app()->http()->client();
        $resp = $client->request($method, $cfg['display_origin'] . $requestUri, [
            'verify' => true,
            'timeout' => 5.0,
            'headers' => $headers,
            'body' => $method === 'POST' ? $this->request->getInputRaw() : null,
        ]);
        return $this->view('', '', [
            'body' => (string) $resp->getBody(),
            'status' => $resp->getStatusCode(),
            'content_type' => $resp->getHeaderLine('Content-Type') ?: $defaultCt,
        ]);
    }

    public function actionAdsTxt()
    {
        $cfg = self::getSettings();
        $pubApi = $cfg['publisher_api_origin'] !== '' ? $cfg['publisher_api_origin'] : $cfg['display_origin'];
        if ($pubApi === '' || $cfg['site_id'] === '') {
            return $this->message('');
        }
        $headers = ['Accept' => 'text/plain'];
        if ($cfg['brand_id'] !== '') {
            $headers['X-AdsOS-Brand-ID'] = $cfg['brand_id'];
        }
        $candidates = [
            $pubApi . '/v1/public/ads.txt?site_id=' . rawurlencode($cfg['site_id']),
            $pubApi . '/v1/sites/' . rawurlencode($cfg['site_id']) . '/ads-txt',
        ];
        foreach ($candidates as $url) {
            try {
                $resp = \XF::app()->http()->client()->get($url, [
                    'verify' => true,
                    'timeout' => 5.0,
                    'headers' => $headers,
                ]);
                $body = (string) $resp->getBody();
                if ($resp->getStatusCode() === 200 && trim($body) !== '') {
                    return $this->message($body);
                }
            } catch (\Throwable $e) {
                continue;
            }
        }
        return $this->message('');
    }
}
