# frozen_string_literal: true
# name: discourse-adsos4
# about: AdsOS 4.0 Discourse Publisher Plugin (10-language CMP, multi-brand, HMAC-signed strict-TLS proxy, /ads.txt sync)
# version: 4.14.0
# authors: AdsOS Operations
# license: MIT

enabled_site_setting :adsos4_enabled

after_initialize do
  require 'openssl'
  require 'net/http'

  module ::Adsos4Discourse
    PLUGIN_NAME = 'discourse-adsos4'
    LICENSE = 'MIT'
    ALLOWED_PROXY_PATHS = %w[
      /v1/ad/request
      /v1/ad/url
      /v1/bid
      /v1/events
      /v1/events/batch
      /v1/imp
      /v1/view
      /v1/click
      /v1/track/click
      /v1/sdk/config
      /sdk/adsos.js
      /sdk/adsos-vast.js
      /sdk/adsos4-universal.js
      /sdk/adsos-rt.js
      /sdk/adsos-cmp.js
      /sdk/adsos-verify-wrapper.js
      /v1/vast
      /v1/ad/vast
      /v1/reservations/release
      /v1/verification/events
      /v1/spc
      /v1/why-this-ad
      /v1/public/ad-feedback
      /v1/public/cmp/receipt
      /v1/public/privacy/visitor-dsar
    ].freeze

    def self.bundled_config
      cfg_path = File.expand_path('../adsos4-config.json', __FILE__)
      return {} unless File.exist?(cfg_path)
      parsed = JSON.parse(File.read(cfg_path))
      parsed.is_a?(Hash) ? parsed : {}
    rescue StandardError
      {}
    end

    def self.hydrate_site_settings_from_bundle!
      cfg = bundled_config
      return if cfg.empty?

      mapping = [
        [:adsos4_display_origin, %w[display_origin sdk_origin cdn_origin]],
        [:adsos4_sdk_origin, %w[sdk_origin cdn_origin]],
        [:adsos4_sdk_url, %w[sdk_url]],
        [:adsos4_universal_sdk_url, %w[universal_sdk_url]],
        [:adsos4_sri_sha384, %w[sri_sha384 sdk_sri]],
        [:adsos4_universal_sri_sha384, %w[universal_sri_sha384]],
        [:adsos4_publisher_api_origin, %w[publisher_api_origin]],
        [:adsos4_brand_id, %w[brand_id]],
        [:adsos4_site_id, %w[site_id]],
        [:adsos4_default_zone_id, %w[default_zone_id zone_id]],
        [:adsos4_proxy_secret, %w[proxy_secret]],
        [:adsos4_locale, %w[locale]]
      ]
      mapping.each do |setting_name, keys|
        next unless SiteSetting.respond_to?(setting_name) && SiteSetting.respond_to?(:"#{setting_name}=")
        current = SiteSetting.public_send(setting_name).to_s.strip
        next unless current.empty? || (setting_name == :adsos4_locale && current == 'auto')
        val = keys.map { |k| cfg[k].to_s.strip }.find { |v| !v.empty? }
        SiteSetting.public_send(:"#{setting_name}=", val) if val
      end
    rescue StandardError
      nil
    end

    def self.bundled_proxy_secret
      bundled_config['proxy_secret'].to_s
    end

    def self.proxy_secret
      SiteSetting.adsos4_proxy_secret.presence || bundled_proxy_secret
    end

    def self.settings_snapshot
      cfg = bundled_config
      default_zone = SiteSetting.adsos4_default_zone_id.presence || SiteSetting.adsos4_zone_id.presence || cfg['default_zone_id'].presence || cfg['zone_id'].to_s
      {
        brand_id: (SiteSetting.adsos4_brand_id.presence || cfg['brand_id']).to_s,
        proxy_secret:,
        site_id: (SiteSetting.adsos4_site_id.presence || cfg['site_id']).to_s,
        default_zone_id: default_zone.to_s,
        display_origin: (SiteSetting.adsos4_display_origin.presence || cfg['display_origin'].presence || cfg['sdk_origin'].presence || cfg['cdn_origin']).to_s.sub(%r{/+$}, ''),
        sdk_origin: ((SiteSetting.respond_to?(:adsos4_sdk_origin) ? SiteSetting.adsos4_sdk_origin.presence : nil) || cfg['sdk_origin'].presence || cfg['cdn_origin']).to_s.sub(%r{/+$}, ''),
        cdn_origin: cfg['cdn_origin'].to_s.sub(%r{/+$}, ''),
        sdk_url: ((SiteSetting.respond_to?(:adsos4_sdk_url) ? SiteSetting.adsos4_sdk_url.presence : nil) || cfg['sdk_url']).to_s.strip,
        universal_sdk_url: ((SiteSetting.respond_to?(:adsos4_universal_sdk_url) ? SiteSetting.adsos4_universal_sdk_url.presence : nil) || cfg['universal_sdk_url']).to_s.strip,
        sri_sha384: ((SiteSetting.respond_to?(:adsos4_sri_sha384) ? SiteSetting.adsos4_sri_sha384.presence : nil) || cfg['sri_sha384'].presence || cfg['sdk_sri']).to_s.strip,
        universal_sri_sha384: ((SiteSetting.respond_to?(:adsos4_universal_sri_sha384) ? SiteSetting.adsos4_universal_sri_sha384.presence : nil) || cfg['universal_sri_sha384']).to_s.strip,
        publisher_api_origin: (SiteSetting.adsos4_publisher_api_origin.presence || cfg['publisher_api_origin']).to_s.sub(%r{/+$}, ''),
        placements: SiteSetting.adsos4_placements.to_s,
        format: SiteSetting.adsos4_format.presence || 'banner',
        locale: SiteSetting.adsos4_locale.presence || cfg['locale'].presence || 'auto',
        cmp_enabled: SiteSetting.adsos4_cmp_enabled,
        cmp_mode: SiteSetting.adsos4_cmp_enabled ? (SiteSetting.adsos4_cmp_mode.presence || cfg['cmp_mode'].presence || 'auto') : 'off',
        anti_adblock_proxy: SiteSetting.adsos4_anti_adblock_proxy
      }
    end

    class Engine < ::Rails::Engine
      engine_name PLUGIN_NAME
      isolate_namespace Adsos4Discourse
    end

    class ProxyController < ::ApplicationController
      requires_plugin PLUGIN_NAME
      skip_before_action :verify_authenticity_token, only: [:proxy]

      def proxy
        unless SiteSetting.adsos4_anti_adblock_proxy
          return render json: { ok: false, error: 'proxy_disabled' }, status: 403
        end
        method = request.method.to_s.upcase
        unless %w[GET POST OPTIONS].include?(method)
          return render json: { ok: false, error: 'method_not_allowed' }, status: 405
        end
        raw_path = params[:proxy_path].to_s
        if raw_path.include?('..')
          return render json: { ok: false, error: 'forbidden_proxy_path' }, status: 403
        end
        path = '/' + raw_path.sub(%r{^/+}, '').split('?').first.to_s
        dynamic_sdk = !path.include?('//') && (
          path.match?(%r{\A/sdk/v[0-9A-Za-z._-]{1,32}/[A-Za-z0-9._-]+\.(?:js|mjs|json|css|map)\z}) ||
          path.match?(%r{\A/sdk/custom/[0-9a-f]{64}/[A-Za-z0-9._/-]+\.(?:js|mjs|json|css|map)\z})
        )
        unless ALLOWED_PROXY_PATHS.include?(path) || dynamic_sdk
          return render json: { ok: false, error: 'forbidden_proxy_path' }, status: 403
        end
        if method == 'OPTIONS'
          return head :no_content
        end
        origin = SiteSetting.adsos4_display_origin.to_s.sub(%r{/+$}, '')
        return render(json: { ok: false, error: 'proxy_unconfigured' }, status: 503) if origin.empty?

        query = request.query_string.to_s
        request_uri = query.empty? ? path : "#{path}?#{query}"
        uri = URI.parse(origin + request_uri)
        http = Net::HTTP.new(uri.host, uri.port)
        http.use_ssl = uri.scheme == 'https'
        http.verify_mode = OpenSSL::SSL::VERIFY_PEER if http.use_ssl?
        http.open_timeout = 5
        http.read_timeout = 5

        req = if method == 'POST'
          Net::HTTP::Post.new(uri.request_uri)
        else
          Net::HTTP::Get.new(uri.request_uri)
        end

        brand_id = SiteSetting.adsos4_brand_id.to_s.strip
        site_id = SiteSetting.adsos4_site_id.to_s.strip
        fwd_for = request.remote_ip.to_s.strip
        fwd_ua = request.user_agent.to_s.strip[0, 512]
        ts = Time.now.to_i.to_s

        req['Content-Type'] = 'application/json' if method == 'POST'
        req['X-AdsOS-Brand-ID'] = brand_id unless brand_id.empty?
        req['X-AdsOS-Forwarded-For'] = fwd_for unless fwd_for.empty?
        unless fwd_ua.empty?
          req['X-AdsOS-Forwarded-UA'] = fwd_ua
          req['User-Agent'] = fwd_ua
        end
        req['X-AdsOS-Proxy-Site-ID'] = site_id
        req['X-AdsOS-Proxy-Timestamp'] = ts
        if !fwd_for.empty? && (signing_key = Adsos4Discourse.proxy_secret.to_s.strip).present?
          canonical = "#{ts}\n#{site_id}\n#{fwd_for}\n#{fwd_ua}\n#{method}\n#{request_uri}"
          req['X-AdsOS-Proxy-Signature'] = OpenSSL::HMAC.hexdigest('SHA256', signing_key, canonical)
        end

        req.body = request.raw_post if method == 'POST'
        resp = http.request(req)
        ct = resp['content-type'] || (path.end_with?('.js') ? 'application/javascript; charset=utf-8' : 'application/json')
        render plain: resp.body, content_type: ct, status: resp.code.to_i
      end

      def ads_txt
        snap = Adsos4Discourse.settings_snapshot
        origin = (snap[:publisher_api_origin].presence || snap[:display_origin]).to_s.sub(%r{/+$}, '')
        site_id = snap[:site_id].to_s
        return render(plain: '', content_type: 'text/plain', status: 200) if origin.empty? || site_id.empty?
        brand_id = snap[:brand_id].to_s.strip
        candidates = [
          "#{origin}/v1/public/ads.txt?site_id=#{ERB::Util.url_encode(site_id)}",
          "#{origin}/v1/sites/#{ERB::Util.url_encode(site_id)}/ads-txt"
        ]
        candidates.each do |candidate|
          uri = URI.parse(candidate)
          http = Net::HTTP.new(uri.host, uri.port)
          http.use_ssl = uri.scheme == 'https'
          http.verify_mode = OpenSSL::SSL::VERIFY_PEER if http.use_ssl?
          http.open_timeout = 5
          http.read_timeout = 5
          req = Net::HTTP::Get.new(uri.request_uri)
          req['Accept'] = 'text/plain'
          req['X-AdsOS-Brand-ID'] = brand_id unless brand_id.empty?
          resp = http.request(req)
          if resp.code.to_i == 200 && !resp.body.to_s.strip.empty?
            return render(plain: resp.body, content_type: 'text/plain', status: 200)
          end
        rescue StandardError
          next
        end
        render plain: '', content_type: 'text/plain', status: 200
      end
    end
  end

  ::Adsos4Discourse.hydrate_site_settings_from_bundle!

  module ::Adsos4
    ProxyController = ::Adsos4Discourse::ProxyController
  end

  Adsos4Discourse::Engine.routes.draw do
    match '/proxy/*proxy_path' => 'proxy#proxy', via: %i[get post options], format: false
    get '/ads.txt' => 'proxy#ads_txt'
  end

  Discourse::Application.routes.append do
    match '/adsos4-proxy/*proxy_path' => 'adsos4_discourse/proxy#proxy', via: %i[get post options], format: false
    mount ::Adsos4Discourse::Engine, at: '/adsos4'
  end
end
