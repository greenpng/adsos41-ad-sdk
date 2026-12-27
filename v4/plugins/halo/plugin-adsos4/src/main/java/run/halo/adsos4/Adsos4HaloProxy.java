/* AdsOS 4.0 Halo 2.x Proxy & /ads.txt Handler (MIT License) */
package run.halo.adsos4;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.InputStream;
import java.net.InetSocketAddress;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.time.Instant;
import java.util.HexFormat;
import java.util.Map;
import java.util.Set;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import javax.net.ssl.SSLContext;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.http.server.reactive.ServerHttpRequest;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestMethod;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.reactive.function.server.ServerRequest;
import org.springframework.web.reactive.function.server.ServerResponse;
import reactor.core.publisher.Mono;
import reactor.core.scheduler.Schedulers;
import run.halo.app.plugin.ReactiveSettingFetcher;

@RestController
public class Adsos4HaloProxy {
  public static final String LICENSE = "MIT";
  public static final String PROXY_ROUTE = "/apis/adsos4.run/v1alpha1/proxy/{*path}";
  private static final String PROXY_PREFIX = "/apis/adsos4.run/v1alpha1/proxy";
  private static final Set<String> ALLOWED_METHODS = Set.of("GET", "POST", "OPTIONS");
  private static final Map<String, String> ALLOWED_CONTENT_TYPES = Map.ofEntries(
      Map.entry("/v1/ad/request", "application/json"),
      Map.entry("/v1/ad/url", "application/json"),
      Map.entry("/v1/bid", "application/json"),
      Map.entry("/v1/events", "application/json"),
      Map.entry("/v1/events/batch", "application/json"),
      Map.entry("/v1/imp", "application/json"),
      Map.entry("/v1/view", "application/json"),
      Map.entry("/v1/click", "application/json"),
      Map.entry("/v1/track/click", "application/json"),
      Map.entry("/v1/sdk/config", "application/json"),
      Map.entry("/sdk/adsos.js", "application/javascript; charset=utf-8"),
      Map.entry("/sdk/adsos-vast.js", "application/javascript; charset=utf-8"),
      Map.entry("/sdk/adsos4-universal.js", "application/javascript; charset=utf-8"),
      Map.entry("/sdk/adsos-rt.js", "application/javascript; charset=utf-8"),
      Map.entry("/sdk/adsos-cmp.js", "application/javascript; charset=utf-8"),
      Map.entry("/sdk/adsos-verify-wrapper.js", "application/javascript; charset=utf-8"),
      Map.entry("/v1/vast", "application/xml; charset=utf-8"),
      Map.entry("/v1/ad/vast", "application/xml; charset=utf-8"),
      Map.entry("/v1/reservations/release", "application/json"),
      Map.entry("/v1/verification/events", "application/json"),
      Map.entry("/v1/spc", "application/json"),
      Map.entry("/v1/why-this-ad", "text/html; charset=utf-8"),
      Map.entry("/v1/public/ad-feedback", "application/json"),
      Map.entry("/v1/public/cmp/receipt", "application/json"),
      Map.entry("/v1/public/privacy/visitor-dsar", "application/json"));
  private static final Set<String> ALLOWED_PATHS = ALLOWED_CONTENT_TYPES.keySet();
  private static final java.util.regex.Pattern VERSIONED_SDK_PATTERN =
      java.util.regex.Pattern.compile("^/sdk/v[0-9A-Za-z._-]{1,32}/[A-Za-z0-9._-]+\\.(js|mjs|json|css|map)$");
  private static final java.util.regex.Pattern CUSTOM_SDK_PATTERN =
      java.util.regex.Pattern.compile("^/sdk/custom/[0-9a-f]{64}/[A-Za-z0-9._/-]+\\.(js|mjs|json|css|map)$");

  private static String resolveAllowedContentType(String cleanPath) {
    if (cleanPath == null || cleanPath.isEmpty() || cleanPath.contains("..") || cleanPath.contains("//")) {
      return null;
    }
    String known = ALLOWED_CONTENT_TYPES.get(cleanPath);
    if (known != null) {
      return known;
    }
    java.util.regex.Matcher mv = VERSIONED_SDK_PATTERN.matcher(cleanPath);
    java.util.regex.Matcher mc = mv.matches() ? mv : CUSTOM_SDK_PATTERN.matcher(cleanPath);
    if (mv.matches() || mc.matches()) {
      String ext = (mv.matches() ? mv.group(1) : mc.group(1)).toLowerCase();
      if ("css".equals(ext)) return "text/css; charset=utf-8";
      if ("json".equals(ext) || "map".equals(ext)) return "application/json";
      return "application/javascript; charset=utf-8";
    }
    return null;
  }

