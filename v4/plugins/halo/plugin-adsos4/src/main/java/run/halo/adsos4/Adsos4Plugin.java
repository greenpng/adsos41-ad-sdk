/* AdsOS 4.0 Halo 2.x Plugin Entrypoint (MIT License) */
package run.halo.adsos4;

import org.springframework.context.annotation.Bean;
import org.springframework.stereotype.Component;
import org.springframework.web.reactive.function.server.RouterFunction;
import org.springframework.web.reactive.function.server.RouterFunctions;
import org.springframework.web.reactive.function.server.ServerResponse;
import run.halo.app.plugin.BasePlugin;
import run.halo.app.plugin.PluginContext;

@Component
public class Adsos4Plugin extends BasePlugin {
  public static final String LICENSE = "MIT";

  public Adsos4Plugin(PluginContext context) {
    super(context);
  }

  @Bean
  public RouterFunction<ServerResponse> adsos4ProxyRoutes(Adsos4HaloProxy proxy) {
    return RouterFunctions.route()
        .GET(Adsos4HaloProxy.PROXY_ROUTE, proxy::handleRouterRequest)
        .POST(Adsos4HaloProxy.PROXY_ROUTE, proxy::handleRouterRequest)
        .OPTIONS(Adsos4HaloProxy.PROXY_ROUTE, proxy::handleRouterRequest)
        .GET("/ads.txt", proxy::handleAdsTxtRequest)
        .build();
  }

  @Override
  public void start() {
    // Hydrate bundled adsos4-config.json on plugin activation / first boot.
    Adsos4HaloProxy.loadBundledConfig();
  }

  @Override
  public void stop() {
    // Cleanup handled by Halo plugin lifecycle.
  }
}
