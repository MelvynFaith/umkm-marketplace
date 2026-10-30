import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { parse, stringify } from "yaml";
import { buildSchema, validateSchema } from "graphql";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const output = resolve(root, "frontend/public/api-docs/generated");
const yaml = await readFile(
  resolve(root, "services/auth/openapi.yaml"),
  "utf8",
);
const spec = parse(yaml);
if (
  spec.openapi !== "3.0.3" ||
  !spec.paths?.["/auth/token"] ||
  !spec.servers?.length
)
  throw new Error("Invalid Auth OpenAPI source");
function validateRefs(value) {
  if (!value || typeof value !== "object") return;
  if (typeof value.$ref === "string") {
    if (!value.$ref.startsWith("#/"))
      throw new Error("External contract references are not supported");
    const resolved = value.$ref
      .slice(2)
      .split("/")
      .reduce(
        (node, key) => node?.[key.replaceAll("~1", "/").replaceAll("~0", "~")],
        spec,
      );
    if (!resolved) throw new Error("Unresolved contract reference");
  }
  Object.values(value).forEach(validateRefs);
}
validateRefs(spec);
const schema = await readFile(
  resolve(root, "services/catalog/schema.graphql"),
  "utf8",
);
if (validateSchema(buildSchema(schema)).length)
  throw new Error("Invalid Catalog SDL source");
const config = {
  authUrl: process.env.VITE_AUTH_URL || "http://127.0.0.1:3001",
  catalogUrl: process.env.VITE_CATALOG_URL || "http://127.0.0.1:3002/graphql",
};
for (const value of Object.values(config)) {
  const url = new URL(value, "http://127.0.0.1:5173");
  if (
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    (url.protocol !== "https:" &&
      !(
        url.protocol === "http:" &&
        ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)
      ))
  )
    throw new Error("Only public endpoint URLs may be included in API docs");
}
// Preserve the direct-service source contract for the session-08 deployment.
if (process.env.VITE_GATEWAY_URL) {
  const gateway = new URL(process.env.VITE_GATEWAY_URL);
  if (gateway.href !== `${gateway.origin}/` || gateway.username || gateway.password ||
      gateway.origin !== config.authUrl || config.catalogUrl !== `${gateway.origin}/graphql`)
    throw new Error("Gateway documentation endpoints must share the configured public origin");
  spec.servers = [{ url: gateway.origin, description: "Gateway sesi 09" }];
  spec.paths["/auth/health"] = spec.paths["/health"];
  delete spec.paths["/health"];
  delete spec.paths["/"];
  spec.info.title = "Marketplace UMKM - Auth melalui Gateway Sesi 09";
}
await mkdir(output, { recursive: true });
await Promise.all([
  writeFile(
    resolve(output, "openapi.json"),
    JSON.stringify(spec, null, 2) + "\n",
  ),
  writeFile(resolve(output, "openapi.yaml"), process.env.VITE_GATEWAY_URL ? stringify(spec) : yaml),
  writeFile(resolve(output, "schema.graphql"), schema),
  writeFile(
    resolve(output, "config.json"),
    JSON.stringify(config, null, 2) + "\n",
  ),
]);
console.log(
  "API docs generated from Auth OpenAPI and Catalog SDL; no credentials included.",
);