  private static final ObjectMapper JSON = new ObjectMapper();
  private static volatile JsonNode cachedBundledConfig;

  public static JsonNode loadBundledConfig() {
    if (cachedBundledConfig != null) {
      return cachedBundledConfig;
    }
    try {
      Path localCfg = Path.of("adsos4-config.json");
      if (Files.isRegularFile(localCfg)) {
        cachedBundledConfig = JSON.readTree(Files.readString(localCfg, StandardCharsets.UTF_8));
        return cachedBundledConfig;
      }
      try (InputStream is = Adsos4HaloProxy.class.getClassLoader().getResourceAsStream("adsos4-config.json")) {
        if (is != null) {
          cachedBundledConfig = JSON.readTree(is);
          return cachedBundledConfig;
        }
      }
    } catch (Exception ignored) {
      // Optional bundled adsos4-config.json; fall back to Halo ReactiveSettingFetcher.
    }
    return JSON.createObjectNode();
  }

  public static String resolveWithBundle(JsonNode basic, String settingKey, String... bundleKeys) {
    String val = basic != null ? basic.path(settingKey).asText("").trim() : "";
    if (!val.isEmpty()) {
      return val;
    }
    JsonNode bundled = loadBundledConfig();
    for (String key : bundleKeys) {
      String b = bundled.path(key).asText("").trim();
      if (!b.isEmpty()) {
        return b;
      }
    }
    return "";
  }

  private final ReactiveSettingFetcher settingFetcher;

  @Autowired
  public Adsos4HaloProxy(ReactiveSettingFetcher settingFetcher) {
    this.settingFetcher = settingFetcher;
  }

  private static String normalizeProxyPath(String rawPath, String rawQuery) {
    String p = rawPath == null ? "" : rawPath.trim();
    if (!p.startsWith("/")) {
      p = "/" + p;
    }
    if (rawQuery != null && !rawQuery.isEmpty() && !p.contains("?")) {
      return p + "?" + rawQuery;
    }
    return p;
  }

  private Mono<ResponseEntity<String>> executeProxy(
      String method,
      String pathAndQuery,
      String forwardedFor,
      String forwardedUa,
      String body) {
    return settingFetcher.get("basic")
        .flatMap(basic -> {
          boolean antiAdblock = basic.path("antiAdblockProxy").asBoolean(true);
          String displayOrigin = resolveWithBundle(basic, "displayOrigin", "display_origin", "sdk_origin").replaceAll("/+$", "");
          if (!antiAdblock) {
            return Mono.just(ResponseEntity.status(403)
                .contentType(MediaType.APPLICATION_JSON)
                .body("{\"ok\":false,\"error\":\"proxy_disabled\"}"));
          }
          if (displayOrigin.isEmpty()) {
            return Mono.just(ResponseEntity.status(503)
                .contentType(MediaType.APPLICATION_JSON)
                .body("{\"ok\":false,\"error\":\"proxy_unconfigured\"}"));
          }
          if ("OPTIONS".equalsIgnoreCase(method)) {
            return Mono.just(ResponseEntity.noContent().build());
          }
          String brandId = resolveWithBundle(basic, "brandId", "brand_id");
          String proxySecret = resolveWithBundle(basic, "proxySecret", "proxy_secret");
          String siteId = resolveWithBundle(basic, "siteId", "site_id");
          return Mono.fromCallable(() -> {
            HttpResponse<String> resp = forwardSigned(
                displayOrigin,
                brandId,
                proxySecret,
                siteId,
                forwardedFor,
                forwardedUa,
                "",
                method,
                pathAndQuery,
                body);
            int qIdx = pathAndQuery.indexOf('?');
            String clean = qIdx >= 0 ? pathAndQuery.substring(0, qIdx) : pathAndQuery;
            String defaultCt = resolveAllowedContentType(clean);
            String ct = resp.headers().firstValue("Content-Type")
                .orElse(defaultCt != null ? defaultCt : "application/json");
            return ResponseEntity.status(resp.statusCode())
                .header("Content-Type", ct)
                .body(resp.body());
          }).subscribeOn(Schedulers.boundedElastic());
        })
        .onErrorResume(IllegalArgumentException.class, err -> {
          int status = "method_not_allowed".equals(err.getMessage()) ? 405 : 403;
          return Mono.just(ResponseEntity.status(status)
              .contentType(MediaType.APPLICATION_JSON)
              .body("{\"ok\":false,\"error\":\"" + err.getMessage() + "\"}"));
        })
        .onErrorResume(err -> Mono.just(ResponseEntity.status(502)
            .contentType(MediaType.APPLICATION_JSON)
            .body("{\"ok\":false,\"error\":\"upstream_error\"}")));
  }

