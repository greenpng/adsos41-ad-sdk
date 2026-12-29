<?php
/**
 * AdsOS 4 Publisher System Plugin for Joomla 5
 * License: MIT
 */
declare(strict_types=1);

namespace AdsOS4\Plugin\System\Adsos4\Extension;

\defined('_JEXEC') or die;

use Joomla\CMS\Plugin\CMSPlugin;
use Joomla\Http\HttpFactory;

final class Adsos4 extends CMSPlugin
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

    private static function bundledConfig(): array
    {
        $file = dirname(__DIR__, 2) . '/adsos4-config.json';
        if (!is_file($file)) {
            return [];
        }
        $parsed = json_decode((string) file_get_contents($file), true);
        return is_array($parsed) ? $parsed : [];
    }

    public function getSettings(): array
    {
        $bundled     = self::bundledConfig();
        $defaultZone = (string) $this->params->get('default_zone_id', '');
        $zoneId      = (string) $this->params->get('zone_id', '');
        if ($defaultZone === '' && $zoneId === '') {
            $defaultZone = (string) ($bundled['default_zone_id'] ?? ($bundled['zone_id'] ?? ''));
            $zoneId      = (string) ($bundled['zone_id'] ?? $defaultZone);
        }
        $cmpEnabled    = (bool) $this->params->get('cmp_enabled', true);
        $configuredKey = (string) $this->params->get('proxy_secret', '');
        $signingKey    = $configuredKey !== '' ? $configuredKey : (string) ($bundled['proxy_secret'] ?? '');
        $displayOrigin = rtrim((string) $this->params->get('display_origin', ''), '/');
        if ($displayOrigin === '') {
            $displayOrigin = rtrim((string) ($bundled['display_origin'] ?? ($bundled['sdk_origin'] ?? '')), '/');
        }
        $pubApiOrigin = rtrim((string) $this->params->get('publisher_api_origin', ''), '/');
        if ($pubApiOrigin === '') {
            $pubApiOrigin = rtrim((string) ($bundled['publisher_api_origin'] ?? ''), '/');
        }
        $brandId = (string) $this->params->get('brand_id', '');
        if ($brandId === '' && isset($bundled['brand_id'])) {
            $brandId = (string) $bundled['brand_id'];
        }
        $siteId = (string) $this->params->get('site_id', '');
        if ($siteId === '' && isset($bundled['site_id'])) {
            $siteId = (string) $bundled['site_id'];
        }
        $locale = (string) $this->params->get('locale', 'auto');
        if (($locale === '' || $locale === 'auto') && !empty($bundled['locale'])) {
            $locale = (string) $bundled['locale'];
        }
        $sdkOrigin = rtrim((string) ($this->params->get('sdk_origin', '') ?: ($bundled['sdk_origin'] ?? ($bundled['cdn_origin'] ?? ''))), '/');
        $cdnOrigin = rtrim((string) ($this->params->get('cdn_origin', '') ?: ($bundled['cdn_origin'] ?? '')), '/');
        $sdkUrl = trim((string) ($this->params->get('sdk_url', '') ?: ($bundled['sdk_url'] ?? '')));
        $universalSdkUrl = trim((string) ($this->params->get('universal_sdk_url', '') ?: ($bundled['universal_sdk_url'] ?? '')));
        $sriSha384 = trim((string) ($this->params->get('sri_sha384', '') ?: ($bundled['sri_sha384'] ?? '')));
        $universalSriSha384 = trim((string) ($this->params->get('universal_sri_sha384', '') ?: ($bundled['universal_sri_sha384'] ?? '')));
        return [
            'display_origin'       => $displayOrigin,
            'sdk_origin'           => $sdkOrigin,
            'cdn_origin'           => $cdnOrigin,
            'sdk_url'              => $sdkUrl,
            'universal_sdk_url'    => $universalSdkUrl,
            'sri_sha384'           => $sriSha384,
            'universal_sri_sha384' => $universalSriSha384,
            'publisher_api_origin' => $pubApiOrigin,
            'brand_id'             => $brandId,
            'proxy_secret'         => $signingKey,
            'site_id'              => $siteId,
            'default_zone_id'      => $defaultZone !== '' ? $defaultZone : $zoneId,
            'zone_id'              => $zoneId !== '' ? $zoneId : $defaultZone,
            'format'               => (string) $this->params->get('format', 'banner'),
            'slot_positions'       => (string) $this->params->get('slot_positions', 'after_title'),
            'cmp_enabled'          => $cmpEnabled,
            'cmp_mode'             => $cmpEnabled ? (string) $this->params->get('cmp_mode', (string) ($bundled['cmp_mode'] ?? 'auto')) : 'off',
            'anti_adblock_proxy'   => (bool) $this->params->get('anti_adblock_proxy', true),
            'locale'               => $locale,
        ];
    }

    public function onBeforeCompileHead(): void
    {
        $cfg = $this->getSettings();
        if ($cfg['display_origin'] === '' || $cfg['zone_id'] === '') {
            return;
        }
        $doc      = $this->getApplication()->getDocument();
        $proxyEp  = '/index.php?option=com_ajax&plugin=adsos4&group=system&format=raw&path=';
        $endpoint = $cfg['anti_adblock_proxy'] ? $proxyEp : $cfg['display_origin'];
        $scriptOrigin = $cfg['sdk_origin'] !== '' ? $cfg['sdk_origin'] : ($cfg['cdn_origin'] !== '' ? $cfg['cdn_origin'] : $cfg['display_origin']);
        $resolvedUrl  = $cfg['universal_sdk_url'] !== '' ? $cfg['universal_sdk_url'] : $cfg['sdk_url'];
        $resolvedSri  = $cfg['universal_sdk_url'] !== ''
            ? ($cfg['universal_sri_sha384'] !== '' ? $cfg['universal_sri_sha384'] : $cfg['sri_sha384'])
            : ($cfg['sri_sha384'] !== '' ? $cfg['sri_sha384'] : $cfg['universal_sri_sha384']);
        $sdkPath = '/sdk/adsos4-universal.js';
        if ($resolvedUrl !== '') {
            $parsedPath = (string) parse_url($resolvedUrl, PHP_URL_PATH);
            if ($parsedPath !== '' && str_starts_with($parsedPath, '/sdk/') && !str_contains($parsedPath, '..')) {
                $sdkPath = $parsedPath;
            }
        }
        $base     = $cfg['anti_adblock_proxy']
            ? ($proxyEp . $sdkPath)
            : ($resolvedUrl !== '' ? $resolvedUrl : ($scriptOrigin . '/sdk/adsos4-universal.js'));
        $attrs    = [
            'data-endpoint' => $endpoint,
            'data-site'     => $cfg['site_id'],
            'data-zone'     => $cfg['zone_id'],
            'data-cmp'      => $cfg['cmp_mode'],
            'data-locale'   => $cfg['locale'],
            'data-format'   => $cfg['format'],
        ];
        if ($cfg['brand_id'] !== '') {
            $attrs['data-brand'] = $cfg['brand_id'];
        }
        if ($resolvedSri !== '') {
            $attrs['integrity']   = $resolvedSri;
            $attrs['crossorigin'] = 'anonymous';
        }
        $doc->addScript($base, ['defer' => false, 'async' => true], $attrs);
    }

    public function onContentAfterTitle($context, $article, $params, $limitstart = 0): string
    {
        $cfg = $this->getSettings();
        if ($cfg['slot_positions'] !== 'after_title' || $cfg['display_origin'] === '' || $cfg['zone_id'] === '') {
            return '';
        }
        $brandAttr = $cfg['brand_id'] !== '' ? ' data-adsos-brand="' . htmlspecialchars($cfg['brand_id'], ENT_QUOTES, 'UTF-8') . '"' : '';
        $fmtLow = strtolower((string) $cfg['format']);
        $minH = in_array($fmtLow, ['native', 'native_widget', 'native_feed', 'dpa', 'out_stream'], true) ? 250 : ($fmtLow === 'sticky_bar' ? 0 : 90);
        return sprintf(
            '<div class="adsos4-zone" data-adsos-zone="%s" data-adsos-site="%s" data-adsos-format="%s" data-adsos-presentation="%s"%s style="position:relative;width:100%%;max-width:100%%;min-height:%dpx;background:transparent;color:inherit;margin:12px auto;box-sizing:border-box;"></div>',
            htmlspecialchars($cfg['zone_id'], ENT_QUOTES, 'UTF-8'),
            htmlspecialchars($cfg['site_id'], ENT_QUOTES, 'UTF-8'),
            htmlspecialchars($cfg['format'], ENT_QUOTES, 'UTF-8'),
            htmlspecialchars($cfg['format'], ENT_QUOTES, 'UTF-8'),
            $brandAttr,
            $minH
        );
    }

    public function onAjaxAdsos4(): string
    {
        $app    = $this->getApplication();
        $input  = $app->getInput();
        $method = strtoupper((string) ($_SERVER['REQUEST_METHOD'] ?? 'GET'));
        $path   = (string) $input->getString('path', '');
        $body   = $method === 'POST' ? (string) file_get_contents('php://input') : '';
        $res    = $this->proxyRequest($method, $path, $body);
        http_response_code((int) $res['status']);
        if ((int) $res['status'] !== 204 && !empty($res['content_type'])) {
            header('Content-Type: ' . $res['content_type']);
        }
        return (string) $res['body'];
    }

    public function syncAdsTxt(): string
    {
        $cfg    = $this->getSettings();
        $pubApi = $cfg['publisher_api_origin'] !== '' ? $cfg['publisher_api_origin'] : $cfg['display_origin'];
        if ($pubApi === '' || $cfg['site_id'] === '') {
            return '';
        }
        $http = HttpFactory::getHttp([
            'transport.curl' => [
                CURLOPT_SSL_VERIFYPEER => true,
                CURLOPT_SSL_VERIFYHOST => 2,
            ],
        ]);
        $headers = ['Accept' => 'text/plain'];
        if ($cfg['brand_id'] !== '') {
            $headers['X-AdsOS-Brand-ID'] = $cfg['brand_id'];
        }
        $candidates = [
            $pubApi . '/v1/public/ads.txt?site_id=' . rawurlencode($cfg['site_id']),
            $pubApi . '/v1/sites/' . rawurlencode($cfg['site_id']) . '/ads-txt',
        ];
        foreach ($candidates as $url) {
            $resp = $http->get($url, $headers, 5);
            if ($resp->code === 200 && trim((string) $resp->body) !== '') {
                return (string) $resp->body;
            }
        }
        return '';
    }

    private static function resolveAllowedContentType(string $cleanPath): ?string
    {
        if (isset(self::ALLOWED_PATHS[$cleanPath])) {
            return self::ALLOWED_PATHS[$cleanPath];
        }
        if (str_contains($cleanPath, '//')) {
            return null;
        }
        if (preg_match('#^/sdk/v[0-9A-Za-z._-]{1,32}/[A-Za-z0-9._-]+\.(js|mjs|json|css|map)$#', $cleanPath, $m) ||
            preg_match('#^/sdk/custom/[0-9a-f]{64}/[A-Za-z0-9._/-]+\.(js|mjs|json|css|map)$#', $cleanPath, $m)) {
            $ext = strtolower($m[1]);
            if ($ext === 'css') return 'text/css; charset=utf-8';
            if ($ext === 'json' || $ext === 'map') return 'application/json';
            return 'application/javascript; charset=utf-8';
        }
        return null;
    }

    public function proxyRequest(string $method, string $path, string $body = ''): array
    {
        $cfg        = $this->getSettings();
        $normMethod = strtoupper(trim($method));
        if (!\in_array($normMethod, ['GET', 'POST', 'OPTIONS'], true)) {
            return ['status' => 405, 'content_type' => 'application/json', 'body' => '{"ok":false,"error":"method_not_allowed"}'];
        }
        $rawPath  = trim($path);
        $qPos     = strpos($rawPath, '?');
        $pathOnly = $qPos === false ? $rawPath : substr($rawPath, 0, $qPos);
        $query    = $qPos === false ? '' : substr($rawPath, $qPos + 1);
        if (str_contains($pathOnly, '..')) {
            return ['status' => 403, 'content_type' => 'application/json', 'body' => '{"ok":false,"error":"forbidden_proxy_path"}'];
        }
        $cleanPath = '/' . ltrim($pathOnly, '/');
        $defaultCt = self::resolveAllowedContentType($cleanPath);
        if ($defaultCt === null || $cfg['display_origin'] === '' || empty($cfg['anti_adblock_proxy'])) {
            return ['status' => 403, 'content_type' => 'application/json', 'body' => '{"ok":false,"error":"forbidden_proxy_path"}'];
        }
        if ($normMethod === 'OPTIONS') {
            return ['status' => 204, 'content_type' => 'application/json', 'body' => ''];
        }
        $requestUri = $cleanPath . ($query !== '' ? '?' . $query : '');
        $fwdFor     = trim((string) ($_SERVER['REMOTE_ADDR'] ?? ''));
        $fwdUA      = substr(trim((string) ($_SERVER['HTTP_USER_AGENT'] ?? '')), 0, 512);
        $siteId     = trim($cfg['site_id']);
        $ts         = (string) time();
        $headers    = [
            'X-AdsOS-Proxy-Site-ID'   => $siteId,
            'X-AdsOS-Proxy-Timestamp' => $ts,
        ];
        if ($normMethod === 'POST') {
            $headers['Content-Type'] = 'application/json';
        }
        if ($cfg['brand_id'] !== '') {
            $headers['X-AdsOS-Brand-ID'] = $cfg['brand_id'];
        }
        if ($fwdFor !== '') {
            $headers['X-AdsOS-Forwarded-For'] = $fwdFor;
        }
        if ($fwdUA !== '') {
            $headers['X-AdsOS-Forwarded-UA'] = $fwdUA;
            $headers['User-Agent']           = $fwdUA;
        }
        if ($fwdFor !== '' && ($signingKey = trim($cfg['proxy_secret'])) !== '') {
            $canonical                          = $ts . "\n" . $siteId . "\n" . $fwdFor . "\n" . $fwdUA . "\n" . $normMethod . "\n" . $requestUri;
            $headers['X-AdsOS-Proxy-Signature'] = hash_hmac('sha256', $canonical, $signingKey);
        }

        $http = HttpFactory::getHttp([
            'transport.curl' => [
                CURLOPT_SSL_VERIFYPEER => true,
                CURLOPT_SSL_VERIFYHOST => 2,
            ],
        ]);
        $url  = $cfg['display_origin'] . $requestUri;
        $resp = $normMethod === 'POST'
            ? $http->post($url, $body, $headers, 5)
            : $http->get($url, $headers, 5);
        return [
            'status'       => (int) $resp->code,
            'content_type' => $defaultCt,
            'body'         => (string) $resp->body,
        ];
    }
}
