<?php
/**
 * AdsOS 4.0 Z-BlogPHP Plugin Core (MIT License).
 */
declare(strict_types=1);

const ADSOS4_ZBLOG_LICENSE = 'MIT';

const ADSOS4_ZBLOG_ALLOWED_PATHS = [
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

function ActivePlugin_adsos4_publisher(): void
{
    Add_Filter_Plugin('Filter_Plugin_Zbp_MakeTemplatetags', 'adsos4_zblog_head_hook');
    Add_Filter_Plugin('Filter_Plugin_ViewPost_Template', 'adsos4_zblog_post_slot_hook');
    Add_Filter_Plugin('Filter_Plugin_Index_Begin', 'adsos4_zblog_index_route_hook');
}

function adsos4_zblog_bundled_config(): array
{
    $file = __DIR__ . '/adsos4-config.json';
    if (!is_file($file)) {
        return [];
    }
    $parsed = json_decode((string) file_get_contents($file), true);
    return is_array($parsed) ? $parsed : [];
}

function InstallPlugin_adsos4_publisher(): void
{
    global $zbp;
    $bundled = adsos4_zblog_bundled_config();
    if (!isset($zbp) || empty($bundled)) {
        return;
    }
    $cfg = $zbp->Config('adsos4_publisher');
    $map = [
        'display_origin'       => ['display_origin', 'sdk_origin'],
        'publisher_api_origin' => ['publisher_api_origin'],
        'brand_id'             => ['brand_id'],
        'site_id'              => ['site_id'],
        'default_zone_id'      => ['default_zone_id', 'zone_id'],
        'proxy_secret'         => ['proxy_secret'],
        'locale'               => ['locale'],
    ];
    foreach ($map as $target => $sources) {
        if ((string) ($cfg->$target ?: '') !== '') {
            continue;
        }
        foreach ($sources as $src) {
            if (!empty($bundled[$src])) {
                $cfg->$target = trim((string) $bundled[$src]);
                break;
            }
        }
    }
    $zbp->SaveConfig('adsos4_publisher');
}

function adsos4_zblog_get_settings(): array
{
    global $zbp;
    $cfg = $zbp->Config('adsos4_publisher');
    $bundled = adsos4_zblog_bundled_config();
    $defaultZone = (string) ($cfg->default_zone_id ?: $cfg->zone_id ?: ($bundled['default_zone_id'] ?? ($bundled['zone_id'] ?? '')));
    $cmpEnabled = $cfg->HasKey('cmp_enabled') ? (bool) $cfg->cmp_enabled : true;
    $antiAdblock = $cfg->HasKey('anti_adblock_proxy') ? (bool) $cfg->anti_adblock_proxy : true;
    $configuredKey = (string) ($cfg->proxy_secret ?: '');
    $signingKey = $configuredKey !== '' ? $configuredKey : (string) ($bundled['proxy_secret'] ?? '');
    $displayOrigin = rtrim((string) ($cfg->display_origin ?: ($bundled['display_origin'] ?? ($bundled['sdk_origin'] ?? ($bundled['cdn_origin'] ?? '')))), '/');
    $sdkOrigin = rtrim((string) ($cfg->sdk_origin ?: ($bundled['sdk_origin'] ?? ($bundled['cdn_origin'] ?? ''))), '/');
    $cdnOrigin = rtrim((string) ($bundled['cdn_origin'] ?? ''), '/');
    $sdkUrl = trim((string) ($cfg->sdk_url ?: ($bundled['sdk_url'] ?? '')));
    $universalSdkUrl = trim((string) ($cfg->universal_sdk_url ?: ($bundled['universal_sdk_url'] ?? '')));
    $sriSha384 = trim((string) ($cfg->sri_sha384 ?: ($bundled['sri_sha384'] ?? '')));
    $universalSriSha384 = trim((string) ($cfg->universal_sri_sha384 ?: ($bundled['universal_sri_sha384'] ?? '')));
    $pubApiOrigin = rtrim((string) ($cfg->publisher_api_origin ?: ($bundled['publisher_api_origin'] ?? '')), '/');
    $brandId = (string) ($cfg->brand_id ?: ($bundled['brand_id'] ?? ''));
    $siteId = (string) ($cfg->site_id ?: ($bundled['site_id'] ?? ''));
    $locale = (string) ($cfg->locale ?: ($bundled['locale'] ?? 'auto'));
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
        'format'               => (string) ($cfg->format ?: 'banner'),
        'locale'               => $locale !== '' ? $locale : 'auto',
        'cmp_enabled'          => $cmpEnabled,
        'cmp_mode'             => $cmpEnabled ? (string) ($cfg->cmp_mode ?: ($bundled['cmp_mode'] ?? 'auto')) : 'off',
        'anti_adblock_proxy'   => $antiAdblock,
    ];
}