  @RequestMapping(
      path = PROXY_ROUTE,
      method = {RequestMethod.GET, RequestMethod.POST, RequestMethod.OPTIONS})
  public Mono<ResponseEntity<String>> proxy(
      @PathVariable("path") String path,
      ServerHttpRequest request,
      @RequestBody(required = false) Mono<String> bodyMono) {
    String method = request.getMethod() != null ? request.getMethod().name() : "GET";
    String pathAndQuery = normalizeProxyPath(path, request.getURI().getRawQuery());
    InetSocketAddress remote = request.getRemoteAddress();
    String fwdFor = remote != null && remote.getAddress() != null ? remote.getAddress().getHostAddress() : "";
    String fwdUa = request.getHeaders().getFirst("User-Agent");
    Mono<String> body = bodyMono != null ? bodyMono.defaultIfEmpty("") : Mono.just("");
    return body.flatMap(b -> executeProxy(method, pathAndQuery, fwdFor, fwdUa == null ? "" : fwdUa, b));
  }

  public Mono<ServerResponse> handleRouterRequest(ServerRequest request) {
    String rawFull = request.path();
    String subPath = rawFull.startsWith(PROXY_PREFIX)
        ? rawFull.substring(PROXY_PREFIX.length())
        : request.pathVariables().getOrDefault("path", "");
    String pathAndQuery = normalizeProxyPath(subPath, request.uri().getRawQuery());
    String method = request.methodName();
    String fwdFor = request.remoteAddress()
        .map(addr -> addr.getAddress() != null ? addr.getAddress().getHostAddress() : "")
        .orElse("");
    String fwdUa = request.headers().firstHeader("User-Agent");
    return request.bodyToMono(String.class)
        .defaultIfEmpty("")
        .flatMap(b -> executeProxy(method, pathAndQuery, fwdFor, fwdUa == null ? "" : fwdUa, b))
        .flatMap(entity -> {
          ServerResponse.BodyBuilder builder = ServerResponse.status(entity.getStatusCode());
          String ct = entity.getHeaders().getFirst("Content-Type");
          if (ct != null && !ct.isEmpty()) {
            builder.header("Content-Type", ct);
          }
          String respBody = entity.getBody();
          return respBody == null ? builder.build() : builder.bodyValue(respBody);
        });
  }

  @GetMapping(path = "/ads.txt", produces = MediaType.TEXT_PLAIN_VALUE)
  public Mono<ResponseEntity<String>> adsTxt() {
    return settingFetcher.get("basic")
        .flatMap(basic -> Mono.fromCallable(() -> syncAdsTxt(
                resolveWithBundle(basic, "publisherApiOrigin", "publisher_api_origin"),
                resolveWithBundle(basic, "displayOrigin", "display_origin", "sdk_origin"),
                resolveWithBundle(basic, "brandId", "brand_id"),
                resolveWithBundle(basic, "siteId", "site_id")))
            .subscribeOn(Schedulers.boundedElastic()))
        .map(txt -> ResponseEntity.ok().contentType(MediaType.TEXT_PLAIN).body(txt))
        .onErrorReturn(ResponseEntity.ok().contentType(MediaType.TEXT_PLAIN).body(""));
  }

  public Mono<ServerResponse> handleAdsTxtRequest(ServerRequest request) {
    return adsTxt().flatMap(entity -> ServerResponse.ok()
        .contentType(MediaType.TEXT_PLAIN)
        .bodyValue(entity.getBody() == null ? "" : entity.getBody()));
  }

