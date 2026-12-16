<?php
/**
 * AdsOS 4.0 Typecho Action Handler — HMAC-Signed Strict-TLS First-Party Proxy & /ads.txt Sync (MIT License).
 */
declare(strict_types=1);

namespace TypechoPlugin\Adsos4Publisher;

if (!defined('__TYPECHO_ROOT_DIR__')) {
    exit;
}

use Typecho\Widget;
use Widget\ActionInterface;

class Action extends Widget implements ActionInterface
{
    public const LICENSE = 'MIT';

    public function action(): void
    {
        $mode = (string) $this->request->get('do', 'proxy');
        if ($mode === 'ads-txt') {
            $this->adsTxt();
            return;
        }
        $this->proxy();
    }

    public function adsTxt(): void
    {
        $this->response->setContentType('text/plain; charset=utf-8');
        echo Plugin::syncAdsTxt();
    }

    public function proxy(): void
    {
        $cfg = Plugin::getSettings();
        if (empty($cfg['anti_adblock_proxy'])) {
            $this->response->setStatus(403);
            $this->response->throwJson(['ok' => false, 'error' => 'proxy_disabled']);
            return;
        }
        $path = (string) $this->request->get('path', '');
        $method = strtoupper((string) ($_SERVER['REQUEST_METHOD'] ?? 'GET'));
        $raw = $method === 'POST' ? (string) file_get_contents('php://input') : '';
        $out = Plugin::strictProxy(
            $cfg['display_origin'],
            $cfg['brand_id'],
            $method,
            $path,
            $raw,
            $cfg['proxy_secret'],
            $cfg['site_id']
        );
        $this->response->setStatus((int) $out['status']);
        if ((int) $out['status'] !== 204) {
            $this->response->setContentType((string) ($out['content_type'] ?? 'application/json'));
            echo $out['body'];
        }
    }
}
