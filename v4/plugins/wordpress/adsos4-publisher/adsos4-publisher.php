<?php
/**
 * Plugin Name: AdsOS 4 Publisher
 * Plugin URI: https://adsos.example/plugins/wordpress
 * Description: Official AdsOS 4 publisher plugin providing Gutenberg blocks, [adsos4_zone] & [adsos_zone] shortcodes, automatic /ads.txt sync, and HMAC-signed strict-TLS first-party anti-adblock proxying.
 * Version: 4.16.0
 * Requires at least: 6.2
 * Requires PHP: 8.0
 * Author: AdsOS Operations
 * License: MIT
 * Text Domain: adsos4-publisher
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

define( 'ADSOS4_PUBLISHER_VERSION', '4.16.0' );
define( 'ADSOS4_OPTION_KEY', 'adsos4_publisher_settings' );
define( 'ADSOS4_ADS_TXT_OPTION', 'adsos4_publisher_ads_txt_cache' );

function adsos4_bundled_config(): array {
	$cfg_file = __DIR__ . '/adsos4-config.json';
	if ( ! file_exists( $cfg_file ) ) {
		return array();
	}
	$parsed = json_decode( (string) file_get_contents( $cfg_file ), true );
	return is_array( $parsed ) ? $parsed : array();
}

function adsos4_hydrate_from_bundled_config( array $merged ): array {
	$bundled = adsos4_bundled_config();
	if ( empty( $bundled ) ) {
		return $merged;
	}
	$string_map = array(
		'display_origin'          => array( 'display_origin', 'sdk_origin' ),
		'sdk_origin'              => array( 'sdk_origin', 'cdn_origin' ),
		'cdn_origin'              => array( 'cdn_origin', 'sdk_origin' ),
		'sdk_url'                 => array( 'sdk_url' ),
		'universal_sdk_url'       => array( 'universal_sdk_url' ),
		'sri_sha384'              => array( 'sri_sha384', 'sdk_sri' ),
		'universal_sri_sha384'    => array( 'universal_sri_sha384' ),
		'probe_script_url'        => array( 'probe_script_url', 'probeScriptUrl', 'probe_url' ),
		'events_origin'           => array( 'events_origin', 'eventsOrigin' ),
		'publisher_api_origin'    => array( 'publisher_api_origin' ),
		'site_id'                 => array( 'site_id' ),
		'default_zone_id'         => array( 'default_zone_id', 'zone_id' ),
		'brand_id'                => array( 'brand_id' ),
		'proxy_secret'            => array( 'proxy_secret' ),
		'tracker_id'              => array( 'tracker_id' ),
		'tracker_secret'          => array( 'tracker_secret' ),
		'commission_amount_basis' => array( 'commission_amount_basis' ),
	);
	foreach ( $string_map as $target_key => $source_keys ) {
		if ( '' !== trim( (string) ( $merged[ $target_key ] ?? '' ) ) ) {
			continue;
		}
		foreach ( $source_keys as $src_key ) {
			if ( isset( $bundled[ $src_key ] ) && '' !== trim( (string) $bundled[ $src_key ] ) ) {
				$merged[ $target_key ] = trim( (string) $bundled[ $src_key ] );
				break;
			}
		}
	}
	if ( ( '' === (string) ( $merged['locale'] ?? '' ) || 'auto' === (string) $merged['locale'] ) && ! empty( $bundled['locale'] ) ) {
		$merged['locale'] = trim( (string) $bundled['locale'] );
	}
	if ( ! empty( $bundled['cmp_mode'] ) && ( '' === (string) ( $merged['cmp_mode'] ?? '' ) || 'auto' === (string) $merged['cmp_mode'] ) ) {
		$merged['cmp_mode'] = sanitize_key( (string) $bundled['cmp_mode'] );
	}
	return $merged;
}

function adsos4_normalize_commission_basis( string $basis ): string {
	$norm = strtolower( trim( $basis ) );
	return 'order_total_gross' === $norm ? 'order_total_gross' : 'net_merchandise_ex_tax_shipping';
}

function adsos4_get_settings(): array {
	$defaults = array(
		'display_origin'          => '',
		'sdk_origin'              => '',
		'cdn_origin'              => '',
		'sdk_url'                 => '',
		'universal_sdk_url'       => '',
		'sri_sha384'              => '',
		'universal_sri_sha384'    => '',
		'probe_script_url'        => '',
		'events_origin'           => '',
		'publisher_api_origin'    => '',
		'site_id'                 => '',
		'default_zone_id'         => '',
		'brand_id'                => '',
		'proxy_secret'            => '',
		'tracker_id'              => '',
		'tracker_secret'          => '',
		'commission_amount_basis' => 'net_merchandise_ex_tax_shipping',
		'locale'                  => 'auto',
		'cmp_enabled'             => true,
		'cmp_mode'                => 'auto',
		'ads_txt_url'             => '',
		'anti_adblock_proxy'      => true,
		'zone_positions'          => array(
			'header'     => '',
			'in_content' => '',
			'footer'     => '',
		),
	);
	$saved    = get_option( ADSOS4_OPTION_KEY, array() );
	if ( ! is_array( $saved ) ) {
		$saved = array();
	}
	$merged                            = array_merge( $defaults, $saved );
	$merged                            = adsos4_hydrate_from_bundled_config( $merged );
	$merged['commission_amount_basis'] = adsos4_normalize_commission_basis( (string) ( $merged['commission_amount_basis'] ?? '' ) );
	return $merged;
}

function adsos4_resolve_sdk_asset( array $settings ): array {
	$display_origin = untrailingslashit( trim( (string) ( $settings['display_origin'] ?? '' ) ) );
	$script_origin  = untrailingslashit( trim( (string) ( ( $settings['sdk_origin'] ?? '' ) ?: ( $settings['cdn_origin'] ?? '' ) ?: $display_origin ) ) );
	$sdk_url        = trim( (string) ( $settings['sdk_url'] ?? '' ) );
	$uni_url        = trim( (string) ( $settings['universal_sdk_url'] ?? '' ) );
	$primary_url    = '' !== $sdk_url ? $sdk_url : $uni_url;
	$sri            = '' !== $sdk_url
		? trim( (string) ( $settings['sri_sha384'] ?? '' ) )
		: trim( (string) ( ( $settings['universal_sri_sha384'] ?? '' ) ?: ( $settings['sri_sha384'] ?? '' ) ) );
	$sdk_path       = '/sdk/adsos.js';
	if ( '' !== $primary_url ) {
		$parsed_path = (string) parse_url( $primary_url, PHP_URL_PATH );
		if ( '' !== $parsed_path && 0 === strpos( $parsed_path, '/sdk/' ) && false === strpos( $parsed_path, '..' ) ) {
			$sdk_path = $parsed_path;
		}
	}
	if ( ! empty( $settings['anti_adblock_proxy'] ) ) {
		$src = rest_url( 'adsos4/v1/proxy' . $sdk_path );
	} else {
		$src = '' !== $primary_url ? $primary_url : ( $script_origin . '/sdk/adsos.js' );
	}
	return array(
		'src'           => $src,
		'sri'           => $sri,
		'script_origin' => $script_origin,
		'sdk_url'       => $primary_url,
	);
}

function adsos4_add_script_sri_attrs( string $tag, string $handle, string $src ): string {
	if ( 'adsos4-websdk' !== $handle ) {
		return $tag;
	}
	$asset = adsos4_resolve_sdk_asset( adsos4_get_settings() );
	$sri   = trim( (string) ( $asset['sri'] ?? '' ) );
	if ( '' === $sri || false !== strpos( $tag, 'integrity=' ) ) {
		return $tag;
	}
	$inject = sprintf( ' integrity="%s" crossorigin="anonymous"', esc_attr( $sri ) );
	return preg_replace( '/<script\b/', '<script' . $inject, $tag, 1 ) ?: $tag;
}
add_filter( 'script_loader_tag', 'adsos4_add_script_sri_attrs', 10, 3 );

function adsos4_register_assets_and_block(): void {
	$settings = adsos4_get_settings();
	$origin   = untrailingslashit( trim( (string) $settings['display_origin'] ) );
	if ( '' !== $origin ) {
		$asset   = adsos4_resolve_sdk_asset( $settings );
		$sdk_src = (string) $asset['src'];
		wp_register_script( 'adsos4-websdk', esc_url_raw( $sdk_src ), array(), ADSOS4_PUBLISHER_VERSION, true );
		if ( ! empty( $settings['cmp_enabled'] ) && 'off' !== (string) $settings['cmp_mode'] ) {
			$cmp_origin = (string) ( $asset['script_origin'] ?: $origin );
			$cmp_src    = ! empty( $settings['anti_adblock_proxy'] )
				? rest_url( 'adsos4/v1/proxy/sdk/adsos-cmp.js' )
				: $cmp_origin . '/sdk/adsos-cmp.js';
			wp_register_script( 'adsos4-cmp', esc_url_raw( $cmp_src ), array(), ADSOS4_PUBLISHER_VERSION, true );
		}
	}
	register_block_type(
		__DIR__ . '/block.json',
		array(
			'render_callback' => 'adsos4_render_zone_block',
		)
	);
}
add_action( 'init', 'adsos4_register_assets_and_block' );

function adsos4_render_zone_block( array $attributes = array(), string $content = '' ): string {
	$settings = adsos4_get_settings();
	$zone_id  = '';
	if ( ! empty( $attributes['zoneId'] ) ) {
		$zone_id = sanitize_text_field( (string) $attributes['zoneId'] );
	} elseif ( ! empty( $attributes['id'] ) ) {
		$zone_id = sanitize_text_field( (string) $attributes['id'] );
	} elseif ( ! empty( $settings['default_zone_id'] ) ) {
		$zone_id = sanitize_text_field( (string) $settings['default_zone_id'] );
	}
	if ( '' === $zone_id ) {
		return '';
	}
	$width    = isset( $attributes['width'] ) ? absint( $attributes['width'] ) : 300;
	$height   = isset( $attributes['height'] ) ? absint( $attributes['height'] ) : 250;
	$format   = isset( $attributes['format'] ) ? sanitize_key( (string) $attributes['format'] ) : 'banner';
	$sandbox  = isset( $attributes['sandbox'] ) ? (bool) $attributes['sandbox'] : true;
	$origin   = untrailingslashit( trim( (string) $settings['display_origin'] ) );
	if ( '' === $origin ) {
		return '';
	}
	$site_id     = sanitize_text_field( (string) $settings['site_id'] );
	$brand_id    = sanitize_text_field( (string) $settings['brand_id'] );
	$locale      = sanitize_text_field( (string) ( $settings['locale'] ?: 'auto' ) );
	$cmp_enabled = ! empty( $settings['cmp_enabled'] );
	$cmp_mode    = $cmp_enabled ? sanitize_key( (string) ( $settings['cmp_mode'] ?: 'auto' ) ) : 'off';
	$pub_api     = untrailingslashit( trim( (string) $settings['publisher_api_origin'] ) );
	// Note: AdsOS.init appends /v1/ad/request & /v1/events/batch to endpoint,
	// so /wp-json/adsos4/v1/proxy resolves to /wp-json/adsos4/v1/proxy/v1/ad/request.
	$endpoint = ! empty( $settings['anti_adblock_proxy'] ) ? untrailingslashit( rest_url( 'adsos4/v1/proxy' ) ) : $origin;
	if ( 'off' !== $cmp_mode ) {
		wp_enqueue_script( 'adsos4-cmp' );
	}
	wp_enqueue_script( 'adsos4-websdk' );

	$slot_id   = wp_unique_id( 'adsos-slot-' );
	$probe_url = ! empty( $attributes['probeUrl'] )
		? esc_url_raw( (string) $attributes['probeUrl'] )
		: esc_url_raw( trim( (string) ( $settings['probe_script_url'] ?? '' ) ) );
	$events_origin = ! empty( $attributes['eventsOrigin'] )
		? esc_url_raw( (string) $attributes['eventsOrigin'] )
		: esc_url_raw( trim( (string) ( $settings['events_origin'] ?? '' ) ) );
	$init_args = array(
		'endpoint'           => $endpoint,
		'zoneId'             => $zone_id,
		'siteId'             => $site_id,
		'publisherApiOrigin' => $pub_api,
		'locale'             => $locale,
		'cmpMode'            => $cmp_mode,
		'cmpEnabled'         => $cmp_enabled,
		'antiAdblockProxy'   => ! empty( $settings['anti_adblock_proxy'] ),
		'format'             => $format,
		'renderOptions'      => array( 'sandbox' => $sandbox ),
		'slot'               => '#' . $slot_id,
	);
	if ( '' !== $brand_id ) {
		$init_args['brandId'] = $brand_id;
	}
	if ( '' !== $probe_url ) {
		$init_args['probeScriptUrl'] = $probe_url;
	}
	if ( '' !== $events_origin ) {
		$init_args['eventsOrigin'] = $events_origin;
	}
	$init_js = sprintf(
		'window.addEventListener("DOMContentLoaded",function(){' .
		'var cmpMode=%s,locale=%s,cfg=%s;' .
		'if(cmpMode!=="off"&&window.AdsosCMP){window.AdsosCMP.init({locale:locale,autoOpen:cmpMode==="modal"});}' .
		'if(window.AdsOS){cfg.consent=(window.AdsosCMP?window.AdsosCMP.getConsent():undefined);window.AdsOS.init(cfg);}' .
		'});',
		wp_json_encode( $cmp_mode ),
		wp_json_encode( $locale ),
		wp_json_encode( $init_args )
	);
	wp_add_inline_script( 'adsos4-websdk', $init_js );

	$is_fluid = in_array( strtolower( $format ), array( 'native', 'native_widget', 'native_feed', 'native_content', 'dpa', 'carousel', 'out_stream' ), true );
	$is_sticky = 'sticky_bar' === strtolower( $format );
	$slot_style = $is_sticky
		? 'position:relative;width:100%;max-width:100%;min-height:0px;background:transparent;color:inherit;box-sizing:border-box;'
		: ( $is_fluid
			? 'position:relative;width:100%;max-width:100%;min-height:250px;background:transparent;color:inherit;margin:12px auto;box-sizing:border-box;'
			: sprintf( 'position:relative;width:%dpx;height:%dpx;max-width:100%%;min-height:%dpx;overflow:hidden;background:transparent;color:inherit;margin:12px auto;box-sizing:border-box;', max( 1, $width ), max( 1, $height ), max( 1, $height ) ) );
	$pres_attr = $is_fluid ? sprintf( ' data-adsos-presentation="%s"', esc_attr( 'native' === strtolower( $format ) ? 'native_widget' : $format ) ) : '';
	$extra_attrs = '';
	if ( ! empty( $attributes['companionGroup'] ) ) {
		$extra_attrs .= sprintf( ' data-adsos-companion-group="%s"', esc_attr( sanitize_text_field( (string) $attributes['companionGroup'] ) ) );
	}
	if ( isset( $attributes['lazyMargin'] ) && '' !== (string) $attributes['lazyMargin'] ) {
		$extra_attrs .= sprintf( ' data-adsos-lazy-margin="%s"', esc_attr( (string) absint( $attributes['lazyMargin'] ) ) );
	}
	if ( '' !== $events_origin ) {
		$extra_attrs .= sprintf( ' data-adsos-events-origin="%s"', esc_attr( $events_origin ) );
	}
	if ( '' !== $probe_url ) {
		$extra_attrs .= sprintf( ' data-adsos-probe="%s"', esc_attr( $probe_url ) );
	}
	if ( ! empty( $attributes['sdkUrl'] ) ) {
		$extra_attrs .= sprintf( ' data-adsos-sdk-url="%s"', esc_attr( esc_url_raw( (string) $attributes['sdkUrl'] ) ) );
	}
	if ( ! empty( $attributes['sdkSri'] ) ) {
		$extra_attrs .= sprintf( ' data-adsos-sdk-sri="%s"', esc_attr( sanitize_text_field( (string) $attributes['sdkSri'] ) ) );
	}

	return sprintf(
		'<div id="%s" class="adsos4-zone" data-brand="%s" data-adsos-brand="%s" data-zone="%s" data-adsos-zone="%s" data-site="%s" data-adsos-site="%s" data-adsos-endpoint="%s" data-locale="%s" data-cmp="%s" data-format="%s"%s%s style="%s"></div>',
		esc_attr( $slot_id ),
		esc_attr( $brand_id ),
		esc_attr( $brand_id ),
		esc_attr( $zone_id ),
		esc_attr( $zone_id ),
		esc_attr( $site_id ),
		esc_attr( $site_id ),
		esc_attr( $endpoint ),
		esc_attr( $locale ),
		esc_attr( $cmp_mode ),
		esc_attr( $format ),
		$pres_attr,
		$extra_attrs,
		esc_attr( $slot_style )
	);
}

function adsos4_shortcode_zone( $atts ): string {
	$parsed  = shortcode_atts(
		array(
			'id'     => '',
			'zone'   => '',
			'width'  => 300,
			'height' => 250,
			'format' => 'banner',
		),
		$atts,
		'adsos4_zone'
	);
	$zone_id = '' !== trim( (string) $parsed['id'] ) ? $parsed['id'] : $parsed['zone'];
	return adsos4_render_zone_block(
		array(
			'zoneId' => $zone_id,
			'width'  => (int) $parsed['width'],
			'height' => (int) $parsed['height'],
			'format' => $parsed['format'],
		)
	);
}
add_shortcode( 'adsos_zone', 'adsos4_shortcode_zone' );
add_shortcode( 'adsos4_zone', 'adsos4_shortcode_zone' );

function adsos4_inject_position_content( string $content ): string {
	if ( is_admin() || ! is_singular() || ! in_the_loop() || ! is_main_query() ) {
		return $content;
	}
	$settings = adsos4_get_settings();
	$pos      = is_array( $settings['zone_positions'] ?? null ) ? $settings['zone_positions'] : array();
	$zone_id  = sanitize_text_field( (string) ( $pos['in_content'] ?? '' ) );
	if ( '' === $zone_id ) {
		return $content;
	}
	return $content . adsos4_render_zone_block( array( 'zoneId' => $zone_id ) );
}
add_filter( 'the_content', 'adsos4_inject_position_content' );

function adsos4_inject_position_footer(): void {
	if ( is_admin() ) {
		return;
	}
	$settings = adsos4_get_settings();
	$pos      = is_array( $settings['zone_positions'] ?? null ) ? $settings['zone_positions'] : array();
	$zone_id  = sanitize_text_field( (string) ( $pos['footer'] ?? '' ) );
	if ( '' !== $zone_id ) {
		echo adsos4_render_zone_block( array( 'zoneId' => $zone_id, 'format' => 'sticky_bar', 'width' => 728, 'height' => 90 ) ); // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped
	}
}
add_action( 'wp_footer', 'adsos4_inject_position_footer' );

/**
 * Native WordPress Admin Settings Page.
 */
