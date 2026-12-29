/* AdsOS 4.0 Halo 2.x Template Head Processor (MIT License) */
package run.halo.adsos4;

import org.springframework.stereotype.Component;
import org.thymeleaf.context.ITemplateContext;
import org.thymeleaf.model.IModel;
import org.thymeleaf.model.IModelFactory;
import reactor.core.publisher.Mono;
import run.halo.app.plugin.ReactiveSettingFetcher;
import run.halo.app.theme.dialect.TemplateHeadProcessor;

@Component
public class Adsos4TemplateHeadProcessor implements TemplateHeadProcessor {
  public static final String LICENSE = "MIT";
  private final ReactiveSettingFetcher settingFetcher;

  public Adsos4TemplateHeadProcessor(ReactiveSettingFetcher settingFetcher) {
    this.settingFetcher = settingFetcher;
  }

  public static String buildHeadHtml(
      String displayOrigin,
      String brandId,
      String siteId,
      String zoneId,
      String cmpMode,
      String locale,
      String format,
      boolean antiAdblockProxy) {
    return buildHeadHtml(displayOrigin, brandId, siteId, zoneId, cmpMode, locale, format, antiAdblockProxy, "", "", "", "", "");
  }

  public static String buildHeadHtml(
      String displayOrigin,
      String brandId,
      String siteId,
      String zoneId,
      String cmpMode,
      String locale,
      String format,
      boolean antiAdblockProxy,
      String sdkOrigin,
      String universalSdkUrl,
      String sdkUrl,
      String universalSriSha384,
      String sriSha384) {
    String cleanOrigin = displayOrigin == null ? "" : displayOrigin.replaceAll("/+$", "");
    if (cleanOrigin.isEmpty() || zoneId == null || zoneId.isEmpty()) {
      return "";
    }
    String cleanSdkOrigin = sdkOrigin == null || sdkOrigin.trim().isEmpty() ? cleanOrigin : sdkOrigin.trim().replaceAll("/+$", "");
    String uniUrl = universalSdkUrl == null ? "" : universalSdkUrl.trim();
    String directSdkUrl = sdkUrl == null ? "" : sdkUrl.trim();
    String resolvedUrl = !uniUrl.isEmpty() ? uniUrl : directSdkUrl;
    String uniSri = universalSriSha384 == null ? "" : universalSriSha384.trim();
    String directSri = sriSha384 == null ? "" : sriSha384.trim();
    String resolvedSri = !uniUrl.isEmpty()
        ? (!uniSri.isEmpty() ? uniSri : directSri)
        : (!directSri.isEmpty() ? directSri : uniSri);
    String sdkPath = "/sdk/adsos4-universal.js";
    if (!resolvedUrl.isEmpty()) {
      try {
        String p = java.net.URI.create(resolvedUrl).getPath();
        if (p != null && p.startsWith("/sdk/") && !p.contains("..")) {
          sdkPath = p;
        }
      } catch (Exception ignored) {
      }
    }
    String base = antiAdblockProxy ? "/apis/adsos4.run/v1alpha1/proxy" : cleanOrigin;
    String scriptSrc = antiAdblockProxy
        ? (base + sdkPath)
        : (!resolvedUrl.isEmpty() ? resolvedUrl : (cleanSdkOrigin + "/sdk/adsos4-universal.js"));
    StringBuilder sb = new StringBuilder();
    sb.append("<script async src=\"").append(escapeAttr(scriptSrc)).append("\"");
    if (!resolvedSri.isEmpty()) {
      sb.append(" integrity=\"").append(escapeAttr(resolvedSri)).append("\" crossorigin=\"anonymous\"");
    }
    sb.append(" data-endpoint=\"").append(escapeAttr(base)).append("\"");
    if (brandId != null && !brandId.isEmpty()) {
      sb.append(" data-brand=\"").append(escapeAttr(brandId)).append("\"");
    }
    sb.append(" data-site=\"").append(escapeAttr(siteId)).append("\"");
    sb.append(" data-zone=\"").append(escapeAttr(zoneId)).append("\"");
    sb.append(" data-cmp=\"").append(escapeAttr(cmpMode == null || cmpMode.isEmpty() ? "auto" : cmpMode)).append("\"");
    sb.append(" data-locale=\"").append(escapeAttr(locale == null || locale.isEmpty() ? "auto" : locale)).append("\"");
    String cleanFmt = format == null || format.isEmpty() ? "banner" : format;
    sb.append(" data-format=\"").append(escapeAttr(cleanFmt)).append("\"");
    sb.append(" data-adsos-presentation=\"").append(escapeAttr(cleanFmt)).append("\"");
    sb.append("></script>");
    return sb.toString();
  }

