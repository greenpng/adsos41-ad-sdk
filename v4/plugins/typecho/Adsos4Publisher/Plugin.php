<?php
/**
 * AdsOS 4.0 Publisher Plugin for Typecho
 *
 * @package AdsOS4Publisher
 * @author AdsOS Operations
 * @version 4.14.0
 * @license MIT
 * @link https://adsos.example/plugins/typecho
 */
declare(strict_types=1);

namespace TypechoPlugin\Adsos4Publisher;

if (!defined('__TYPECHO_ROOT_DIR__')) {
    exit;
}

use Typecho\Plugin\PluginInterface;
use Typecho\Widget\Helper\Form;
use Typecho\Widget\Helper\Form\Element\Radio;
use Typecho\Widget\Helper\Form\Element\Select;
use Typecho\Widget\Helper\Form\Element\Text;
use Widget\Options;

class Plugin implements PluginInterface
{
    public const LICENSE = 'MIT';

    public const ALLOWED_PATHS = [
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

    public static function activate(): void
    {
        \Typecho\Plugin::factory('Widget_Archive')->header = [__CLASS__, 'renderHeader'];
        \Typecho\Plugin::factory('Widget_Archive')->footer = [__CLASS__, 'renderFooter'];
        \Typecho\Plugin::factory('Widget_Abstract_Contents')->contentEx = [__CLASS__, 'renderContentSlot'];
        \Helper::addAction('adsos4-proxy', Action::class);
        \Helper::addRoute('adsos4_ads_txt', '/ads.txt', Action::class, 'adsTxt');
        \Helper::addRoute('adsos4_proxy', '/adsos4/proxy', Action::class, 'proxy');
    }

    public static function deactivate(): void
    {
        \Helper::removeAction('adsos4-proxy');
        \Helper::removeRoute('adsos4_ads_txt');
        \Helper::removeRoute('adsos4_proxy');
    }

    public static function config(Form $form): void
    {
        $bundled = self::bundledConfig();
        $form->addInput(new Text('displayOrigin', null, (string) ($bundled['display_origin'] ?? ($bundled['sdk_origin'] ?? '')), _t('Display Origin URL')));
        $form->addInput(new Text('publisherApiOrigin', null, (string) ($bundled['publisher_api_origin'] ?? ''), _t('Publisher API Origin URL')));
        $form->addInput(new Text('brandId', null, (string) ($bundled['brand_id'] ?? ''), _t('Brand ID (optional; empty uses host routing)')));
        $form->addInput(new Text('proxySecret', null, (string) ($bundled['proxy_secret'] ?? ''), _t('Proxy HMAC Secret')));
        $form->addInput(new Text('siteId', null, (string) ($bundled['site_id'] ?? ''), _t('Site ID')));
        $form->addInput(new Text('defaultZoneId', null, (string) ($bundled['default_zone_id'] ?? ($bundled['zone_id'] ?? '')), _t('Default Zone ID')));
        $form->addInput(new Text('zoneId', null, (string) ($bundled['zone_id'] ?? ''), _t('Zone ID')));
        $form->addInput(new Select('format', [
            'banner' => 'Banner',
            'sticky_bar' => 'Sticky Bar',
            'interstitial_countdown' => 'Interstitial Countdown',
            'rewarded_card' => 'Rewarded Card',
            'native_widget' => 'Native Widget',
            'out_stream' => 'Out-Stream Video',
            'slider' => 'Slider',
        ], 'banner', _t('Ad Format')));
        $form->addInput(new Text('locale', null, (string) (($bundled['locale'] ?? '') ?: 'auto'), _t('Locale')));
        $form->addInput(new Radio('cmpEnabled', ['1' => _t('Enabled'), '0' => _t('Disabled')], '1', _t('CMP Enabled')));
        $form->addInput(new Radio('antiAdblockProxy', ['1' => _t('Enabled'), '0' => _t('Disabled')], '1', _t('Anti-Adblock First-Party Proxy')));
    }

    public static function personalConfig(Form $form): void
    {
    }

    private static function bundledConfig(): array
    {
        $file = __DIR__ . '/adsos4-config.json';
        if (!is_file($file)) {
            return [];
        }
        $parsed = json_decode((string) file_get_contents($file), true);
        return is_array($parsed) ? $parsed : [];
    }

    public static function getSettings(): array
    {
        $cfg = Options::alloc()->plugin('Adsos4Publisher');
        $bundled = self::bundledConfig();
        $defaultZone = (string) (($cfg->defaultZoneId ?? '') ?: ($cfg->zoneId ?? '') ?: ($bundled['default_zone_id'] ?? ($bundled['zone_id'] ?? '')));
        $cmpEnabled = isset($cfg->cmpEnabled) ? ((string) $cfg->cmpEnabled !== '0') : true;
        $antiAdblock = isset($cfg->antiAdblockProxy) ? ((string) $cfg->antiAdblockProxy !== '0') : true;
        $configuredKey = (string) ($cfg->proxySecret ?? '');
        $signingKey = $configuredKey !== '' ? $configuredKey : (string) ($bundled['proxy_secret'] ?? '');
        $displayOrigin = rtrim((string) (($cfg->displayOrigin ?? '') ?: ($bundled['display_origin'] ?? ($bundled['sdk_origin'] ?? ($bundled['cdn_origin'] ?? '')))), '/');
        $sdkOrigin = rtrim((string) (($cfg->sdkOrigin ?? '') ?: ($bundled['sdk_origin'] ?? ($bundled['cdn_origin'] ?? ''))), '/');
        $cdnOrigin = rtrim((string) ($bundled['cdn_origin'] ?? ''), '/');
        $sdkUrl = trim((string) (($cfg->sdkUrl ?? '') ?: ($bundled['sdk_url'] ?? '')));
        $universalSdkUrl = trim((string) (($cfg->universalSdkUrl ?? '') ?: ($bundled['universal_sdk_url'] ?? '')));
        $sriSha384 = trim((string) (($cfg->sriSha384 ?? '') ?: ($bundled['sri_sha384'] ?? '')));
        $universalSriSha384 = trim((string) (($cfg->universalSriSha384 ?? '') ?: ($bundled['universal_sri_sha384'] ?? '')));
        $pubApiOrigin = rtrim((string) (($cfg->publisherApiOrigin ?? '') ?: ($bundled['publisher_api_origin'] ?? '')), '/');
        $brandId = (string) (($cfg->brandId ?? '') ?: ($bundled['brand_id'] ?? ''));
        $siteId = (string) (($cfg->siteId ?? '') ?: ($bundled['site_id'] ?? ''));
        $locale = (string) (($cfg->locale ?? '') ?: ($bundled['locale'] ?? 'auto'));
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
            'format'               => (string) ($cfg->format ?? 'banner'),
            'locale'               => $locale !== '' ? $locale : 'auto',
            'cmp_enabled'          => $cmpEnabled,
            'cmp_mode'             => $cmpEnabled ? (string) ($bundled['cmp_mode'] ?? 'auto') : 'off',
            'anti_adblock_proxy'   => $antiAdblock,
        ];
    }

