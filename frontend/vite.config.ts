import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
export default defineConfig({
  root: fileURLToPath(new URL(".", import.meta.url)),
  plugins: [react()],
  server: {
    host: "127.0.0.1",
    port: 5173,
    strictPort: true,
    proxy: {
      "/api/catalog": {
        target: "http://127.0.0.1:3002",
        rewrite: (p) => p.replace(/^\/api\/catalog/, ""),
      },
    },
  },
  preview: { host: "127.0.0.1", port: 4173, strictPort: true },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    rolldownOptions: {
      input: {
        app: fileURLToPath(new URL("index.html", import.meta.url)),
        apiDocs: fileURLToPath(new URL("api-docs/index.html", import.meta.url)),
        swagger: fileURLToPath(
          new URL("api-docs/swagger/index.html", import.meta.url),
        ),
        apollo: fileURLToPath(
          new URL("api-docs/apollo/index.html", import.meta.url),
        ),
      },
    },
  },
});
