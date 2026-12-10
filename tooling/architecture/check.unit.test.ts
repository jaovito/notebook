import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { checkArchitecture } from "./check";

async function inspect(files: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), "caderno-boundaries-"));

  try {
    const inputs = {
      "apps/web/tsconfig.json": JSON.stringify({
        compilerOptions: {
          paths: { "@features/*": ["./src/features/*"], "@shared/*": ["./src/shared/*"] },
        },
      }),
      "packages/backend/package.json": JSON.stringify({
        name: "@caderno/backend",
        exports: { ".": "./src/index.ts" },
      }),
      "packages/backend/src/index.ts": "export const version = 1;",
      ...files,
    };
    for (const [path, text] of Object.entries(inputs)) {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), text);
    }

    mkdirSync(join(root, "node_modules/@caderno"), { recursive: true });
    symlinkSync(
      join(root, "packages/backend"),
      join(root, "node_modules/@caderno/backend"),
      "dir",
    );

    return await checkArchitecture(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test("app can compose a feature through its public API and a feature can depend on shared", async () => {
  const errors = await inspect({
    "apps/web/src/app/router.ts": 'export { page } from "@features/editor";',
    "apps/web/src/features/editor/index.ts": 'export { page } from "./page";',
    "apps/web/src/features/editor/page.ts": 'export { page } from "@shared/page";',
    "apps/web/src/shared/page.ts": "export const page = 1;",
  });

  expect(errors).toEqual([]);
});

test("aliases, relative paths, dynamic imports and re-exports obey web boundaries", async () => {
  const errors = await inspect({
    "apps/web/src/app/router.ts": 'export { page } from "@features/editor/page";',
    "apps/web/src/features/editor/index.ts": 'export const page = import("../library");',
    "apps/web/src/features/editor/page.ts":
      'export { version as page } from "@caderno/backend";',
    "apps/web/src/features/library/index.ts": "export const books = [];",
    "apps/web/src/shared/preferences.ts":
      'export type { books } from "../features/library";',
  });

  const messages = errors.join("\n");
  expect(messages).toContain("Use the feature's public index.ts");
  expect(messages).toContain("Compose features in app");
  expect(messages).toContain("Browser code cannot import server modules");
  expect(messages).toContain("Shared code cannot depend on a feature");
});

test("app imports shared through its alias and browser code cannot load server configuration", async () => {
  const errors = await inspect({
    ".env.local": "TEST_SETTING=placeholder",
    "apps/web/src/app/bootstrap.ts": [
      'import { version } from "../shared/version";',
      'import settings from "../../../../.env.local?raw";',
    ].join("\n"),
    "apps/web/src/shared/version.ts": "export const version = 1;",
  });

  expect(errors.join("\n")).toContain("through the @shared/ alias");
  expect(errors.join("\n")).toContain("private configuration");
});

test("the ink engine stays independent of React and persistence accesses no server runtime", async () => {
  const errors = await inspect({
    "packages/ink-core/src/sample.ts": 'export { useMemo } from "react";',
    "packages/local-data/src/database.ts": 'export { SQL } from "bun";',
  });

  expect(errors.join("\n")).toContain("independent of React");
  expect(errors.join("\n")).toContain("cannot import server modules");
});

test("a backend domain cannot depend on adapters, runtime services or another context's internals", async () => {
  const errors = await inspect({
    "packages/backend/src/modules/identity/domain/session.ts": [
      'import { database } from "../adapters/database";',
      'import type { Resource } from "../../documents/domain/resource";',
      'export { SQL } from "bun";',
    ].join("\n"),
    "packages/backend/src/modules/identity/adapters/database.ts":
      "export const database = 1;",
    "packages/backend/src/modules/documents/domain/resource.ts":
      "export interface Resource { id: string }",
  });

  expect(errors).toHaveLength(3);
  expect(errors.join("\n")).toContain("through public.ts");
});

test("API runtime cannot import its database administration tools", async () => {
  const errors = await inspect({
    "apps/api/src/main.ts": 'import "../db/bootstrap";',
    "apps/api/db/bootstrap.ts": "export {};",
  });

  expect(errors.join("\n")).toContain("Application code cannot import from tooling");
});

test("request-serving modules use parameterized SQL tagged templates", async () => {
  const raw = 'export const sample = () => connection.unsafe("SELECT 1");';
  const errors = await inspect({
    "apps/api/src/routes.ts": [
      "const sample = 7;",
      'void connection.unsafe<{ sample: number }[]>("SELECT 1");',
      'void connection?.["unsafe"]?.("SELECT 1");',
    ].join("\n"),
    "packages/backend/src/records.ts":
      'export const read = () => pool.primary.unsafe("SELECT 1");',
    "apps/api/tests/fixture.ts": raw,
    "apps/api/db/operator.ts": raw,
    "apps/web/src/shared/example.ts": 'export const label = "connection.unsafe()";',
  });

  expect(errors.map((error) => error.split(": ").at(0)).sort()).toEqual([
    "apps/api/src/routes.ts:2",
    "apps/api/src/routes.ts:3",
    "packages/backend/src/records.ts:1",
  ]);
  expect(
    errors.every((error) => error.includes("Use parameterized SQL tagged templates")),
  ).toBe(true);
});

test("cycles, computed module paths and unexported workspace subpaths fail", async () => {
  const errors = await inspect({
    "apps/web/src/shared/a.ts": 'import "./b";',
    "apps/web/src/shared/b.ts": 'import "./a";',
    "apps/web/src/shared/dynamic.ts":
      "export const load = (name: string) => import(name);",
    "apps/api/src/entry.ts": 'import "@caderno/backend/src/index";',
  });

  const messages = errors.join("\n");
  expect(messages).toContain("Import cycle");
  expect(messages).toContain("literal module specifier");
  expect(messages).toContain("Unresolved project import");
});

test("HTTP adapters and use cases delegate persistence and keep transport frameworks outside the core", async () => {
  const errors = await inspect({
    "apps/api/src/documents/routes.ts": 'import type { SQL } from "bun";',
    "apps/api/src/composition/api.ts": 'import type { SQL } from "bun";',
    "packages/backend/src/modules/documents/public.ts": "export const marker = true;",
    "packages/backend/src/modules/documents/application/sync.ts": [
      'import { marker } from "../public";',
      'import type { Hono } from "hono";',
      "const row = await db`SELECT id FROM records`;",
    ].join("\n"),
    "packages/backend/src/modules/documents/adapters/records.ts":
      "const row = await db`SELECT id FROM records`;",
  });

  expect(errors).toHaveLength(4);
  const messages = errors.join("\n");
  expect(messages).toContain("inject a port into the transport");
  expect(messages).toContain("own public entry point");
  expect(messages).toContain("access infrastructure through ports");
  expect(messages).toContain("Move database queries");
});