function adsos4_register_admin_settings(): void {
	register_setting(
		'adsos4_publisher_group',
		ADSOS4_OPTION_KEY,
		array(
			'sanitize_callback' => 'adsos4_sanitize_settings',
		)
	);
}
add_action( 'admin_init', 'adsos4_register_admin_settings' );

function adsos4_sanitize_settings( $input ): array {
	$raw = is_array( $input ) ? $input : array();
	$pos = is_array( $raw['zone_positions'] ?? null ) ? $raw['zone_positions'] : array();
	return array(
		'display_origin'          => esc_url_raw( trim( (string) ( $raw['display_origin'] ?? '' ) ) ),
		'publisher_api_origin'    => esc_url_raw( trim( (string) ( $raw['publisher_api_origin'] ?? '' ) ) ),
		'brand_id'                => sanitize_text_field( (string) ( $raw['brand_id'] ?? '' ) ),
		'site_id'                 => sanitize_text_field( (string) ( $raw['site_id'] ?? '' ) ),
		'default_zone_id'         => sanitize_text_field( (string) ( $raw['default_zone_id'] ?? '' ) ),
		'proxy_secret'            => sanitize_text_field( (string) ( $raw['proxy_secret'] ?? '' ) ),
		'tracker_id'              => sanitize_text_field( (string) ( $raw['tracker_id'] ?? '' ) ),
		'tracker_secret'          => sanitize_text_field( (string) ( $raw['tracker_secret'] ?? '' ) ),
		'commission_amount_basis' => adsos4_normalize_commission_basis( (string) ( $raw['commission_amount_basis'] ?? 'net_merchandise_ex_tax_shipping' ) ),
		'locale'                  => sanitize_text_field( (string) ( $raw['locale'] ?? 'auto' ) ),
		'cmp_enabled'             => ! empty( $raw['cmp_enabled'] ),
		'cmp_mode'                => sanitize_key( (string) ( $raw['cmp_mode'] ?? 'auto' ) ),
		'ads_txt_url'             => esc_url_raw( trim( (string) ( $raw['ads_txt_url'] ?? '' ) ) ),
		'anti_adblock_proxy'      => ! empty( $raw['anti_adblock_proxy'] ),
		'zone_positions'          => array(
			'header'     => sanitize_text_field( (string) ( $pos['header'] ?? '' ) ),
			'in_content' => sanitize_text_field( (string) ( $pos['in_content'] ?? '' ) ),
			'footer'     => sanitize_text_field( (string) ( $pos['footer'] ?? '' ) ),
		),
	);
}

