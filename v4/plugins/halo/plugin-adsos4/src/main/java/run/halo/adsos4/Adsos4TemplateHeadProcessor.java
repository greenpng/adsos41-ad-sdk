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
    String cleanOrigin = displayOrigin == null ? "" : displayOrigin.replaceAll("/+$", "");
    if (cleanOrigin.isEmpty() || zoneId == null || zoneId.isEmpty()) {
      return "";
    }
    String base = antiAdblockProxy ? "/apis/adsos4.run/v1alpha1/proxy" : cleanOrigin;
    StringBuilder sb = new StringBuilder();
    sb.append("<script async src=\"").append(escapeAttr(base)).append("/sdk/adsos4-universal.js\"");
    sb.append(" data-endpoint=\"").append(escapeAttr(base)).append("\"");
    if (brandId != null && !brandId.isEmpty()) {
      sb.append(" data-brand=\"").append(escapeAttr(brandId)).append("\"");
    }
    sb.append(" data-site=\"").append(escapeAttr(siteId)).append("\"");
    sb.append(" data-zone=\"").append(escapeAttr(zoneId)).append("\"");
    sb.append(" data-cmp=\"").append(escapeAttr(cmpMode == null || cmpMode.isEmpty() ? "auto" : cmpMode)).append("\"");
    sb.append(" data-locale=\"").append(escapeAttr(locale == null || locale.isEmpty() ? "auto" : locale)).append("\"");
    sb.append(" data-format=\"").append(escapeAttr(format == null || format.isEmpty() ? "banner" : format)).append("\"");
    sb.append("></script>");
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
              Adsos4HaloProxy.resolveWithBundle(basic, "displayOrigin", "display_origin", "sdk_origin"),
              Adsos4HaloProxy.resolveWithBundle(basic, "brandId", "brand_id"),
              Adsos4HaloProxy.resolveWithBundle(basic, "siteId", "site_id"),
              Adsos4HaloProxy.resolveWithBundle(basic, "defaultZoneId", "default_zone_id", "zone_id"),
              basic.path("cmpEnabled").asBoolean(true) ? (cmpMode.isEmpty() ? "auto" : cmpMode) : "off",
              locale.isEmpty() ? "auto" : locale,
              basic.path("format").asText("banner"),
              basic.path("antiAdblockProxy").asBoolean(true));
          if (!html.isEmpty()) {
            model.add(modelFactory.createText(html));
          }
        })
        .then();
  }
}
