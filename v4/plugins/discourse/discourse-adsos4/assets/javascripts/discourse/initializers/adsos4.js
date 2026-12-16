/* AdsOS 4.0 Discourse Plugin Initializer — MIT License */
import { withPluginApi } from "discourse/lib/plugin-api";

export default {
  name: "adsos4-publisher",
  initialize() {
    withPluginApi("1.8.0", (api) => {
      const settings = api.container.lookup("service:site-settings");
      if (!settings || !settings.adsos4_enabled) return;
      const origin = String(settings.adsos4_display_origin || "").replace(/\/+$/, "");
      const zoneId = String(settings.adsos4_default_zone_id || settings.adsos4_zone_id || "");
      const siteId = String(settings.adsos4_site_id || "");
      const brandId = String(settings.adsos4_brand_id || "");
      const locale = String(settings.adsos4_locale || "auto");
      const cmpMode = settings.adsos4_cmp_enabled ? String(settings.adsos4_cmp_mode || "auto") : "off";
      const format = String(settings.adsos4_format || "banner");
      const useProxy = Boolean(settings.adsos4_anti_adblock_proxy);
      if (!origin || !zoneId) return;
      const endpoint = useProxy ? "/adsos4-proxy" : origin;

      const placements = String(settings.adsos4_placements || "above-main-container|topic-above-posts")
        .split("|")
        .map((s) => s.trim())
        .filter(Boolean);

      placements.forEach((outlet) => {
        api.renderInOutlet(outlet, {
          template: `<div class="adsos4-discourse-slot" data-adsos-zone="${zoneId}" data-adsos-site="${siteId}" data-adsos-format="${format}"${brandId ? ` data-adsos-brand="${brandId}"` : ""}></div>`,
        });
      });

      api.onPageChange(() => {
        const scriptSrc = endpoint + "/sdk/adsos4-universal.js";
        if (!document.querySelector(`script[src="${scriptSrc}"]`)) {
          const sc = document.createElement("script");
          sc.async = true;
          sc.src = scriptSrc;
          sc.setAttribute("data-endpoint", endpoint);
          if (brandId) sc.setAttribute("data-brand", brandId);
          sc.setAttribute("data-site", siteId);
          sc.setAttribute("data-zone", zoneId);
          sc.setAttribute("data-cmp", cmpMode);
          sc.setAttribute("data-locale", locale);
          document.head.appendChild(sc);
        } else if (window.AdsosUniversal && typeof window.AdsosUniversal.mountConfig === "function") {
          window.AdsosUniversal.mountConfig({
            endpoint,
            brandId,
            siteId,
            zoneId,
            cmp: cmpMode,
            locale,
          });
        }
      });
    });
  },
};