function adsos4_add_admin_menu(): void {
	add_options_page(
		'AdsOS 4 Publisher',
		'AdsOS 4 Publisher',
		'manage_options',
		'adsos4-publisher',
		'adsos4_render_admin_page'
	);
}
add_action( 'admin_menu', 'adsos4_add_admin_menu' );

function adsos4_render_admin_page(): void {
	if ( ! current_user_can( 'manage_options' ) ) {
		return;
	}
	$s   = adsos4_get_settings();
	$pos = is_array( $s['zone_positions'] ?? null ) ? $s['zone_positions'] : array();
	?>
	<div class="wrap">
		<h1>AdsOS 4 Publisher Settings</h1>
		<form method="post" action="options.php">
			<?php settings_fields( 'adsos4_publisher_group' ); ?>
			<table class="form-table" role="presentation">
				<tr><th><label for="adsos4_display_origin">Display Origin URL</label></th><td><input id="adsos4_display_origin" name="adsos4_publisher_settings[display_origin]" type="url" class="regular-text" value="<?php echo esc_attr( $s['display_origin'] ); ?>" /></td></tr>
				<tr><th><label for="adsos4_pub_origin">Publisher API Origin URL</label></th><td><input id="adsos4_pub_origin" name="adsos4_publisher_settings[publisher_api_origin]" type="url" class="regular-text" value="<?php echo esc_attr( $s['publisher_api_origin'] ); ?>" /></td></tr>
				<tr><th><label for="adsos4_brand_id">Brand ID (optional)</label></th><td><input id="adsos4_brand_id" name="adsos4_publisher_settings[brand_id]" type="text" class="regular-text" value="<?php echo esc_attr( $s['brand_id'] ); ?>" /></td></tr>
				<tr><th><label for="adsos4_site_id">Site ID</label></th><td><input id="adsos4_site_id" name="adsos4_publisher_settings[site_id]" type="text" class="regular-text" value="<?php echo esc_attr( $s['site_id'] ); ?>" /></td></tr>
				<tr><th><label for="adsos4_zone_id">Default Zone ID</label></th><td><input id="adsos4_zone_id" name="adsos4_publisher_settings[default_zone_id]" type="text" class="regular-text" value="<?php echo esc_attr( $s['default_zone_id'] ); ?>" /></td></tr>
				<tr><th><label for="adsos4_proxy_secret">Proxy HMAC Secret</label></th><td><input id="adsos4_proxy_secret" name="adsos4_publisher_settings[proxy_secret]" type="password" class="regular-text" value="<?php echo esc_attr( $s['proxy_secret'] ); ?>" /></td></tr>
				<tr><th><label for="adsos4_tracker_id">S2S Tracker ID (WooCommerce CPS)</label></th><td><input id="adsos4_tracker_id" name="adsos4_publisher_settings[tracker_id]" type="text" class="regular-text" value="<?php echo esc_attr( $s['tracker_id'] ); ?>" /></td></tr>
				<tr><th><label for="adsos4_tracker_secret">S2S Tracker Secret</label></th><td><input id="adsos4_tracker_secret" name="adsos4_publisher_settings[tracker_secret]" type="password" class="regular-text" value="<?php echo esc_attr( $s['tracker_secret'] ); ?>" /></td></tr>
				<tr>
					<th><label for="adsos4_commission_basis">Commission Amount Basis</label></th>
					<td>
						<select id="adsos4_commission_basis" name="adsos4_publisher_settings[commission_amount_basis]">
							<option value="net_merchandise_ex_tax_shipping" <?php selected( $s['commission_amount_basis'], 'net_merchandise_ex_tax_shipping' ); ?>>Net Merchandise (ex. tax &amp; shipping)</option>
							<option value="order_total_gross" <?php selected( $s['commission_amount_basis'], 'order_total_gross' ); ?>>Order Total (gross)</option>
						</select>
					</td>
				</tr>
				<tr><th><label for="adsos4_anti_adblock">Anti-Adblock First-Party Proxy</label></th><td><input id="adsos4_anti_adblock" name="adsos4_publisher_settings[anti_adblock_proxy]" type="checkbox" value="1" <?php checked( ! empty( $s['anti_adblock_proxy'] ) ); ?> /></td></tr>
				<tr><th><label for="adsos4_cmp_enabled">Built-In Privacy CMP</label></th><td><input id="adsos4_cmp_enabled" name="adsos4_publisher_settings[cmp_enabled]" type="checkbox" value="1" <?php checked( ! empty( $s['cmp_enabled'] ) ); ?> /></td></tr>
				<tr><th><label for="adsos4_locale">Locale</label></th><td><input id="adsos4_locale" name="adsos4_publisher_settings[locale]" type="text" value="<?php echo esc_attr( $s['locale'] ); ?>" /></td></tr>
				<tr><th><label for="adsos4_pos_content">In-Content Auto Zone ID</label></th><td><input id="adsos4_pos_content" name="adsos4_publisher_settings[zone_positions][in_content]" type="text" value="<?php echo esc_attr( (string) ( $pos['in_content'] ?? '' ) ); ?>" /></td></tr>
				<tr><th><label for="adsos4_pos_footer">Footer Sticky Zone ID</label></th><td><input id="adsos4_pos_footer" name="adsos4_publisher_settings[zone_positions][footer]" type="text" value="<?php echo esc_attr( (string) ( $pos['footer'] ?? '' ) ); ?>" /></td></tr>
			</table>
			<?php submit_button(); ?>
		</form>
	</div>
	<?php
}

