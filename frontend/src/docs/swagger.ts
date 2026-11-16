import SwaggerUI from "swagger-ui-dist/swagger-ui-bundle.js";
import "swagger-ui-dist/swagger-ui.css";
import { configuration, showEndpoint, showError } from "./common";
async function start() {
  await configuration();
  const response = await fetch("/api-docs/generated/openapi.json", {
    cache: "no-store",
  });
  if (!response.ok) throw new Error("Kontrak OpenAPI belum dapat dimuat.");
  const spec = await response.json();
  showEndpoint("endpoint", spec.servers[0].url);
  const origins = new Set<string>(spec.servers.map((server: { url: string }) => new URL(server.url).origin));
  for (const item of Object.values(spec.paths) as Record<string, any>[]) {
    for (const method of ["get", "post", "put", "patch", "delete", "options", "head", "trace"]) {
      for (const server of item[method]?.servers ?? []) origins.add(new URL(server.url).origin);
    }
  }
  SwaggerUI({
    dom_id: "#swagger-ui",
    spec,
    deepLinking: true,
    validatorUrl: null,
    persistAuthorization: false,
    displayRequestDuration: true,
    defaultModelsExpandDepth: 0,
    docExpansion: "list",
    supportedSubmitMethods: ["get", "post"],
    requestInterceptor(request: {
      url: string;
      credentials?: RequestCredentials;
    }) {
      const url = new URL(request.url);
      if (!origins.has(url.origin))
        throw new Error("Endpoint di luar layanan dokumentasi tidak diizinkan.");
      if (["/auth/login", "/auth/callback"].includes(url.pathname))
        throw new Error(
          "Alur Google memakai redirect dan cookie. Jalankan login melalui tombol Masuk dengan Google di website ZENTA.",
        );
      request.credentials = "omit";
      return request;
    },
  });
}
start().catch(showError);
