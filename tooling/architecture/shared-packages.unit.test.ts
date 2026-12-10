import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkSharedPackages } from "./shared-packages";

test("counts distinct app consumers through runtime dependencies and excludes dev-only uses", async () => {
  const root = mkdtempSync(join(tmpdir(), "notebook-shared-packages-"));

  try {
    const manifests = {
      "apps/reader": { dependencies: { contracts: "workspace:*", model: "workspace:*" } },
      "apps/processor": {
        dependencies: { contracts: "workspace:*", storage: "workspace:*" },
        devDependencies: { fixtures: "workspace:*" },
      },
      "packages/contracts": { dependencies: { model: "workspace:*" } },
      "packages/model": { devDependencies: { storage: "workspace:*" } },
      "packages/storage": {},
      "packages/fixtures": {},
    };

    for (const [path, dependencies] of Object.entries(manifests)) {
      const dir = join(root, path);
      mkdirSync(dir, { recursive: true });
      writeFileSync(
        join(dir, "package.json"),
        JSON.stringify({ name: path.split("/")[1], ...dependencies }),
      );
    }

    expect(await checkSharedPackages(root)).toEqual([
      "packages/fixtures/package.json: Shared packages require at least two production app consumers. Current consumers: none.",
      "packages/storage/package.json: Shared packages require at least two production app consumers. Current consumers: processor.",
    ]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