  public static String signProxyCanonical(
      String secret,
      String ts,
      String siteId,
      String forwardedFor,
      String forwardedUa,
      String method,
      String requestUri) throws Exception {
    String canonical = ts + "\n" + siteId + "\n" + forwardedFor + "\n" + forwardedUa + "\n" + method.toUpperCase() + "\n" + requestUri;
    Mac mac = Mac.getInstance("HmacSHA256");
    mac.init(new SecretKeySpec(secret.getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
    return HexFormat.of().formatHex(mac.doFinal(canonical.getBytes(StandardCharsets.UTF_8)));
  }

  public static HttpResponse<String> forward(String displayOrigin, String brandId, String method, String path, String body) throws Exception {
    return forwardSigned(displayOrigin, brandId, "", "", "", "", "", method, path, body);
  }

  public static HttpResponse<String> forwardSigned(
      String displayOrigin,
      String brandId,
      String proxySecret,
      String siteId,
      String forwardedFor,
      String forwardedUa,
      String timestampSec,
      String method,
      String pathAndQuery,
      String body) throws Exception {
    String normMethod = method == null ? "GET" : method.trim().toUpperCase();
    if (!ALLOWED_METHODS.contains(normMethod)) {
      throw new IllegalArgumentException("method_not_allowed");
    }
    String raw = pathAndQuery == null ? "" : pathAndQuery.trim();
    int qIdx = raw.indexOf('?');
    String cleanPath = qIdx >= 0 ? raw.substring(0, qIdx) : raw;
    String query = qIdx >= 0 ? raw.substring(qIdx + 1) : "";
    if (resolveAllowedContentType(cleanPath) == null) {
      throw new IllegalArgumentException("forbidden_proxy_path");
    }
    String reqUri = cleanPath + (query.isEmpty() ? "" : "?" + query);
    HttpClient client = HttpClient.newBuilder()
        .sslContext(SSLContext.getDefault())
        .connectTimeout(Duration.ofSeconds(5))
        .build();
    String fwdFor = forwardedFor == null ? "" : forwardedFor.trim();
    String fwdUa = forwardedUa == null ? "" : forwardedUa.trim();
    if (fwdUa.length() > 512) {
      fwdUa = fwdUa.substring(0, 512);
    }
    String cleanSite = siteId == null ? "" : siteId.trim();
    String ts = (timestampSec == null || timestampSec.isEmpty()) ? String.valueOf(Instant.now().getEpochSecond()) : timestampSec.trim();
    HttpRequest.Builder req = HttpRequest.newBuilder()
        .uri(URI.create(displayOrigin.replaceAll("/+$", "") + reqUri))
        .timeout(Duration.ofSeconds(5))
        .header("X-AdsOS-Proxy-Site-ID", cleanSite)
        .header("X-AdsOS-Proxy-Timestamp", ts);
    if ("POST".equals(normMethod)) {
      req.header("Content-Type", "application/json");
    }
    if (brandId != null && !brandId.trim().isEmpty()) {
      req.header("X-AdsOS-Brand-ID", brandId.trim());
    }
    if (!fwdFor.isEmpty()) {
      req.header("X-AdsOS-Forwarded-For", fwdFor);
    }
    if (!fwdUa.isEmpty()) {
      req.header("X-AdsOS-Forwarded-UA", fwdUa);
      req.header("User-Agent", fwdUa);
    }
    if (proxySecret != null && !proxySecret.trim().isEmpty() && !fwdFor.isEmpty()) {
      req.header("X-AdsOS-Proxy-Signature", signProxyCanonical(proxySecret.trim(), ts, cleanSite, fwdFor, fwdUa, normMethod, reqUri));
    }
    if ("POST".equals(normMethod)) {
      req.POST(HttpRequest.BodyPublishers.ofString(body == null ? "" : body));
    } else if ("OPTIONS".equals(normMethod)) {
      req.method("OPTIONS", HttpRequest.BodyPublishers.noBody());
    } else {
      req.GET();
    }
    return client.send(req.build(), HttpResponse.BodyHandlers.ofString());
  }

  public static String syncAdsTxt(String publisherApiOrigin, String displayOrigin, String brandId, String siteId) throws Exception {
    String base = (publisherApiOrigin != null && !publisherApiOrigin.isEmpty() ? publisherApiOrigin : displayOrigin);
    if (base == null || base.isEmpty() || siteId == null || siteId.isEmpty()) {
      return "";
    }
    HttpClient client = HttpClient.newBuilder()
        .sslContext(SSLContext.getDefault())
        .connectTimeout(Duration.ofSeconds(5))
        .build();
    String cleanBase = base.replaceAll("/+$", "");
    String encodedSite = URLEncoder.encode(siteId, StandardCharsets.UTF_8);
    String[] targets = new String[] {
        cleanBase + "/v1/public/ads.txt?site_id=" + encodedSite,
        cleanBase + "/v1/sites/" + encodedSite + "/ads-txt"
    };
    for (String target : targets) {
      HttpRequest.Builder req = HttpRequest.newBuilder()
          .uri(URI.create(target))
          .timeout(Duration.ofSeconds(5))
          .header("Accept", "text/plain");
      if (brandId != null && !brandId.trim().isEmpty()) {
        req.header("X-AdsOS-Brand-ID", brandId.trim());
      }
      HttpResponse<String> resp = client.send(req.GET().build(), HttpResponse.BodyHandlers.ofString());
      if (resp.statusCode() == 200 && resp.body() != null && !resp.body().trim().isEmpty()) {
        return resp.body();
      }
    }
    return "";
  }
}
