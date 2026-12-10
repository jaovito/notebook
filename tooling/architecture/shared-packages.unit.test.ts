import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkSharedPackages } from "./shared-packages";

test("counts distinct app consumers through runtime dependencies and excludes dev-only uses", async () => {
  const root = mkdtempSync(join(tmpdir(), "notebook-shared-packages-"));

  try {
    const manifests = {
      "apps/reader": {
        dependencies: {
          "@notebook/contracts": "workspace:*",
          "@notebook/model": "workspace:*",
        },
      },
      "apps/processor": {
        dependencies: {
          "@notebook/contracts": "workspace:*",
          "@notebook/storage": "workspace:*",
        },
        devDependencies: { "@notebook/fixtures": "workspace:*" },
      },
      "packages/contracts": { dependencies: { "@notebook/model": "workspace:*" } },
      "packages/model": { devDependencies: { "@notebook/storage": "workspace:*" } },
      "packages/storage": {},
      "packages/fixtures": {},
    };

    for (const [path, dependencies] of Object.entries(manifests)) {
      const dir = join(root, path);
      mkdirSync(dir, { recursive: true });
      writeFileSync(
        join(dir, "package.json"),
        JSON.stringify({ name: `@notebook/${path.split("/")[1]}`, ...dependencies }),
      );
    }

    expect(await checkSharedPackages(root)).toEqual([
      "packages/fixtures/package.json: Shared packages require at least two production app consumers. Current consumers: none.",
      "packages/storage/package.json: Shared packages require at least two production app consumers. Current consumers: @notebook/processor.",
    ]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("app and library manifests use the project scope and their directory name", async () => {
  const root = mkdtempSync(join(tmpdir(), "notebook-workspace-names-"));

  try {
    for (const [path, name] of [
      ["apps/web", "@other/web"],
      ["packages/contracts", "@notebook/wrong"],
    ] as const) {
      const dir = join(root, path);
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "package.json"), JSON.stringify({ name }));
    }

    const errors = await checkSharedPackages(root);
    expect(errors).toContain("apps/web/package.json: Name this workspace @notebook/web.");
    expect(errors).toContain(
      "packages/contracts/package.json: Name this workspace @notebook/contracts.",
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
