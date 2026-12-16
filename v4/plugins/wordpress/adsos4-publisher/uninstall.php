<?php
/**
 * AdsOS 4 Publisher Uninstall Handler (MIT License).
 */
if ( ! defined( 'WP_UNINSTALL_PLUGIN' ) ) {
	exit;
}

delete_option( 'adsos4_publisher_settings' );
delete_option( 'adsos4_publisher_ads_txt_cache' );
wp_clear_scheduled_hook( 'adsos4_hourly_ads_txt_sync' );
