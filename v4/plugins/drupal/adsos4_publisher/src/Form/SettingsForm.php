<?php
/**
 * AdsOS 4.0 Settings Form for Drupal 10/11 (MIT License).
 */
declare(strict_types=1);

namespace Drupal\adsos4_publisher\Form;

use Drupal\Core\Form\ConfigFormBase;
use Drupal\Core\Form\FormStateInterface;

class SettingsForm extends ConfigFormBase {
  public const LICENSE = 'MIT';

  protected function getEditableConfigNames(): array {
    return ['adsos4_publisher.settings'];
  }

  public function getFormId(): string {
    return 'adsos4_publisher_settings_form';
  }

  public function buildForm(array $form, FormStateInterface $form_state): array {
    $cfg = $this->config('adsos4_publisher.settings');
    $form['display_origin'] = [
      '#type' => 'url',
      '#title' => $this->t('Display Origin URL'),
      '#default_value' => (string) ($cfg->get('display_origin') ?? ''),
    ];
    $form['publisher_api_origin'] = [
      '#type' => 'url',
      '#title' => $this->t('Publisher API Origin URL'),
      '#default_value' => (string) ($cfg->get('publisher_api_origin') ?? ''),
    ];
    $form['brand_id'] = [
      '#type' => 'textfield',
      '#title' => $this->t('Brand ID (optional; empty uses host routing)'),
      '#default_value' => (string) ($cfg->get('brand_id') ?? ''),
    ];
    $form['proxy_secret'] = [
      '#type' => 'textfield',
      '#title' => $this->t('Proxy HMAC Secret'),
      '#default_value' => (string) ($cfg->get('proxy_secret') ?? ''),
    ];
    $form['site_id'] = [
      '#type' => 'textfield',
      '#title' => $this->t('Site ID'),
      '#default_value' => (string) ($cfg->get('site_id') ?? ''),
    ];
    $form['default_zone_id'] = [
      '#type' => 'textfield',
      '#title' => $this->t('Default Zone ID'),
      '#default_value' => (string) ($cfg->get('default_zone_id') ?? ''),
    ];
    $form['locale'] = [
      '#type' => 'textfield',
      '#title' => $this->t('Locale'),
      '#default_value' => (string) ($cfg->get('locale') ?? 'auto'),
    ];
    $form['cmp_enabled'] = [
      '#type' => 'checkbox',
      '#title' => $this->t('Enable Built-In Privacy CMP'),
      '#default_value' => $cfg->get('cmp_enabled') !== NULL ? (bool) $cfg->get('cmp_enabled') : TRUE,
    ];
    $form['cmp_mode'] = [
      '#type' => 'select',
      '#title' => $this->t('CMP Mode'),
      '#options' => ['auto' => 'Auto', 'modal' => 'Modal', 'off' => 'Off'],
      '#default_value' => (string) ($cfg->get('cmp_mode') ?? 'auto'),
    ];
    $form['anti_adblock_proxy'] = [
      '#type' => 'checkbox',
      '#title' => $this->t('Enable Strict-TLS First-Party Proxy'),
      '#default_value' => $cfg->get('anti_adblock_proxy') !== NULL ? (bool) $cfg->get('anti_adblock_proxy') : TRUE,
    ];
    return parent::buildForm($form, $form_state);
  }

  public function submitForm(array &$form, FormStateInterface $form_state): void {
    $this->config('adsos4_publisher.settings')
      ->set('display_origin', rtrim((string) $form_state->getValue('display_origin'), '/'))
      ->set('publisher_api_origin', rtrim((string) $form_state->getValue('publisher_api_origin'), '/'))
      ->set('brand_id', trim((string) $form_state->getValue('brand_id')))
      ->set('proxy_secret', trim((string) $form_state->getValue('proxy_secret')))
      ->set('site_id', trim((string) $form_state->getValue('site_id')))
      ->set('default_zone_id', trim((string) $form_state->getValue('default_zone_id')))
      ->set('locale', trim((string) $form_state->getValue('locale')))
      ->set('cmp_enabled', (bool) $form_state->getValue('cmp_enabled'))
      ->set('cmp_mode', (string) $form_state->getValue('cmp_mode'))
      ->set('anti_adblock_proxy', (bool) $form_state->getValue('anti_adblock_proxy'))
      ->save();
    parent::submitForm($form, $form_state);
  }
}