/**
 * Sync /ads.txt from public endpoint (/v1/public/ads.txt?site_id=...) first,
 * falling back to authenticated Publisher API (/v1/sites/{site_id}/ads-txt), using strict TLS verification.
 */
function adsos4_sync_ads_txt(): string {
	$settings = adsos4_get_settings();
	$url      = trim( (string) $settings['ads_txt_url'] );
	$site_id  = trim( (string) $settings['site_id'] );
	$pub_api  = untrailingslashit( trim( (string) ( $settings['publisher_api_origin'] ?: $settings['display_origin'] ) ) );
	$urls     = array();
	if ( '' !== $url ) {
		$urls[] = $url;
	} elseif ( '' !== $site_id && '' !== $pub_api ) {
		$urls[] = $pub_api . '/v1/public/ads.txt?site_id=' . rawurlencode( $site_id );
		$urls[] = $pub_api . '/v1/sites/' . rawurlencode( $site_id ) . '/ads-txt';
	}
	if ( empty( $urls ) ) {
		return (string) get_option( ADSOS4_ADS_TXT_OPTION, '' );
	}
	$headers = array( 'Accept' => 'text/plain' );
	if ( '' !== (string) $settings['brand_id'] ) {
		$headers['X-AdsOS-Brand-ID'] = sanitize_text_field( (string) $settings['brand_id'] );
	}
	foreach ( $urls as $candidate_url ) {
		$resp = wp_remote_get(
			$candidate_url,
			array(
				'timeout'     => 5,
				'redirection' => 2,
				'sslverify'   => true,
				'headers'     => $headers,
			)
		);
		if ( is_wp_error( $resp ) || 200 !== wp_remote_retrieve_response_code( $resp ) ) {
			continue;
		}
		$body = sanitize_textarea_field( wp_remote_retrieve_body( $resp ) );
		if ( '' !== $body ) {
			update_option( ADSOS4_ADS_TXT_OPTION, $body, false );
			return $body;
		}
	}
	return (string) get_option( ADSOS4_ADS_TXT_OPTION, '' );
}
add_action( 'adsos4_hourly_ads_txt_sync', 'adsos4_sync_ads_txt' );