  public static String buildSlotHtml(String brandId, String siteId, String zoneId, String format) {
    if (zoneId == null || zoneId.trim().isEmpty()) {
      return "";
    }
    String cleanFmt = format == null || format.trim().isEmpty() ? "banner" : format.trim();
    String fmtLow = cleanFmt.toLowerCase(java.util.Locale.ROOT);
    int minH = ("native".equals(fmtLow) || "native_widget".equals(fmtLow) || "native_feed".equals(fmtLow) || "dpa".equals(fmtLow) || "out_stream".equals(fmtLow))
        ? 250
        : ("sticky_bar".equals(fmtLow) ? 0 : 90);
    StringBuilder sb = new StringBuilder();
    sb.append("<div class=\"adsos4-zone\" data-adsos-zone=\"").append(escapeAttr(zoneId.trim())).append("\"");
    if (siteId != null && !siteId.trim().isEmpty()) {
      sb.append(" data-adsos-site=\"").append(escapeAttr(siteId.trim())).append("\"");
    }
    if (brandId != null && !brandId.trim().isEmpty()) {
      sb.append(" data-adsos-brand=\"").append(escapeAttr(brandId.trim())).append("\"");
    }
    sb.append(" data-adsos-format=\"").append(escapeAttr(cleanFmt)).append("\"");
    sb.append(" data-adsos-presentation=\"").append(escapeAttr(cleanFmt)).append("\"");
    sb.append(" style=\"position:relative;width:100%;max-width:100%;min-height:").append(minH).append("px;background:transparent;color:inherit;margin:12px auto;box-sizing:border-box;\"></div>");
    return sb.toString();
  }

  private static String escapeAttr(String s) {
    if (s == null) return "";
    return s.replace("&", "&amp;")
        .replace("\"", "&quot;")
        .replace("<", "&lt;")
        .replace(">", "&gt;");
  }

  @Override
  public Mono<Void> process(ITemplateContext context, IModel model, IModelFactory modelFactory) {
    return settingFetcher.get("basic")
        .doOnNext(basic -> {
          String locale = Adsos4HaloProxy.resolveWithBundle(basic, "locale", "locale");
          String cmpMode = Adsos4HaloProxy.resolveWithBundle(basic, "cmpMode", "cmp_mode");
          String html = buildHeadHtml(
              Adsos4HaloProxy.resolveWithBundle(basic, "displayOrigin", "display_origin", "sdk_origin", "cdn_origin"),
              Adsos4HaloProxy.resolveWithBundle(basic, "brandId", "brand_id"),
              Adsos4HaloProxy.resolveWithBundle(basic, "siteId", "site_id"),
              Adsos4HaloProxy.resolveWithBundle(basic, "defaultZoneId", "default_zone_id", "zone_id"),
              basic.path("cmpEnabled").asBoolean(true) ? (cmpMode.isEmpty() ? "auto" : cmpMode) : "off",
              locale.isEmpty() ? "auto" : locale,
              basic.path("format").asText("banner"),
              basic.path("antiAdblockProxy").asBoolean(true),
              Adsos4HaloProxy.resolveWithBundle(basic, "sdkOrigin", "sdk_origin", "cdn_origin"),
              Adsos4HaloProxy.resolveWithBundle(basic, "universalSdkUrl", "universal_sdk_url"),
              Adsos4HaloProxy.resolveWithBundle(basic, "sdkUrl", "sdk_url"),
              Adsos4HaloProxy.resolveWithBundle(basic, "universalSriSha384", "universal_sri_sha384"),
              Adsos4HaloProxy.resolveWithBundle(basic, "sriSha384", "sri_sha384", "sdk_sri"));
          if (!html.isEmpty()) {
            model.add(modelFactory.createText(html));
          }
        })
        .then();
  }
}
