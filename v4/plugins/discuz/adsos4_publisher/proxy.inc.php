<?php
/**
 * AdsOS 4.0 Discuz! X3.5 First-Party HMAC-Signed Strict-TLS Proxy & /ads.txt Endpoint (MIT License).
 */
declare(strict_types=1);

if (!defined('IN_DISCUZ')) {
    exit('Access Denied');
}

require_once __DIR__ . '/adsos4_publisher.class.php';

$cfg = plugin_adsos4_publisher::getSettings();
$action = (string) ($_GET['action'] ?? 'proxy');

if ($action === 'ads_txt') {
    header('Content-Type: text/plain; charset=utf-8');
    echo plugin_adsos4_publisher::syncAdsTxt();
    exit;
}

if (empty($cfg['anti_adblock_proxy'])) {
    http_response_code(403);
    header('Content-Type: application/json');
    echo '{"ok":false,"error":"proxy_disabled"}';
    exit;
}

$path = (string) ($_GET['path'] ?? '');
$method = strtoupper((string) ($_SERVER['REQUEST_METHOD'] ?? 'GET'));
$raw = $method === 'POST' ? (string) file_get_contents('php://input') : '';
$out = plugin_adsos4_publisher::strictProxy(
    $cfg['display_origin'],
    $cfg['brand_id'],
    $method,
    $path,
    $raw,
    $cfg['proxy_secret'],
    $cfg['site_id']
);
http_response_code((int) $out['status']);
if ((int) $out['status'] !== 204) {
    header('Content-Type: ' . (string) ($out['content_type'] ?? 'application/json'));
    echo $out['body'];
}
exit;