function adsos4_allowed_proxy_spec( string $method, string $path ): array {
	$norm_method = strtoupper( trim( $method ) );
	if ( ! in_array( $norm_method, array( 'GET', 'POST', 'OPTIONS' ), true ) ) {
		return array();
	}
	$raw_path  = trim( $path );
	$qpos      = strpos( $raw_path, '?' );
	$path_only = false === $qpos ? $raw_path : substr( $raw_path, 0, $qpos );
	$query_str = false === $qpos ? '' : substr( $raw_path, $qpos + 1 );
	if ( false !== strpos( $path_only, '..' ) ) {
		return array();
	}
	$norm_path = '/' . ltrim( $path_only, '/' );
	$types     = array(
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
	);
	$ct = $types[ $norm_path ] ?? '';
	if ( '' === $ct ) {
		if ( false !== strpos( $norm_path, '//' ) ) {
			return array();
		}
		if ( preg_match( '#^/sdk/v[0-9A-Za-z._-]{1,32}/[A-Za-z0-9._-]+\.(js|mjs|json|css|map)$#', $norm_path, $m ) ||
			preg_match( '#^/sdk/custom/[0-9a-f]{64}/[A-Za-z0-9._/-]+\.(js|mjs|json|css|map)$#', $norm_path, $m ) ) {
			$ext = strtolower( $m[1] );
			$ct  = ( 'css' === $ext ) ? 'text/css; charset=utf-8' : ( ( 'json' === $ext || 'map' === $ext ) ? 'application/json' : 'application/javascript; charset=utf-8' );
		} else {
			return array();
		}
	}
	$req_uri = $norm_path . ( '' !== $query_str ? '?' . $query_str : '' );
	return array(
		'method'       => $norm_method,
		'path'         => $norm_path,
		'request_uri'  => $req_uri,
		'content_type' => $ct,
	);
}

function adsos4_build_signed_proxy_headers( array $settings, string $method, string $request_uri ): array {
	$headers = array( 'Accept' => '*/*' );
	$brand   = trim( (string) ( $settings['brand_id'] ?? '' ) );
	if ( '' !== $brand ) {
		$headers['X-AdsOS-Brand-ID'] = sanitize_text_field( $brand );
	}
	if ( 'POST' === $method ) {
		$headers['Content-Type'] = 'application/json';
		$headers['Accept']       = 'application/json';
	}
	$fwd_for = isset( $_SERVER['REMOTE_ADDR'] ) ? trim( sanitize_text_field( (string) wp_unslash( $_SERVER['REMOTE_ADDR'] ) ) ) : '';
	$fwd_ua  = isset( $_SERVER['HTTP_USER_AGENT'] ) ? substr( trim( sanitize_text_field( (string) wp_unslash( $_SERVER['HTTP_USER_AGENT'] ) ) ), 0, 512 ) : '';
	$site_id = trim( sanitize_text_field( (string) ( $settings['site_id'] ?? '' ) ) );
	$ts      = (string) time();
	if ( '' !== $fwd_for ) {
		$headers['X-AdsOS-Forwarded-For'] = $fwd_for;
	}
	if ( '' !== $fwd_ua ) {
		$headers['X-AdsOS-Forwarded-UA'] = $fwd_ua;
		$headers['User-Agent']           = $fwd_ua;
	}
	$headers['X-AdsOS-Proxy-Site-ID']   = $site_id;
	$headers['X-AdsOS-Proxy-Timestamp'] = $ts;
	$secret                             = trim( (string) ( $settings['proxy_secret'] ?? '' ) );
	if ( '' !== $secret && '' !== $fwd_for ) {
		$canonical                          = $ts . "\n" . $site_id . "\n" . $fwd_for . "\n" . $fwd_ua . "\n" . strtoupper( $method ) . "\n" . $request_uri;
		$headers['X-AdsOS-Proxy-Signature'] = hash_hmac( 'sha256', $canonical, $secret );
	}
	return $headers;
}