    public static function renderHeader(): void
    {
        $cfg = self::getSettings();
        $origin = $cfg['display_origin'];
        $zoneId = $cfg['default_zone_id'];
        if ($origin === '' || $zoneId === '') {
            return;
        }
        $endpoint = $cfg['anti_adblock_proxy'] ? '/adsos4/proxy?path=' : $origin;
        $scriptOrigin = $cfg['sdk_origin'] !== '' ? $cfg['sdk_origin'] : ($cfg['cdn_origin'] !== '' ? $cfg['cdn_origin'] : $origin);
        $resolvedUrl = $cfg['universal_sdk_url'] !== '' ? $cfg['universal_sdk_url'] : $cfg['sdk_url'];
        $resolvedSri = $cfg['universal_sdk_url'] !== ''
            ? ($cfg['universal_sri_sha384'] !== '' ? $cfg['universal_sri_sha384'] : $cfg['sri_sha384'])
            : ($cfg['sri_sha384'] !== '' ? $cfg['sri_sha384'] : $cfg['universal_sri_sha384']);
        $sdkPath = '/sdk/adsos4-universal.js';
        if ($resolvedUrl !== '') {
            $parsedPath = (string) parse_url($resolvedUrl, PHP_URL_PATH);
            if ($parsedPath !== '' && str_starts_with($parsedPath, '/sdk/') && !str_contains($parsedPath, '..')) {
                $sdkPath = $parsedPath;
            }
        }
        $src = $cfg['anti_adblock_proxy']
            ? ($endpoint . $sdkPath)
            : ($resolvedUrl !== '' ? $resolvedUrl : ($scriptOrigin . '/sdk/adsos4-universal.js'));
        $brandAttr = $cfg['brand_id'] !== '' ? ' data-brand="' . htmlspecialchars($cfg['brand_id'], ENT_QUOTES, 'UTF-8') . '"' : '';
        $sriAttr = $resolvedSri !== '' ? ' integrity="' . htmlspecialchars($resolvedSri, ENT_QUOTES, 'UTF-8') . '" crossorigin="anonymous"' : '';
        printf(
            '<script async src="%s"%s data-endpoint="%s" data-site="%s" data-zone="%s" data-cmp="%s" data-locale="%s" data-format="%s"%s></script>' . "\n",
            htmlspecialchars($src, ENT_QUOTES, 'UTF-8'),
            $sriAttr,
            htmlspecialchars($endpoint, ENT_QUOTES, 'UTF-8'),
            htmlspecialchars($cfg['site_id'], ENT_QUOTES, 'UTF-8'),
            htmlspecialchars($zoneId, ENT_QUOTES, 'UTF-8'),
            htmlspecialchars($cfg['cmp_mode'], ENT_QUOTES, 'UTF-8'),
            htmlspecialchars($cfg['locale'], ENT_QUOTES, 'UTF-8'),
            htmlspecialchars($cfg['format'], ENT_QUOTES, 'UTF-8'),
            $brandAttr
        );
    }

