import SwaggerUI from "swagger-ui-dist/swagger-ui-bundle.js";
import "swagger-ui-dist/swagger-ui.css";
import { configuration, showEndpoint, showError } from "./common";
async function start() {
  const config = await configuration();
  showEndpoint("endpoint", config.authUrl);
  const response = await fetch("/api-docs/generated/openapi.json", {
    cache: "no-store",
  });
  if (!response.ok) throw new Error("Kontrak OpenAPI Auth belum dapat dimuat.");
  const spec = await response.json();
  // Select the endpoint of this build; keep the source's production/local server choices.
  spec.servers = [
    { url: config.authUrl, description: "Auth untuk halaman dokumentasi ini" },
    ...spec.servers.filter(
      (server: { url: string }) => server.url !== config.authUrl,
    ),
  ];
  const origins = new Set(
    spec.servers.map((server: { url: string }) => new URL(server.url).origin),
  );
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
        throw new Error("Endpoint di luar layanan Auth tidak diizinkan.");
      if (["/auth/login", "/auth/callback"].includes(url.pathname))
        throw new Error(
          "Alur Google memakai redirect dan cookie. Jalankan login melalui tombol Masuk dengan Google di website Pasar UMKM.",
        );
      request.credentials = "omit";
      return request;
    },
  });
}
start().catch(showError);