function adsos4_execute_strict_proxy( string $method, string $path, string $raw_body = '' ): array {
	$spec = adsos4_allowed_proxy_spec( $method, $path );
	if ( empty( $spec ) ) {
		return array(
			'status'       => 403,
			'content_type' => 'application/json',
			'body'         => wp_json_encode( array( 'ok' => false, 'error' => 'forbidden_proxy_path' ) ),
		);
	}
	if ( 'OPTIONS' === $spec['method'] ) {
		return array(
			'status'       => 204,
			'content_type' => 'application/json',
			'body'         => '',
		);
	}
	$settings = adsos4_get_settings();
	$origin   = untrailingslashit( trim( (string) $settings['display_origin'] ) );
	if ( '' === $origin || empty( $settings['anti_adblock_proxy'] ) ) {
		return array(
			'status'       => 503,
			'content_type' => 'application/json',
			'body'         => wp_json_encode( array( 'ok' => false, 'error' => 'proxy_unconfigured' ) ),
		);
	}
	$headers = adsos4_build_signed_proxy_headers( $settings, $spec['method'], $spec['request_uri'] );
	$args    = array(
		'method'      => $spec['method'],
		'timeout'     => 5,
		'redirection' => 0,
		'sslverify'   => true,
		'headers'     => $headers,
	);
	if ( 'POST' === $spec['method'] ) {
		$args['body'] = $raw_body;
	}
	$resp = wp_remote_request( $origin . $spec['request_uri'], $args );
	if ( is_wp_error( $resp ) ) {
		return array(
			'status'       => 502,
			'content_type' => 'application/json',
			'body'         => wp_json_encode( array( 'ok' => false, 'error' => 'upstream_error' ) ),
		);
	}
	$code   = (int) wp_remote_retrieve_response_code( $resp );
	$up_ct  = (string) wp_remote_retrieve_header( $resp, 'content-type' );
	return array(
		'status'       => $code > 0 ? $code : 200,
		'content_type' => '' !== $up_ct ? $up_ct : $spec['content_type'],
		'body'         => (string) wp_remote_retrieve_body( $resp ),
	);
}

function adsos4_handle_public_requests(): void {
	if ( isset( $_GET['adsos_proxy'] ) && '1' === (string) wp_unslash( $_GET['adsos_proxy'] ) ) {
		$path   = isset( $_GET['path'] ) ? (string) wp_unslash( $_GET['path'] ) : '';
		$method = isset( $_SERVER['REQUEST_METHOD'] ) ? strtoupper( (string) wp_unslash( $_SERVER['REQUEST_METHOD'] ) ) : 'GET';
		$raw    = 'POST' === $method ? (string) file_get_contents( 'php://input' ) : '';
		$out    = adsos4_execute_strict_proxy( $method, $path, $raw );
		status_header( $out['status'] );
		if ( 204 !== $out['status'] ) {
			header( 'Content-Type: ' . $out['content_type'] );
			echo $out['body']; // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped
		}
		exit;
	}
	if ( isset( $_SERVER['REQUEST_URI'] ) && '/ads.txt' === strtok( (string) wp_unslash( $_SERVER['REQUEST_URI'] ), '?' ) ) {
		$content = (string) get_option( ADSOS4_ADS_TXT_OPTION, '' );
		if ( '' === $content ) {
			$content = adsos4_sync_ads_txt();
		}
		status_header( 200 );
		header( 'Content-Type: text/plain; charset=utf-8' );
		echo $content; // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped
		exit;
	}
}
add_action( 'parse_request', 'adsos4_handle_public_requests', 1 );

/**
 * First-party anti-adblock REST proxy endpoints (/wp-json/adsos4/v1/proxy/*) using strict allowlist and sslverify=true.
 */
function adsos4_register_rest_routes(): void {
	register_rest_route(
		'adsos4/v1',
		'/proxy/(?P<path>.+)',
		array(
			'methods'             => array( 'GET', 'POST', 'OPTIONS' ),
			'callback'            => 'adsos4_rest_proxy_handler',
			'permission_callback' => '__return_true',
		)
	);
	register_rest_route(
		'adsos4/v1',
		'/ad-request',
		array(
			'methods'             => 'POST',
			'callback'            => 'adsos4_proxy_ad_request',
			'permission_callback' => '__return_true',
		)
	);
	register_rest_route(
		'adsos4/v1',
		'/events-batch',
		array(
			'methods'             => 'POST',
			'callback'            => 'adsos4_proxy_events_batch',
			'permission_callback' => '__return_true',
		)
	);
	register_rest_route(
		'adsos4/v1',
		'/sdk.js',
		array(
			'methods'             => 'GET',
			'callback'            => 'adsos4_proxy_sdk_js',
			'permission_callback' => '__return_true',
		)
	);
}
add_action( 'rest_api_init', 'adsos4_register_rest_routes' );

function adsos4_rest_proxy_handler( WP_REST_Request $request ) {
	$path  = '/' . ltrim( (string) $request->get_param( 'path' ), '/' );
	$query = isset( $_SERVER['QUERY_STRING'] ) ? (string) wp_unslash( $_SERVER['QUERY_STRING'] ) : '';
	if ( '' !== $query ) {
		$path .= '?' . $query;
	}
	$out = adsos4_execute_strict_proxy( $request->get_method(), $path, (string) $request->get_body() );
	if ( 204 === $out['status'] ) {
		status_header( 204 );
		exit;
	}
	if ( false !== strpos( $out['content_type'], 'javascript' ) || false !== strpos( $out['content_type'], 'xml' ) || false !== strpos( $out['content_type'], 'html' ) ) {
		status_header( $out['status'] );
		header( 'Content-Type: ' . $out['content_type'] );
		if ( false !== strpos( $out['content_type'], 'javascript' ) && 200 === $out['status'] ) {
			header( 'Cache-Control: public, max-age=300' );
		}
		echo $out['body']; // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped
		exit;
	}
	$decoded = json_decode( $out['body'], true );
	return new WP_REST_Response( null !== $decoded ? $decoded : $out['body'], $out['status'] );
}

function adsos4_proxy_ad_request( WP_REST_Request $request ) {
	$out     = adsos4_execute_strict_proxy( 'POST', '/v1/ad/request', (string) $request->get_body() );
	$decoded = json_decode( $out['body'], true );
	return new WP_REST_Response( null !== $decoded ? $decoded : $out['body'], $out['status'] );
}

function adsos4_proxy_events_batch( WP_REST_Request $request ) {
	$out     = adsos4_execute_strict_proxy( 'POST', '/v1/events/batch', (string) $request->get_body() );
	$decoded = json_decode( $out['body'], true );
	return new WP_REST_Response( null !== $decoded ? $decoded : $out['body'], $out['status'] );
}

function adsos4_proxy_sdk_js(): void {
	$out = adsos4_execute_strict_proxy( 'GET', '/sdk/adsos.js' );
	status_header( $out['status'] );
	header( 'Content-Type: ' . $out['content_type'] );
	echo $out['body']; // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped
	exit;
}

function adsos4_activate(): void {
	$bundled = adsos4_bundled_config();
	if ( ! empty( $bundled ) ) {
		$existing = get_option( ADSOS4_OPTION_KEY, array() );
		if ( ! is_array( $existing ) ) {
			$existing = array();
		}
		$hydrated = adsos4_hydrate_from_bundled_config( array_merge( adsos4_get_settings(), $existing ) );
		update_option( ADSOS4_OPTION_KEY, $hydrated, false );
	}
	if ( ! wp_next_scheduled( 'adsos4_hourly_ads_txt_sync' ) ) {
		wp_schedule_event( time(), 'hourly', 'adsos4_hourly_ads_txt_sync' );
	}
}
register_activation_hook( __FILE__, 'adsos4_activate' );

