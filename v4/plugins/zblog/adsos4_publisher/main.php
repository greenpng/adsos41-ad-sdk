<?php
/**
 * AdsOS 4.0 Z-BlogPHP Admin Settings & First-Party Proxy / /ads.txt Entry (MIT License).
 */
declare(strict_types=1);

require_once __DIR__ . '/include.php';

if (isset($_GET['adsos_ads_txt']) && $_GET['adsos_ads_txt'] === '1') {
    header('Content-Type: text/plain; charset=utf-8');
    echo adsos4_zblog_sync_ads_txt();
    exit;
}

if (isset($_GET['adsos_proxy']) && $_GET['adsos_proxy'] === '1') {
    $cfg = adsos4_zblog_get_settings();
    if (empty($cfg['anti_adblock_proxy'])) {
        http_response_code(403);
        header('Content-Type: application/json');
        echo '{"ok":false,"error":"proxy_disabled"}';
        exit;
    }
    $path = (string) ($_GET['path'] ?? '');
    $method = strtoupper((string) ($_SERVER['REQUEST_METHOD'] ?? 'GET'));
    $raw = $method === 'POST' ? (string) file_get_contents('php://input') : '';
    $out = adsos4_zblog_strict_proxy(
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
}

if (function_exists('CheckIsRoot')) {
    CheckIsRoot();
}
global $zbp;
if (isset($_SERVER['REQUEST_METHOD']) && strtoupper((string) $_SERVER['REQUEST_METHOD']) === 'POST') {
    if (function_exists('CheckIsRefererValid')) {
        CheckIsRefererValid();
    }
    if (isset($zbp) && method_exists($zbp, 'ValidToken') && !$zbp->ValidToken((string) ($_POST['csrfToken'] ?? ''))) {
        http_response_code(403);
        echo 'Invalid CSRF token';
        exit;
    }
    if (isset($zbp)) {
        $cfg = $zbp->Config('adsos4_publisher');
        $cfg->display_origin = rtrim(trim((string) ($_POST['display_origin'] ?? '')), '/');
        $cfg->publisher_api_origin = rtrim(trim((string) ($_POST['publisher_api_origin'] ?? '')), '/');
        foreach (['brand_id', 'proxy_secret', 'site_id', 'default_zone_id'] as $field) {
            $cfg->$field = trim((string) ($_POST[$field] ?? ''));
        }
        $cfg->format = trim((string) ($_POST['format'] ?? 'banner'));
        $cfg->locale = trim((string) ($_POST['locale'] ?? 'auto'));
        $cfg->cmp_enabled = !empty($_POST['cmp_enabled']);
        $cfg->cmp_mode = trim((string) ($_POST['cmp_mode'] ?? 'auto'));
        $cfg->anti_adblock_proxy = !empty($_POST['anti_adblock_proxy']);
        $zbp->SaveConfig('adsos4_publisher');
        $zbp->SetHint('good', 'AdsOS 4 settings saved.');
    }
}

$s = adsos4_zblog_get_settings();
$formCsrf = isset($zbp) && method_exists($zbp, 'GetToken') ? (string) $zbp->GetToken() : '';
?>
<div id="divMain">
  <div class="divHeader">AdsOS 4 Publisher Settings</div>
  <div id="divMain2">
    <form method="post" action="">
      <input type="hidden" name="csrfToken" value="<?php echo htmlspecialchars($formCsrf, ENT_QUOTES, 'UTF-8'); ?>" />
      <table class="tableFull tableBorder">
        <tr><td>Display Origin URL</td><td><input type="url" name="display_origin" value="<?php echo htmlspecialchars($s['display_origin'], ENT_QUOTES, 'UTF-8'); ?>" style="width:420px" /></td></tr>
        <tr><td>Publisher API Origin URL</td><td><input type="url" name="publisher_api_origin" value="<?php echo htmlspecialchars($s['publisher_api_origin'], ENT_QUOTES, 'UTF-8'); ?>" style="width:420px" /></td></tr>
        <tr><td>Brand ID (optional)</td><td><input type="text" name="brand_id" value="<?php echo htmlspecialchars($s['brand_id'], ENT_QUOTES, 'UTF-8'); ?>" style="width:240px" /></td></tr>
        <tr><td>Proxy HMAC Secret</td><td><input type="password" name="proxy_secret" value="<?php echo htmlspecialchars($s['proxy_secret'], ENT_QUOTES, 'UTF-8'); ?>" style="width:420px" /></td></tr>
        <tr><td>Site ID</td><td><input type="text" name="site_id" value="<?php echo htmlspecialchars($s['site_id'], ENT_QUOTES, 'UTF-8'); ?>" style="width:240px" /></td></tr>
        <tr><td>Default Zone ID</td><td><input type="text" name="default_zone_id" value="<?php echo htmlspecialchars($s['default_zone_id'], ENT_QUOTES, 'UTF-8'); ?>" style="width:240px" /></td></tr>
        <tr><td>Ad Format</td><td><input type="text" name="format" value="<?php echo htmlspecialchars($s['format'], ENT_QUOTES, 'UTF-8'); ?>" style="width:240px" /></td></tr>
        <tr><td>Locale</td><td><input type="text" name="locale" value="<?php echo htmlspecialchars($s['locale'], ENT_QUOTES, 'UTF-8'); ?>" style="width:120px" /></td></tr>
        <tr><td>CMP Enabled</td><td><input type="checkbox" name="cmp_enabled" value="1" <?php echo $s['cmp_enabled'] ? 'checked' : ''; ?> /></td></tr>
        <tr><td>Anti-Adblock First-Party Proxy</td><td><input type="checkbox" name="anti_adblock_proxy" value="1" <?php echo $s['anti_adblock_proxy'] ? 'checked' : ''; ?> /></td></tr>
      </table>
      <p><input type="submit" class="button" value="Save Settings" /></p>
    </form>
  </div>
</div>
