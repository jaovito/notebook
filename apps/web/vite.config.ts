import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { offlineShell } from "./pwa/build-shell.ts";
import { pdfAssets } from "./pwa/pdf-assets.ts";
import { contentSecurityPolicy } from "./serve";

export default defineConfig({
  plugins: [react(), pdfAssets(), offlineShell()],
  resolve: { tsconfigPaths: true },
  preview: {
    port: 5173,
    strictPort: true,
    headers: {
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": contentSecurityPolicy,
    },
  },
  server: {
    port: Number(process.env.WEB_PORT ?? 45173),
    strictPort: true,
    proxy: {
      "/api/": {
        target: process.env.API_ORIGIN ?? "http://127.0.0.1:3000",
        rewrite: (path) => path.slice("/api".length),
      },
    },
  },
});