function adsos4_deactivate(): void {
	wp_clear_scheduled_hook( 'adsos4_hourly_ads_txt_sync' );
}
register_deactivation_hook( __FILE__, 'adsos4_deactivate' );

function adsos4_i18n_packs(): array {
	$file = __DIR__ . '/i18n/packs.json';
	if ( ! file_exists( $file ) ) {
		return array();
	}
	$raw = json_decode( (string) file_get_contents( $file ), true );
	return is_array( $raw ) ? $raw : array();
}

/**
 * Capture attribution parameters (cid / adsos_cid / promo_code) into first-party cookies.
 */
function adsos4_capture_attribution_cookies(): void {
	if ( is_admin() || headers_sent() ) {
		return;
	}
	$ttl    = time() + ( 30 * 86400 );
	$secure = function_exists( 'is_ssl' ) ? is_ssl() : false;
	$cid    = '';
	foreach ( array( 'cid', 'adsos_cid', 'adsos_click_id' ) as $param ) {
		if ( isset( $_GET[ $param ] ) && '' !== trim( (string) wp_unslash( $_GET[ $param ] ) ) ) {
			$cid = sanitize_text_field( (string) wp_unslash( $_GET[ $param ] ) );
			break;
		}
	}
	if ( '' !== $cid ) {
		setcookie(
			'adsos_cid',
			$cid,
			array(
				'expires'  => $ttl,
				'path'     => '/',
				'secure'   => $secure,
				'httponly' => false,
				'samesite' => 'Lax',
			)
		);
		$_COOKIE['adsos_cid'] = $cid;
	}
	$promo = '';
	foreach ( array( 'promo_code', 'adsos_promo_code' ) as $param ) {
		if ( isset( $_GET[ $param ] ) && '' !== trim( (string) wp_unslash( $_GET[ $param ] ) ) ) {
			$promo = sanitize_text_field( (string) wp_unslash( $_GET[ $param ] ) );
			break;
		}
	}
	if ( '' !== $promo ) {
		setcookie(
			'adsos_promo_code',
			$promo,
			array(
				'expires'  => $ttl,
				'path'     => '/',
				'secure'   => $secure,
				'httponly' => false,
				'samesite' => 'Lax',
			)
		);
		$_COOKIE['adsos_promo_code'] = $promo;
	}
}
add_action( 'init', 'adsos4_capture_attribution_cookies', 1 );

function adsos4_read_cookie_attribution( array $keys ): string {
	foreach ( $keys as $key ) {
		if ( isset( $_COOKIE[ $key ] ) && '' !== trim( (string) wp_unslash( $_COOKIE[ $key ] ) ) ) {
			return sanitize_text_field( (string) wp_unslash( $_COOKIE[ $key ] ) );
		}
	}
	return '';
}

function adsos4_woo_attach_order_attribution( $order ): void {
	if ( ! is_object( $order ) || ! method_exists( $order, 'update_meta_data' ) ) {
		return;
	}
	$cid   = adsos4_read_cookie_attribution( array( 'adsos_cid', 'adsos_click_id', 'cid' ) );
	$promo = adsos4_read_cookie_attribution( array( 'adsos_promo_code', 'promo_code' ) );
	if ( '' === $promo && method_exists( $order, 'get_coupon_codes' ) ) {
		$coupons = $order->get_coupon_codes();
		if ( is_array( $coupons ) && ! empty( $coupons ) ) {
			$promo = sanitize_text_field( (string) $coupons[0] );
		}
	}
	if ( '' !== $cid ) {
		$order->update_meta_data( '_adsos4_cid', $cid );
	}
	if ( '' !== $promo ) {
		$order->update_meta_data( '_adsos4_promo_code', $promo );
	}
}
add_action( 'woocommerce_checkout_create_order', 'adsos4_woo_attach_order_attribution', 10, 1 );
add_action( 'woocommerce_store_api_checkout_order_processed', 'adsos4_woo_attach_order_attribution', 10, 1 );

function adsos4_woo_compute_commission_micros( $order, string $basis ): int {
	if ( ! is_object( $order ) ) {
		return 0;
	}
	$norm_basis = adsos4_normalize_commission_basis( $basis );
	$total      = method_exists( $order, 'get_total' ) ? (float) $order->get_total() : 0.0;
	if ( 'order_total_gross' === $norm_basis ) {
		return max( 0, (int) round( $total * 1000000 ) );
	}
	$tax      = method_exists( $order, 'get_total_tax' ) ? (float) $order->get_total_tax() : 0.0;
	$shipping = method_exists( $order, 'get_shipping_total' ) ? (float) $order->get_shipping_total() : 0.0;
	$ship_tax = method_exists( $order, 'get_shipping_tax' ) ? (float) $order->get_shipping_tax() : 0.0;
	$net      = max( 0.0, $total - $tax - $shipping - $ship_tax );
	return (int) round( $net * 1000000 );
}

