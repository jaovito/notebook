import { join, resolve } from "node:path";
import type { Plugin } from "vite";

export function offlineShell(): Plugin {
  let directory = "";
  let workerPath = "";
  return {
    name: "offline-notebook-shell",
    apply: "build",
    configResolved(config) {
      directory = resolve(config.root, config.build.outDir);
      workerPath = resolve(config.root, "pwa/service-worker.ts");
    },
    async closeBundle() {
      const paths = [
        ...new Bun.Glob("**/*").scanSync({ cwd: directory, onlyFiles: true }),
      ]
        .filter((file) => file !== "sw.js")
        .sort();

      const hash = new Bun.CryptoHasher("sha256");

      hash.update(await Bun.file(workerPath).arrayBuffer());
      for (const file of paths) {
        hash.update(file);
        hash.update(await Bun.file(join(directory, file)).arrayBuffer());
      }
      const result = await Bun.build({
        entrypoints: [workerPath],
        target: "browser",
        minify: true,
        define: {
          __SHELL__: JSON.stringify(paths.map((path) => `/${path}`)),
          __CACHE__: JSON.stringify(`notebook-shell-${hash.digest("hex").slice(0, 20)}`),
        },
      });

      const script = result.outputs[0];
      if (!result.success || !script) {
        throw new Error("Offline shell build failed.");
      }
      await Bun.write(join(directory, "sw.js"), script);
    },
  };
}