function adsos4_zblog_index_route_hook(): void
{
    $uri = strtok((string) ($_SERVER['REQUEST_URI'] ?? ''), '?');
    if ($uri === '/ads.txt') {
        header('Content-Type: text/plain; charset=utf-8');
        echo adsos4_zblog_sync_ads_txt();
        exit;
    }
}

function adsos4_zblog_head_hook(array &$templatetags): void
{
    $cfg = adsos4_zblog_get_settings();
    if ($cfg['display_origin'] === '' || $cfg['default_zone_id'] === '') {
        return;
    }
    $endpoint = $cfg['anti_adblock_proxy']
        ? '/zb_users/plugin/adsos4_publisher/main.php?adsos_proxy=1&path='
        : $cfg['display_origin'];
    $scriptOrigin = $cfg['sdk_origin'] !== '' ? $cfg['sdk_origin'] : ($cfg['cdn_origin'] !== '' ? $cfg['cdn_origin'] : $cfg['display_origin']);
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
    $script = sprintf(
        '<script async src="%s"%s data-endpoint="%s" data-site="%s" data-zone="%s" data-cmp="%s" data-locale="%s" data-format="%s"%s></script>',
        htmlspecialchars($src, ENT_QUOTES, 'UTF-8'),
        $sriAttr,
        htmlspecialchars($endpoint, ENT_QUOTES, 'UTF-8'),
        htmlspecialchars($cfg['site_id'], ENT_QUOTES, 'UTF-8'),
        htmlspecialchars($cfg['default_zone_id'], ENT_QUOTES, 'UTF-8'),
        htmlspecialchars($cfg['cmp_mode'], ENT_QUOTES, 'UTF-8'),
        htmlspecialchars($cfg['locale'], ENT_QUOTES, 'UTF-8'),
        htmlspecialchars($cfg['format'], ENT_QUOTES, 'UTF-8'),
        $brandAttr
    );
    $templatetags['header'] = ($templatetags['header'] ?? '') . "\n" . $script;
}

function adsos4_zblog_post_slot_hook(&$template): void
{
    $cfg = adsos4_zblog_get_settings();
    if ($cfg['display_origin'] === '' || $cfg['default_zone_id'] === '') {
        return;
    }
    $article = $template->GetTags('article');
    if (is_object($article) && isset($article->Content)) {
        $brandAttr = $cfg['brand_id'] !== '' ? ' data-adsos-brand="' . htmlspecialchars($cfg['brand_id'], ENT_QUOTES, 'UTF-8') . '"' : '';
        $fmtLow = strtolower((string) $cfg['format']);
        $minH = in_array($fmtLow, ['native', 'native_widget', 'native_feed', 'dpa', 'out_stream'], true) ? 250 : ($fmtLow === 'sticky_bar' ? 0 : 90);
        $article->Content .= sprintf(
            '<div class="adsos4-zone" data-adsos-zone="%s" data-adsos-site="%s" data-adsos-format="%s" data-adsos-presentation="%s"%s style="position:relative;width:100%%;max-width:100%%;min-height:%dpx;background:transparent;color:inherit;margin:12px auto;box-sizing:border-box;"></div>',
            htmlspecialchars($cfg['default_zone_id'], ENT_QUOTES, 'UTF-8'),
            htmlspecialchars($cfg['site_id'], ENT_QUOTES, 'UTF-8'),
            htmlspecialchars($cfg['format'], ENT_QUOTES, 'UTF-8'),
            htmlspecialchars($cfg['format'], ENT_QUOTES, 'UTF-8'),
            $brandAttr,
            $minH
        );
    }
}

function adsos4_zblog_sync_ads_txt(): string
{
    $cfg = adsos4_zblog_get_settings();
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

function adsos4_zblog_resolve_allowed_ct(string $clean): ?string
{
    if (isset(ADSOS4_ZBLOG_ALLOWED_PATHS[$clean])) {
        return ADSOS4_ZBLOG_ALLOWED_PATHS[$clean];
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

function adsos4_zblog_strict_proxy(
    string $displayOrigin,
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
    $defaultCt = adsos4_zblog_resolve_allowed_ct($clean);
    if ($defaultCt === null || $displayOrigin === '') {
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

    $ch = curl_init(rtrim($displayOrigin, '/') . $requestUri);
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
