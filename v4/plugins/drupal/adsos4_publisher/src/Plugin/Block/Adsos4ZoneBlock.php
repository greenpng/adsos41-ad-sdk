<?php
/**
 * AdsOS 4.0 Zone Block Plugin for Drupal 10/11 (MIT License).
 */
declare(strict_types=1);

namespace Drupal\adsos4_publisher\Plugin\Block;

use Drupal\Core\Block\BlockBase;
use Drupal\Core\Form\FormStateInterface;

/**
 * Provides an AdsOS 4 Ad Zone block.
 *
 * @Block(
 *   id = "adsos4_zone_block",
 *   admin_label = @Translation("AdsOS 4 Ad Zone")
 * )
 */
class Adsos4ZoneBlock extends BlockBase {
  public const LICENSE = 'MIT';

  public function defaultConfiguration(): array {
    return [
      'zone_id' => '',
      'width' => 300,
      'height' => 250,
      'format' => 'banner',
      'sandbox' => TRUE,
    ] + parent::defaultConfiguration();
  }

  public function blockForm($form, FormStateInterface $form_state): array {
    $cfg = $this->getConfiguration();
    $form['zone_id'] = [
      '#type' => 'textfield',
      '#title' => $this->t('Zone ID'),
      '#default_value' => $cfg['zone_id'] ?? '',
    ];
    $form['format'] = [
      '#type' => 'select',
      '#title' => $this->t('Ad Format'),
      '#options' => [
        'banner' => 'Banner',
        'sticky_bar' => 'Sticky Bar',
        'interstitial_countdown' => 'Interstitial Countdown',
        'rewarded_card' => 'Rewarded Card',
        'takeover' => 'Takeover',
        'native_widget' => 'Native Widget',
        'dpa' => 'DPA Product Carousel',
        'in_page_push' => 'In-Page Push',
        'out_stream' => 'Out-Stream Video',
        'slider' => 'Slider',
      ],
      '#default_value' => $cfg['format'] ?? 'banner',
    ];
    $form['width'] = [
      '#type' => 'number',
      '#title' => $this->t('Width (px)'),
      '#default_value' => $cfg['width'] ?? 300,
    ];
    $form['height'] = [
      '#type' => 'number',
      '#title' => $this->t('Height (px)'),
      '#default_value' => $cfg['height'] ?? 250,
    ];
    $form['sandbox'] = [
      '#type' => 'checkbox',
      '#title' => $this->t('Sandbox Creative'),
      '#default_value' => $cfg['sandbox'] ?? TRUE,
    ];
    return $form;
  }

  public function blockSubmit($form, FormStateInterface $form_state): void {
    $this->configuration['zone_id'] = trim((string) $form_state->getValue('zone_id'));
    $this->configuration['format'] = (string) $form_state->getValue('format');
    $this->configuration['width'] = (int) $form_state->getValue('width');
    $this->configuration['height'] = (int) $form_state->getValue('height');
    $this->configuration['sandbox'] = (bool) $form_state->getValue('sandbox');
  }

  public function build(): array {
    $blockCfg = $this->getConfiguration();
    $settings = \adsos4_publisher_get_settings();
    $zoneId = trim((string) ($blockCfg['zone_id'] ?: $settings['default_zone_id']));
    if ($zoneId === '') {
      return [];
    }
    $fmt = (string) ($blockCfg['format'] ?? 'banner');
    $isFluid = in_array(strtolower($fmt), ['native', 'native_widget', 'native_feed', 'native_content', 'dpa', 'carousel', 'out_stream'], TRUE);
    $isSticky = strtolower($fmt) === 'sticky_bar';
    $slotStyle = $isSticky
      ? 'position:relative;width:100%;max-width:100%;min-height:0px;background:transparent;color:inherit;box-sizing:border-box;'
      : ($isFluid
        ? 'position:relative;width:100%;max-width:100%;min-height:250px;background:transparent;color:inherit;margin:12px auto;box-sizing:border-box;'
        : sprintf(
          'position:relative;width:%dpx;height:%dpx;min-height:%dpx;max-width:100%%;overflow:hidden;background:transparent;color:inherit;margin:12px auto;box-sizing:border-box;',
          max(1, (int) ($blockCfg['width'] ?? 300)),
          max(1, (int) ($blockCfg['height'] ?? 250)),
          max(1, (int) ($blockCfg['height'] ?? 250))
        ));
    $attrs = [
      'class' => ['adsos4-zone'],
      'data-adsos-zone' => $zoneId,
      'data-adsos-site' => $settings['site_id'],
      'data-adsos-format' => $fmt,
      'data-adsos-presentation' => $fmt,
      'data-adsos-locale' => $settings['locale'],
      'style' => $slotStyle,
    ];
    if ($settings['brand_id'] !== '') {
      $attrs['data-adsos-brand'] = $settings['brand_id'];
    }
    return [
      '#type' => 'html_tag',
      '#tag' => 'div',
      '#attributes' => $attrs,
    ];
  }
}
