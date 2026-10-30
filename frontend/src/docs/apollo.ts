import { ApolloSandbox } from "@apollo/sandbox";
import { configuration, exampleQuery, showEndpoint, showError } from "./common";
async function start() {
  const config = await configuration();
  showEndpoint("endpoint", config.catalogUrl);
  const hosted = document.getElementById("hosted-sandbox") as HTMLAnchorElement;
  const url = new URL("https://studio.apollographql.com/sandbox/explorer");
  url.searchParams.set("endpoint", config.catalogUrl);
  url.searchParams.set("document", exampleQuery);
  hosted.href = url.href;
  const sample = document.getElementById("example-query");
  if (sample) sample.textContent = exampleQuery;
  const sandbox = new ApolloSandbox({
    target: "#apollo-sandbox",
    initialEndpoint: config.catalogUrl,
    endpointIsEditable: false,
    hideCookieToggle: true,
    runTelemetry: false,
    initialState: {
      document: exampleQuery,
      includeCookies: false,
      pollForSchemaUpdates: false,
    },
    handleRequest: (endpoint, options) => {
      if (new URL(endpoint).href !== config.catalogUrl)
        return Promise.reject(
          new Error("Endpoint Catalog tidak sesuai konfigurasi."),
        );
      return fetch(endpoint, { ...options, credentials: "omit" });
    },
  });
  sandbox.embeddedSandboxIFrameElement.title = "Apollo Sandbox Catalog";
  window.addEventListener("pagehide", () => sandbox.dispose(), { once: true });
}
start().catch(showError);