    public static function renderFooter(): void
    {
        $cfg = self::getSettings();
        if ($cfg['display_origin'] === '' || $cfg['default_zone_id'] === '' || $cfg['format'] !== 'sticky_bar') {
            return;
        }
        echo '<div class="adsos4-zone" data-adsos-zone="' . htmlspecialchars($cfg['default_zone_id'], ENT_QUOTES, 'UTF-8') . '" data-adsos-format="sticky_bar"></div>';
    }

    public static function renderContentSlot(string $content, $widget, ?string $lastResult): string
    {
        $text = $lastResult ?? $content;
        $cfg = self::getSettings();
        if ($cfg['display_origin'] === '' || $cfg['default_zone_id'] === '' || $cfg['format'] === 'sticky_bar') {
            return $text;
        }
        $brandAttr = $cfg['brand_id'] !== '' ? ' data-adsos-brand="' . htmlspecialchars($cfg['brand_id'], ENT_QUOTES, 'UTF-8') . '"' : '';
        $fmtLow = strtolower((string) $cfg['format']);
        $minH = in_array($fmtLow, ['native', 'native_widget', 'native_feed', 'dpa', 'out_stream'], true) ? 250 : 90;
        $slot = sprintf(
            '<div class="adsos4-zone" data-adsos-zone="%s" data-adsos-site="%s" data-adsos-format="%s" data-adsos-presentation="%s"%s style="position:relative;width:100%%;max-width:100%%;min-height:%dpx;background:transparent;color:inherit;margin:12px auto;box-sizing:border-box;"></div>',
            htmlspecialchars($cfg['default_zone_id'], ENT_QUOTES, 'UTF-8'),
            htmlspecialchars($cfg['site_id'], ENT_QUOTES, 'UTF-8'),
            htmlspecialchars($cfg['format'], ENT_QUOTES, 'UTF-8'),
            htmlspecialchars($cfg['format'], ENT_QUOTES, 'UTF-8'),
            $brandAttr,
            $minH
        );
        return $text . "\n" . $slot;
    }

