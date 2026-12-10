import { readdirSync, readFileSync } from "node:fs";
import { dirname, extname, join } from "node:path";
import type { Plugin } from "vite";

const contentTypes: Record<string, string> = {
  ".js": "text/javascript",
  ".wasm": "application/wasm",
  ".ttf": "font/ttf",
};

export function pdfAssets(): Plugin {
  const resources = dirname(Bun.resolveSync("pdfjs-dist/package.json", import.meta.dir));
  const assets = new Map<string, string>([
    ["pdf-assets/LICENSE", join(resources, "LICENSE")],
  ]);
  for (const folder of ["cmaps", "standard_fonts", "iccs", "wasm"]) {
    for (const file of readdirSync(join(resources, folder))) {
      if (!file.startsWith("quickjs")) {
        assets.set(`pdf-assets/${folder}/${file}`, join(resources, folder, file));
      }
    }
  }
  return {
    name: "notebook-pdf-assets",
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const path = assets.get((request.url ?? "").split("?")[0]?.slice(1) ?? "");
        if (!path) {
          next();
          return;
        }
        response.setHeader(
          "Content-Type",
          contentTypes[extname(path)] ?? "application/octet-stream",
        );
        response.end(readFileSync(path));
      });
    },
    generateBundle() {
      for (const [fileName, path] of assets) {
        this.emitFile({ type: "asset", fileName, source: readFileSync(path) });
      }
    },
  };
}
