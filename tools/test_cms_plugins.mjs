#!/usr/bin/env node
/**
 * AdsOS 4.1 All-11-CMS-Plugins Static & User-Space Runtime Verification Harness.
 * - PHP syntax lint (`php -l`) across WordPress, Drupal, Joomla 5, XenForo, Typecho, Z-Blog, Discuz!
 * - Real user-space PHP built-in server (`php -S 127.0.0.1:<port>`) testing Discuz & WordPress proxy
 *   allowlist enforcement, HMAC-SHA256 signing, strict TLS rejection, and zone rendering (ZERO sudo!).
 * - Ghost Node.js module syntax + unit checks (`normalizeConfig`, `renderHeadSnippet`, `adsos4ZoneHelper`, `signProxyRequest`, `strictTLSProxyRequest`).
 * - Shopify Liquid blocks, embed JS syntax, 10 locale JSON packs, and TOML config checks.
 * - Universal GTM template, sample container JSON, and snippet checks.
 * - Discourse & Halo plugin integrity checks + ZIP archive validation across all packaged plugins.
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const execFileAsync = promisify(execFile);
const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const pluginsRoot = path.join(repoRoot, 'v4', 'plugins');

function walkFiles(dir) {
  const out = [];
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) out.push(...walkFiles(full));
    else if (ent.isFile()) out.push(full);
  }
  return out;
}

function findFreePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => {
      const port = s.address().port;
      s.close(() => resolve(port));
    });
    s.on('error', reject);
  });
}

async function waitForHttp(url, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.status > 0) return;
    } catch (_) {}
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

async function lintPhpPlugins() {
  const phpCmsDirs = ['wordpress', 'drupal', 'joomla5', 'xenforo', 'typecho', 'zblog', 'discuz'];
  let linted = 0;
  for (const cms of phpCmsDirs) {
    const files = walkFiles(path.join(pluginsRoot, cms)).filter(
      (f) => f.endsWith('.php') || f.endsWith('.module'),
    );
    assert.ok(files.length > 0, `expected PHP files in ${cms}`);
    for (const file of files) {
      const { stdout } = await execFileAsync('php', ['-l', file]);
      assert.match(stdout, /No syntax errors detected/i, `php -l failed for ${file}`);
      linted++;
    }
  }
  console.log(`[PASS] php -l syntax checked ${linted} files across 7 PHP CMS plugins`);
}

async function testUserspacePhpProxy() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'adsos-cms-php-'));
  const discuzClass = path.join(pluginsRoot, 'discuz', 'adsos4_publisher', 'adsos4_publisher.class.php');
  const wpPlugin = path.join(pluginsRoot, 'wordpress', 'adsos4-publisher', 'adsos4-publisher.php');

  const routerPhp = `<?php
declare(strict_types=1);
define('IN_DISCUZ', true);
define('ABSPATH', __DIR__ . '/');

// Minimal WordPress function stubs for user-space runtime verification
$GLOBALS['__wp_options'] = [
  'adsos4_publisher_settings' => [
    'display_origin' => 'https://display.example.test',
    'site_id' => 'site_wp_1',
    'default_zone_id' => 'zone_wp_1',
    'brand_id' => 'br_wp',
    'proxy_secret' => 'test_proxy_signing_secret_32bytes',
    'anti_adblock_proxy' => true,
  ],
];
function get_option($k, $d = []) { return $GLOBALS['__wp_options'][$k] ?? $d; }
function untrailingslashit($s) { return rtrim((string)$s, '/'); }
function rest_url($p = '') { return 'https://pub.example.test/wp-json/' . ltrim((string)$p, '/'); }
function wp_register_script() {}
function wp_enqueue_script() {}
function register_block_type() {}
function add_action() {}
function add_filter() {}
function add_shortcode() {}
function register_activation_hook() {}
function register_deactivation_hook() {}
function sanitize_key($k) { return preg_replace('/[^a-z0-9_\\-]/', '', strtolower((string)$k)); }
function sanitize_text_field($s) { return trim(strip_tags((string)$s)); }
function esc_attr($s) { return htmlspecialchars((string)$s, ENT_QUOTES, 'UTF-8'); }
function esc_url_raw($s) { return (string)$s; }
function esc_html($s) { return htmlspecialchars((string)$s, ENT_QUOTES, 'UTF-8'); }
function wp_json_encode($v) { return json_encode($v); }
function absint($v) { return abs((int)$v); }
function wp_unique_id($p = '') { static $n = 0; $n++; return (string)$p . $n; }
function wp_add_inline_script() {}
function wp_unslash($v) { return $v; }

require_once ${JSON.stringify(discuzClass)};
require_once ${JSON.stringify(wpPlugin)};

$uri = parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH);
header('Content-Type: application/json; charset=utf-8');

if ($uri === '/health') {
  echo json_encode(['ok' => true]);
  exit;
}

if ($uri === '/discuz/proxy') {
  $path = (string)($_GET['path'] ?? '');
  $method = strtoupper((string)($_SERVER['REQUEST_METHOD'] ?? 'GET'));
  $origin = (string)($_GET['origin'] ?? 'https://display.example.test');
  $out = plugin_adsos4_publisher::strictProxy($origin, 'br_dz', $method, $path, '', 'dz_secret_key', 'site_dz_1');
  http_response_code((int)$out['status']);
  echo $out['body'];
  exit;
}

if ($uri === '/wp/verify') {
  $settings = adsos4_get_settings();
  $_SERVER['REMOTE_ADDR'] = '203.0.113.55';
  $_SERVER['HTTP_USER_AGENT'] = 'AdsOS-CMS-Test/1.0';
  $allowOk = adsos4_allowed_proxy_spec('POST', '/v1/ad/request');
  $allowBad = adsos4_allowed_proxy_spec('POST', '/v1/internal/sync/brands');
  $allowTrav = adsos4_allowed_proxy_spec('GET', '/../etc/passwd');
  $signed = adsos4_build_signed_proxy_headers($settings, 'POST', '/v1/ad/request');
  $blockHtml = adsos4_render_zone_block(['zoneId' => 'zone_wp_99', 'width' => 300, 'height' => 250]);
  $nativeBlockHtml = adsos4_render_zone_block(['zoneId' => 'zone_wp_nat', 'format' => 'native_widget']);
  echo json_encode([
    'ok' => true,
    'allow_ok' => $allowOk,
    'allow_bad' => $allowBad,
    'allow_trav' => $allowTrav,
    'signed_headers' => $signed,
    'block_html' => $blockHtml,
    'native_block_html' => $nativeBlockHtml,
  ]);
  exit;
}

http_response_code(404);
echo json_encode(['ok' => false, 'error' => 'not_found']);
`;

  const routerPath = path.join(tmpDir, 'router.php');
  fs.writeFileSync(routerPath, routerPhp, 'utf8');
  const port = await findFreePort();
  const child = spawn('php', ['-S', `127.0.0.1:${port}`, routerPath], {
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  try {
    const base = `http://127.0.0.1:${port}`;
    await waitForHttp(`${base}/health`);

    // 1. Discuz proxy blocks disallowed path, traversal, empty origin, disallowed method, and handles OPTIONS 204
    const dzBadPath = await fetch(`${base}/discuz/proxy?path=${encodeURIComponent('/v1/internal/sync/brands')}`);
    assert.equal(dzBadPath.status, 403, `Discuz disallowed path status=${dzBadPath.status}`);

    const dzTrav = await fetch(`${base}/discuz/proxy?path=${encodeURIComponent('/../etc/passwd')}`);
    assert.equal(dzTrav.status, 403, `Discuz traversal status=${dzTrav.status}`);

    const dzEmptyOrigin = await fetch(`${base}/discuz/proxy?origin=&path=${encodeURIComponent('/v1/sdk/config')}`);
    assert.equal(dzEmptyOrigin.status, 403, `Discuz empty origin status=${dzEmptyOrigin.status}`);

    const dzBadMethod = await fetch(`${base}/discuz/proxy?path=${encodeURIComponent('/v1/sdk/config')}`, { method: 'DELETE' });
    assert.equal(dzBadMethod.status, 405, `Discuz disallowed method status=${dzBadMethod.status}`);

    const dzOpt = await fetch(`${base}/discuz/proxy?path=${encodeURIComponent('/v1/ad/request')}`, { method: 'OPTIONS' });
    assert.equal(dzOpt.status, 204, `Discuz OPTIONS status=${dzOpt.status}`);

    // 2. WordPress proxy allowlist + HMAC-SHA256 signing + Gutenberg block rendering
    const wpResp = await fetch(`${base}/wp/verify`);
    assert.equal(wpResp.status, 200);
    const wp = await wpResp.json();
    assert.ok(wp.allow_ok && wp.allow_ok.path === '/v1/ad/request', 'WordPress must allow /v1/ad/request');
    assert.ok(Array.isArray(wp.allow_bad) && wp.allow_bad.length === 0, 'WordPress must reject /v1/internal/sync/brands');
    assert.ok(Array.isArray(wp.allow_trav) && wp.allow_trav.length === 0, 'WordPress must reject path traversal');
    assert.match(wp.block_html, /data-zone="zone_wp_99"/);
    assert.match(wp.block_html, /width:300px;height:250px;.*overflow:hidden;.*background:transparent;color:inherit/);
    assert.match(wp.native_block_html, /data-adsos-presentation="native_widget"/);
    assert.match(wp.native_block_html, /width:100%;max-width:100%;(?:min-height:250px;)?background:transparent;color:inherit/);

    // Verify WordPress HMAC-SHA256 signature matches canonical server contract!
    const hdrs = wp.signed_headers;
    const ts = hdrs['X-AdsOS-Proxy-Timestamp'];
    const expectedSig = crypto
      .createHmac('sha256', 'test_proxy_signing_secret_32bytes')
      .update(`${ts}\nsite_wp_1\n203.0.113.55\nAdsOS-CMS-Test/1.0\nPOST\n/v1/ad/request`, 'utf8')
      .digest('hex');
    assert.equal(hdrs['X-AdsOS-Proxy-Signature'], expectedSig, 'WordPress proxy HMAC signature mismatch');
    assert.equal(hdrs['X-AdsOS-Proxy-Site-ID'], 'site_wp_1');
    console.log('[PASS] User-space PHP built-in server proxy allowlist + HMAC-SHA256 + block render verified');
  } finally {
    child.kill('SIGTERM');
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

async function testGhostNodePlugin() {
  const ghostIndex = path.join(pluginsRoot, 'ghost', 'adsos4-ghost', 'index.js');
  await execFileAsync(process.execPath, ['--check', ghostIndex]);
  const ghost = require(ghostIndex);
  const cfg = ghost.normalizeConfig({
    display_origin: 'https://display.example.test/',
    site_id: 'site_g1',
    zone_id: 'zone_g1',
    brand_id: 'br_g1',
    anti_adblock_proxy: true,
  });
  assert.equal(cfg.displayOrigin, 'https://display.example.test');
  const head = ghost.renderHeadSnippet(cfg);
  assert.match(head, /adsos4-universal\.js/);
  assert.match(head, /data-zone="zone_g1"/);

  const zoneHtml = ghost.adsos4ZoneHelper({ hash: { zone: 'zone_g2', width: 300, height: 250 } });
  assert.match(zoneHtml, /data-adsos-zone="zone_g2"/);

  const sig = ghost.signProxyRequest('sec_1', '1700000000', 'site_g1', '203.0.113.9', 'UA/1', 'POST', '/v1/ad/request');
  assert.match(sig, /^[0-9a-f]{64}$/);

  const badMethod = await ghost.strictTLSProxyRequest('https://display.example.test', '', 'DELETE', '/v1/ad/request', '');
  assert.equal(badMethod.status, 405);
  const badPath = await ghost.strictTLSProxyRequest('https://display.example.test', '', 'GET', '/v1/internal/sync/brands', '');
  assert.ok(badPath.status === 400 || badPath.status === 403);
  await assert.rejects(
    () => ghost.strictTLSProxyRequest('http://insecure.example.test', '', 'GET', '/v1/sdk/config', ''),
    /Strict TLS requires https/i,
  );
  console.log('[PASS] Ghost Node.js plugin syntax, snippet/helper render, HMAC & strict TLS/allowlist checks');
}

async function testShopifyUniversalDiscourseHalo() {
  // Shopify Liquid + JS + 10 locale JSONs + TOML
  const shopRoot = path.join(pluginsRoot, 'shopify', 'adsos4-shopify');
  const appEmbed = fs.readFileSync(path.join(shopRoot, 'blocks', 'adsos4-app-embed.liquid'), 'utf8');
  const zoneBlock = fs.readFileSync(path.join(shopRoot, 'blocks', 'adsos4-zone.liquid'), 'utf8');
  assert.match(appEmbed, /{% schema %}/);
  assert.match(appEmbed, /adsos4-embed\.js/);
  assert.match(zoneBlock, /{% schema %}/);
  assert.match(zoneBlock, /data-adsos-zone/);
  await execFileAsync(process.execPath, ['--check', path.join(shopRoot, 'assets', 'adsos4-embed.js')]);
  const locales = fs.readdirSync(path.join(shopRoot, 'locales')).filter((f) => f.endsWith('.json'));
  assert.equal(locales.length, 10, `expected 10 Shopify locales, got ${locales.length}`);
  for (const lf of locales) {
    JSON.parse(fs.readFileSync(path.join(shopRoot, 'locales', lf), 'utf8'));
  }
  assert.match(fs.readFileSync(path.join(shopRoot, 'shopify.app.toml'), 'utf8'), /adsos4/i);

  // Universal GTM
  const univRoot = path.join(pluginsRoot, 'universal');
  const gtmSample = JSON.parse(fs.readFileSync(path.join(univRoot, 'adsos4-gtm-container-sample.json'), 'utf8'));
  assert.ok(gtmSample && typeof gtmSample === 'object');
  const gtmTpl = fs.readFileSync(path.join(univRoot, 'adsos4-gtm-template.tpl'), 'utf8');
  assert.match(gtmTpl, /___INFO___/);
  assert.match(gtmTpl, /___SANDBOXED_JS_FOR_WEB_TEMPLATE___/);
  const snippet = fs.readFileSync(path.join(univRoot, 'adsos4-universal-snippet.html'), 'utf8');
  assert.match(snippet, /adsos4-universal\.js/);
  assert.match(snippet, /<ins class="adsos-slot"/, 'Universal snippet must include Revive-style declarative <ins class="adsos-slot">');
  assert.match(snippet, /background:transparent;color:inherit/, 'Universal snippet must support light/dark transparent inheritance');

  // Commercial CMS Upgrades: Forum post-floor native display (Discourse, Discuz!, XenForo) + light/dark transparent slots
  const discRoot = path.join(pluginsRoot, 'discourse', 'discourse-adsos4');
  assert.match(fs.readFileSync(path.join(discRoot, 'plugin.rb'), 'utf8'), /adsos4/i);
  assert.match(fs.readFileSync(path.join(discRoot, 'config', 'settings.yml'), 'utf8'), /adsos4/i);
  const discInitSrc = fs.readFileSync(path.join(discRoot, 'assets', 'javascripts', 'discourse', 'initializers', 'adsos4.js'), 'utf8');
  assert.match(discInitSrc, /adsos4-forum-floor/);
  assert.match(discInitSrc, /official-forum-floor-native/);
  assert.match(discInitSrc, /background:transparent;color:inherit/);

  const discuzSrc = fs.readFileSync(path.join(pluginsRoot, 'discuz', 'adsos4_publisher', 'adsos4_publisher.class.php'), 'utf8');
  assert.match(discuzSrc, /adsos4-forum-floor/);
  assert.match(discuzSrc, /official-forum-floor-native/);

  const xenforoTpl = fs.readFileSync(path.join(pluginsRoot, 'xenforo', 'AdsOS4-Publisher', '_data', 'templates.xml'), 'utf8');
  assert.match(xenforoTpl, /adsos4-forum-floor/);
  assert.match(xenforoTpl, /official-forum-floor-native/);

  const shopEmbedSrc = fs.readFileSync(path.join(shopRoot, 'assets', 'adsos4-embed.js'), 'utf8');
  assert.match(shopEmbedSrc, /ins\.adsos-slot/, 'Shopify adsos4-embed.js must support Revive <ins class="adsos-slot"> Auto-SPC');
  assert.match(zoneBlock, /background:transparent;color:inherit/, 'Shopify zone Liquid block must support light/dark transparent slots');

  const drupalBlock = fs.readFileSync(path.join(pluginsRoot, 'drupal', 'adsos4_publisher', 'src', 'Plugin', 'Block', 'Adsos4ZoneBlock.php'), 'utf8');
  assert.match(drupalBlock, /data-adsos-presentation/);
  assert.match(drupalBlock, /background:transparent;color:inherit/);

  // Halo (Java + YAML)
  const haloRoot = path.join(pluginsRoot, 'halo', 'plugin-adsos4');
  assert.match(fs.readFileSync(path.join(haloRoot, 'plugin.yaml'), 'utf8'), /adsos4/i);
  assert.match(fs.readFileSync(path.join(haloRoot, 'settings.yaml'), 'utf8'), /adsos4/i);
  assert.match(fs.readFileSync(path.join(haloRoot, 'src', 'main', 'java', 'run', 'halo', 'adsos4', 'Adsos4HaloProxy.java'), 'utf8'), /HmacSHA256/);

  // WordPress block-editor.js syntax & block.json
  await execFileAsync(process.execPath, ['--check', path.join(pluginsRoot, 'wordpress', 'adsos4-publisher', 'block-editor.js')]);
  JSON.parse(fs.readFileSync(path.join(pluginsRoot, 'wordpress', 'adsos4-publisher', 'block.json'), 'utf8'));

  // Verify all 10 packaged CMS plugin ZIP archives have valid PK\x03\x04 magic bytes
  const expectedZips = [
    'wordpress/adsos4-publisher.zip',
    'drupal/adsos4_publisher.zip',
    'joomla5/plg_system_adsos4.zip',
    'xenforo/AdsOS4-Publisher.zip',
    'typecho/Adsos4Publisher.zip',
    'zblog/adsos4_publisher.zip',
    'discuz/adsos4_publisher.zip',
    'ghost/adsos4-ghost.zip',
    'shopify/adsos4-shopify.zip',
    'discourse/discourse-adsos4.zip',
    'halo/plugin-adsos4.zip',
  ];
  for (const relZip of expectedZips) {
    const fd = fs.openSync(path.join(pluginsRoot, relZip), 'r');
    const buf = Buffer.alloc(4);
    fs.readSync(fd, buf, 0, 4, 0);
    fs.closeSync(fd);
    assert.equal(buf[0], 0x50, `${relZip} invalid zip magic`);
    assert.equal(buf[1], 0x4b, `${relZip} invalid zip magic`);
  }
  console.log(`[PASS] Shopify Liquid (10 locales), Universal GTM, Discourse, Halo & ${expectedZips.length} plugin ZIPs verified`);
}

async function main() {
  await lintPhpPlugins();
  await testUserspacePhpProxy();
  await testGhostNodePlugin();
  await testShopifyUniversalDiscourseHalo();
  console.log('ALL 11 CMS PLUGINS CHECKS PASSED');
}

main().catch((err) => {
  console.error('FAIL:', err);
  process.exit(1);
});