    public static function syncAdsTxt(): string
    {
        $cfg = self::getSettings();
        $pubApi = $cfg['publisher_api_origin'] !== '' ? $cfg['publisher_api_origin'] : $cfg['display_origin'];
        if ($pubApi === '' || $cfg['site_id'] === '') {
            return '';
        }
        $headers = ['Accept: text/plain'];
        if ($cfg['brand_id'] !== '') {
            $headers[] = 'X-AdsOS-Brand-ID: ' . $cfg['brand_id'];
        }
        $candidates = [
            $pubApi . '/v1/public/ads.txt?site_id=' . rawurlencode($cfg['site_id']),
            $pubApi . '/v1/sites/' . rawurlencode($cfg['site_id']) . '/ads-txt',
        ];
        foreach ($candidates as $url) {
            $ch = curl_init($url);
            curl_setopt_array($ch, [
                CURLOPT_RETURNTRANSFER => true,
                CURLOPT_TIMEOUT => 5,
                CURLOPT_SSL_VERIFYPEER => true,
                CURLOPT_SSL_VERIFYHOST => 2,
                CURLOPT_HTTPHEADER => $headers,
            ]);
            $resp = (string) curl_exec($ch);
            $code = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);
            curl_close($ch);
            if ($code === 200 && trim($resp) !== '') {
                return $resp;
            }
        }
        return '';
    }

    private static function resolveAllowedContentType(string $clean): ?string
    {
        if (isset(self::ALLOWED_PATHS[$clean])) {
            return self::ALLOWED_PATHS[$clean];
        }
        if (str_contains($clean, '//')) {
            return null;
        }
        if (preg_match('#^/sdk/v[0-9A-Za-z._-]{1,32}/[A-Za-z0-9._-]+\.(js|mjs|json|css|map)$#', $clean, $m) ||
            preg_match('#^/sdk/custom/[0-9a-f]{64}/[A-Za-z0-9._/-]+\.(js|mjs|json|css|map)$#', $clean, $m)) {
            $ext = strtolower($m[1]);
            if ($ext === 'css') return 'text/css; charset=utf-8';
            if ($ext === 'json' || $ext === 'map') return 'application/json';
            return 'application/javascript; charset=utf-8';
        }
        return null;
    }

    public static function strictProxy(
        string $origin,
        string $brandId,
        string $method,
        string $path,
        string $body = '',
        string $proxySecret = '',
        string $siteId = ''
    ): array {
        $normMethod = strtoupper(trim($method));
        if (!in_array($normMethod, ['GET', 'POST', 'OPTIONS'], true)) {
            return ['status' => 405, 'content_type' => 'application/json', 'body' => '{"ok":false,"error":"method_not_allowed"}'];
        }
        $raw = trim($path);
        $qPos = strpos($raw, '?');
        $pathOnly = $qPos === false ? $raw : substr($raw, 0, $qPos);
        $query = $qPos === false ? '' : substr($raw, $qPos + 1);
        if (str_contains($pathOnly, '..')) {
            return ['status' => 403, 'content_type' => 'application/json', 'body' => '{"ok":false,"error":"forbidden_proxy_path"}'];
        }
        $clean = '/' . ltrim($pathOnly, '/');
        $defaultCt = self::resolveAllowedContentType($clean);
        if ($defaultCt === null || $origin === '') {
            return ['status' => 403, 'content_type' => 'application/json', 'body' => '{"ok":false,"error":"forbidden_proxy_path"}'];
        }
        if ($normMethod === 'OPTIONS') {
            return ['status' => 204, 'content_type' => 'application/json', 'body' => ''];
        }
        $requestUri = $clean . ($query !== '' ? '?' . $query : '');
        $fwdFor = trim((string) ($_SERVER['REMOTE_ADDR'] ?? ''));
        $fwdUA = substr(trim((string) ($_SERVER['HTTP_USER_AGENT'] ?? '')), 0, 512);
        $cleanSite = trim($siteId);
        $ts = (string) time();
        $headers = [
            'X-AdsOS-Proxy-Site-ID: ' . $cleanSite,
            'X-AdsOS-Proxy-Timestamp: ' . $ts,
        ];
        if ($normMethod === 'POST') {
            $headers[] = 'Content-Type: application/json';
        }
        if (trim($brandId) !== '') {
            $headers[] = 'X-AdsOS-Brand-ID: ' . trim($brandId);
        }
        if ($fwdFor !== '') {
            $headers[] = 'X-AdsOS-Forwarded-For: ' . $fwdFor;
        }
        if ($fwdUA !== '') {
            $headers[] = 'X-AdsOS-Forwarded-UA: ' . $fwdUA;
            $headers[] = 'User-Agent: ' . $fwdUA;
        }
        if ($fwdFor !== '' && ($signingKey = trim($proxySecret)) !== '') {
            $canonical = $ts . "\n" . $cleanSite . "\n" . $fwdFor . "\n" . $fwdUA . "\n" . $normMethod . "\n" . $requestUri;
            $headers[] = 'X-AdsOS-Proxy-Signature: ' . hash_hmac('sha256', $canonical, $signingKey);
        }

        $ch = curl_init(rtrim($origin, '/') . $requestUri);
        curl_setopt_array($ch, [
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_TIMEOUT => 5,
            CURLOPT_SSL_VERIFYPEER => true,
            CURLOPT_SSL_VERIFYHOST => 2,
            CURLOPT_HTTPHEADER => $headers,
        ]);
        if ($normMethod === 'POST') {
            curl_setopt($ch, CURLOPT_POST, true);
            curl_setopt($ch, CURLOPT_POSTFIELDS, $body);
        }
        $resp = (string) curl_exec($ch);
        $code = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);
        $upCt = (string) curl_getinfo($ch, CURLINFO_CONTENT_TYPE);
        curl_close($ch);
        return [
            'status' => $code > 0 ? $code : 200,
            'content_type' => $upCt !== '' ? $upCt : $defaultCt,
            'body' => $resp,
        ];
    }
}
