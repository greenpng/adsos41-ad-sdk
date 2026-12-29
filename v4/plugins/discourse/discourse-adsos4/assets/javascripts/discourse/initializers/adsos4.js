/* AdsOS 4.0 Discourse Plugin Initializer — MIT License */
import { withPluginApi } from "discourse/lib/plugin-api";

export default {
  name: "adsos4-publisher",
  initialize() {
    withPluginApi("1.8.0", (api) => {
      const settings = api.container.lookup("service:site-settings");
      if (!settings || !settings.adsos4_enabled) return;
      const origin = String(settings.adsos4_display_origin || "").replace(/\/+$/, "");
      const sdkOrigin = String(settings.adsos4_sdk_origin || "").replace(/\/+$/, "");
      const sdkUrl = String(settings.adsos4_sdk_url || "").trim();
      const universalSdkUrl = String(settings.adsos4_universal_sdk_url || "").trim();
      const sriSha384 = String(settings.adsos4_sri_sha384 || "").trim();
      const universalSriSha384 = String(settings.adsos4_universal_sri_sha384 || "").trim();
      const zoneId = String(settings.adsos4_default_zone_id || settings.adsos4_zone_id || "");
      const siteId = String(settings.adsos4_site_id || "");
      const brandId = String(settings.adsos4_brand_id || "");
      const locale = String(settings.adsos4_locale || "auto");
      const cmpMode = settings.adsos4_cmp_enabled ? String(settings.adsos4_cmp_mode || "auto") : "off";
      const format = String(settings.adsos4_format || "banner");
      const useProxy = Boolean(settings.adsos4_anti_adblock_proxy);
      if (!origin || !zoneId) return;
      const endpoint = useProxy ? "/adsos4-proxy" : origin;
      const resolvedUrl = universalSdkUrl || sdkUrl;
      const resolvedSri = universalSdkUrl ? (universalSriSha384 || sriSha384) : (sriSha384 || universalSriSha384);
      let sdkPath = "/sdk/adsos4-universal.js";
      if (resolvedUrl) {
        try {
          const parsed = new URL(resolvedUrl, (sdkOrigin || origin) + "/");
          if (parsed.pathname && parsed.pathname.startsWith("/sdk/") && !parsed.pathname.includes("..")) {
            sdkPath = parsed.pathname;
          }
        } catch (_) {}
      }

      const escAttr = (val) =>
        String(val || "")
          .replace(/&/g, "&amp;")
          .replace(/"/g, "&quot;")
          .replace(/</g, "&lt;")
          .replace(/>/g, "&gt;")
          .replace(/'/g, "&#39;");

      const placements = String(settings.adsos4_placements || "above-main-container|topic-above-posts")
        .split("|")
        .map((s) => s.trim())
        .filter(Boolean);

      const pres = format === "banner" ? "native_widget" : format;
      const minH = pres === "sticky_bar" ? "0px" : "120px";
      const slotMarkup = `<div class="adsos4-discourse-slot adsos4-forum-floor" data-adsos-zone="${escAttr(zoneId)}" data-adsos-site="${escAttr(siteId)}" data-adsos-format="${escAttr(format)}" data-adsos-presentation="${escAttr(pres)}" data-adsos-style-preset="official-forum-floor-native"${brandId ? ` data-adsos-brand="${escAttr(brandId)}"` : ""} style="position:relative;width:100%;max-width:100%;min-height:${minH};margin:12px 0;background:transparent;color:inherit;box-sizing:border-box;"></div>`;

      api.onPageChange(() => {
        placements.forEach((outlet) => {
          const host =
            document.querySelector(`[data-outlet="${escAttr(outlet)}"]`) ||
            document.getElementById("main-outlet");
          if (!host || host.querySelector(`.adsos4-discourse-slot[data-adsos-outlet="${escAttr(outlet)}"]`)) return;
          const wrap = document.createElement("div");
          wrap.innerHTML = slotMarkup;
          const slotEl = wrap.firstElementChild;
          if (slotEl) {
            slotEl.setAttribute("data-adsos-outlet", outlet);
            host.insertBefore(slotEl, host.firstChild);
          }
        });

        const scriptSrc = useProxy
          ? endpoint + sdkPath
          : (resolvedUrl || ((sdkOrigin || origin) + "/sdk/adsos4-universal.js"));
        const existingScript = Array.from(document.querySelectorAll("script[src]")).find(
          (el) => el.getAttribute("src") === scriptSrc
        );
        if (!existingScript) {
          const sc = document.createElement("script");
          sc.async = true;
          sc.src = scriptSrc;
          if (resolvedSri) {
            sc.integrity = resolvedSri;
            sc.crossOrigin = "anonymous";
          }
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
