<?php
/**
 * AdsOS 4.0 Joomla 5 Service Provider (MIT License).
 */
declare(strict_types=1);

\defined('_JEXEC') or die;

use AdsOS4\Plugin\System\Adsos4\Extension\Adsos4;
use Joomla\CMS\Extension\PluginInterface;
use Joomla\CMS\Factory;
use Joomla\CMS\Plugin\PluginHelper;
use Joomla\DI\Container;
use Joomla\DI\ServiceProviderInterface;
use Joomla\Event\DispatcherInterface;

return new class () implements ServiceProviderInterface {
    public function register(Container $container): void
    {
        $container->set(
            PluginInterface::class,
            static function (Container $container): PluginInterface {
                $plugin = new Adsos4(
                    $container->get(DispatcherInterface::class),
                    (array) PluginHelper::getPlugin('system', 'adsos4')
                );
                $plugin->setApplication(Factory::getApplication());
                return $plugin;
            }
        );
    }
};