function adsos4_woo_conversion_hook( $order_id ): void {
	$settings = adsos4_get_settings();
	$origin   = untrailingslashit( trim( (string) $settings['display_origin'] ) );
	if ( '' === $origin ) {
		return;
	}
	$order = function_exists( 'wc_get_order' ) ? wc_get_order( $order_id ) : null;
	if ( is_object( $order ) && method_exists( $order, 'get_meta' ) && '1' === (string) $order->get_meta( '_adsos4_conv_sent', true ) ) {
		return;
	}
	$brand_id = sanitize_text_field( (string) $settings['brand_id'] );
	$basis    = adsos4_normalize_commission_basis( (string) ( $settings['commission_amount_basis'] ?? '' ) );
	$headers  = array( 'Content-Type' => 'application/json' );
	if ( '' !== $brand_id ) {
		$headers['X-AdsOS-Brand-ID'] = $brand_id;
	}
	$visitor_id = adsos4_read_cookie_attribution( array( 'adsos_rt_vid', 'adsos_vid' ) );
	if ( '' === $visitor_id ) {
		$visitor_id = 'wc_order_' . (string) $order_id;
	}
	$currency           = is_object( $order ) && method_exists( $order, 'get_currency' ) ? sanitize_text_field( (string) $order->get_currency() ) : 'USD';
	$order_value_micros = adsos4_woo_compute_commission_micros( $order, $basis );
	$rt_payload         = array(
		'brand_id'                => $brand_id,
		'visitor_id'              => $visitor_id,
		'event_type'              => 'purchase',
		'order_id'                => (string) $order_id,
		'order_value_micros'      => $order_value_micros,
		'currency'                => $currency,
		'commission_amount_basis' => $basis,
	);
	wp_remote_post(
		$origin . '/v1/retargeting/event',
		array(
			'timeout'     => 3,
			'redirection' => 0,
			'sslverify'   => true,
			'headers'     => $headers,
			'body'        => wp_json_encode( $rt_payload ),
		)
	);
	$click_id = '';
	if ( is_object( $order ) && method_exists( $order, 'get_meta' ) ) {
		$click_id = sanitize_text_field( (string) $order->get_meta( '_adsos4_cid', true ) );
	}
	if ( '' === $click_id ) {
		$click_id = adsos4_read_cookie_attribution( array( 'adsos_cid', 'adsos_click_id', 'cid' ) );
	}
	$promo_code = '';
	if ( is_object( $order ) && method_exists( $order, 'get_meta' ) ) {
		$promo_code = sanitize_text_field( (string) $order->get_meta( '_adsos4_promo_code', true ) );
	}
	if ( '' === $promo_code && is_object( $order ) && method_exists( $order, 'get_coupon_codes' ) ) {
		$coupons = $order->get_coupon_codes();
		if ( is_array( $coupons ) && ! empty( $coupons ) ) {
			$promo_code = sanitize_text_field( (string) $coupons[0] );
		}
	}
	if ( '' === $promo_code ) {
		$promo_code = adsos4_read_cookie_attribution( array( 'adsos_promo_code', 'promo_code' ) );
	}
	$tracker_secret = trim( (string) $settings['tracker_secret'] );
	$tracker_id     = trim( (string) $settings['tracker_id'] );
	if ( ( '' !== $click_id || '' !== $promo_code ) && '' !== $tracker_secret && '' !== $tracker_id ) {
		$pb_headers                     = $headers;
		$pb_headers['X-Tracker-Secret'] = $tracker_secret;
		$pb_body                        = array(
			'tracker_id'              => $tracker_id,
			'click_id'                => $click_id,
			'promo_code'              => $promo_code,
			'tx_id'                   => 'wc_' . (string) $order_id,
			'order_id'                => (string) $order_id,
			'order_value_micros'      => $order_value_micros,
			'currency'                => $currency,
			'commission_amount_basis' => $basis,
			'event_type'              => 'purchase',
		);
		wp_remote_post(
			$origin . '/v1/s2s/postback',
			array(
				'timeout'     => 3,
				'redirection' => 0,
				'sslverify'   => true,
				'headers'     => $pb_headers,
				'body'        => wp_json_encode( $pb_body ),
			)
		);
		if ( is_object( $order ) && method_exists( $order, 'update_meta_data' ) ) {
			$order->update_meta_data( '_adsos4_conv_sent', '1' );
			if ( method_exists( $order, 'save_meta_data' ) ) {
				$order->save_meta_data();
			}
		}
	}
}
add_action( 'woocommerce_thankyou', 'adsos4_woo_conversion_hook', 10, 1 );
add_action( 'woocommerce_payment_complete', 'adsos4_woo_conversion_hook', 10, 1 );
add_action( 'woocommerce_order_status_completed', 'adsos4_woo_conversion_hook', 10, 1 );

/**
 * WooCommerce partial & full refund S2S hook emitting refund_id & refund_gmv_micros.
 */
function adsos4_woo_refund_hook( $order_id, $refund_id = 0 ): void {
	$settings       = adsos4_get_settings();
	$origin         = untrailingslashit( trim( (string) $settings['display_origin'] ) );
	$tracker_secret = trim( (string) $settings['tracker_secret'] );
	$tracker_id     = trim( (string) $settings['tracker_id'] );
	if ( '' === $origin || '' === $tracker_secret || '' === $tracker_id ) {
		return;
	}
	$order = function_exists( 'wc_get_order' ) ? wc_get_order( $order_id ) : null;
	if ( ! is_object( $order ) ) {
		return;
	}
	$basis      = adsos4_normalize_commission_basis( (string) ( $settings['commission_amount_basis'] ?? '' ) );
	$refund_obj = ( $refund_id && function_exists( 'wc_get_order' ) ) ? wc_get_order( $refund_id ) : null;
	$ref_id_str = $refund_id ? (string) $refund_id : ( 'full_' . (string) $order_id );
	$refund_gmv = 0;
	if ( is_object( $refund_obj ) && method_exists( $refund_obj, 'get_amount' ) ) {
		$gross = abs( (float) $refund_obj->get_amount() );
		if ( 'order_total_gross' === $basis ) {
			$refund_gmv = (int) round( $gross * 1000000 );
		} else {
			$ref_tax  = method_exists( $refund_obj, 'get_total_tax' ) ? abs( (float) $refund_obj->get_total_tax() ) : 0.0;
			$ref_ship = method_exists( $refund_obj, 'get_shipping_total' ) ? abs( (float) $refund_obj->get_shipping_total() ) : 0.0;
			$ref_stax = method_exists( $refund_obj, 'get_shipping_tax' ) ? abs( (float) $refund_obj->get_shipping_tax() ) : 0.0;
			$net_ref  = max( 0.0, $gross - $ref_tax - $ref_ship - $ref_stax );
			$refund_gmv = (int) round( $net_ref * 1000000 );
		}
	} else {
		$refund_gmv = adsos4_woo_compute_commission_micros( $order, $basis );
	}
	$click_id   = method_exists( $order, 'get_meta' ) ? sanitize_text_field( (string) $order->get_meta( '_adsos4_cid', true ) ) : '';
	$promo_code = method_exists( $order, 'get_meta' ) ? sanitize_text_field( (string) $order->get_meta( '_adsos4_promo_code', true ) ) : '';
	$currency   = method_exists( $order, 'get_currency' ) ? sanitize_text_field( (string) $order->get_currency() ) : 'USD';
	$headers    = array(
		'Content-Type'     => 'application/json',
		'X-Tracker-Secret' => $tracker_secret,
	);
	$brand_id   = sanitize_text_field( (string) $settings['brand_id'] );
	if ( '' !== $brand_id ) {
		$headers['X-AdsOS-Brand-ID'] = $brand_id;
	}
	wp_remote_post(
		$origin . '/v1/s2s/postback',
		array(
			'timeout'     => 3,
			'redirection' => 0,
			'sslverify'   => true,
			'headers'     => $headers,
			'body'        => wp_json_encode(
				array(
					'tracker_id'              => $tracker_id,
					'click_id'                => $click_id,
					'promo_code'              => $promo_code,
					'tx_id'                   => 'wc_refund_' . (string) $order_id . '_' . $ref_id_str,
					'order_id'                => (string) $order_id,
					'refund_id'               => $ref_id_str,
					'refund_gmv_micros'       => $refund_gmv,
					'currency'                => $currency,
					'commission_amount_basis' => $basis,
					'is_refund'               => true,
					'event_type'              => 'refund',
				)
			),
		)
	);
}
add_action( 'woocommerce_order_refunded', 'adsos4_woo_refund_hook', 10, 2 );
add_action( 'woocommerce_order_partially_refunded', 'adsos4_woo_refund_hook', 10, 2 );
add_action( 'woocommerce_order_status_refunded', 'adsos4_woo_refund_hook', 10, 1 );
