import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { checkArchitecture } from "./check";

async function inspect(files: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), "notebook-boundaries-"));

  try {
    const inputs = {
      "apps/web/tsconfig.json": JSON.stringify({
        compilerOptions: {
          paths: { "@features/*": ["./src/features/*"], "@shared/*": ["./src/shared/*"] },
        },
      }),
      "apps/api/package.json": JSON.stringify({
        name: "@notebook/api",
        exports: { ".": "./src/index.ts" },
      }),
      "apps/api/src/index.ts": "export const version = 1;",
      ...files,
    };
    for (const [path, text] of Object.entries(inputs)) {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), text);
    }

    mkdirSync(join(root, "node_modules/@notebook"), { recursive: true });
    symlinkSync(join(root, "apps/api"), join(root, "node_modules/@notebook/api"), "dir");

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
      'export { version as page } from "../../../../api/src/modules/documents/public";',
    "apps/api/src/modules/documents/public.ts": "export const version = 1;",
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

test("shared contracts and document data remain independent of server and UI frameworks", async () => {
  const errors = await inspect({
    "packages/document-model/src/sample.ts": 'export { useMemo } from "react";',
    "apps/web/src/shared/local-data/database.ts": [
      'export { useEffect } from "react";',
      'export { SQL } from "bun";',
    ].join("\n"),
    "packages/api-contracts/src/sample.ts": [
      'export { readFile } from "node:fs";',
      'export { Server } from "@modelcontextprotocol/server";',
    ].join("\n"),
  });

  expect(errors).toHaveLength(5);
  expect(errors.join("\n")).toContain("independent of React");
  expect(errors.join("\n")).toContain("cannot import server modules");
  expect(errors.join("\n")).toContain("Keep shared wire contracts");
});

test("a backend domain cannot depend on adapters, runtime services or another context's internals", async () => {
  const errors = await inspect({
    "apps/api/src/modules/identity/domain/entities/session.entity.ts": [
      'import { database } from "../../infrastructure/repositories/postgres/account.repository";',
      'import type { Resource } from "../../../documents/domain/entities/resource.entity";',
      'export { SQL } from "bun";',
    ].join("\n"),
    "apps/api/src/modules/identity/infrastructure/repositories/postgres/account.repository.ts":
      "export const database = 1;",
    "apps/api/src/modules/documents/domain/entities/resource.entity.ts":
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
    "apps/api/src/modules/documents/presentation/http/note.routes.ts": [
      "const sample = 7;",
      'void connection.unsafe<{ sample: number }[]>("SELECT 1");',
      'void connection?.["unsafe"]?.("SELECT 1");',
    ].join("\n"),
    "apps/api/src/modules/documents/infrastructure/repositories/postgres/record.repository.ts":
      'export const read = () => pool.primary.unsafe("SELECT 1");',
    "apps/api/tests/fixture.ts": raw,
    "apps/api/db/operator.ts": raw,
    "apps/web/src/shared/example.ts": 'export const label = "connection.unsafe()";',
  });

  expect(errors.map((error) => error.split(": ").at(0)).sort()).toEqual([
    "apps/api/src/modules/documents/infrastructure/repositories/postgres/record.repository.ts:1",
    "apps/api/src/modules/documents/presentation/http/note.routes.ts:2",
    "apps/api/src/modules/documents/presentation/http/note.routes.ts:3",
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
    "apps/api/src/entry.ts": 'import "@notebook/api/src/index";',
  });

  const messages = errors.join("\n");
  expect(messages).toContain("Import cycle");
  expect(messages).toContain("literal module specifier");
  expect(messages).toContain("Unresolved project import");
});

test("HTTP adapters and use cases delegate persistence and keep transport frameworks outside the core", async () => {
  const errors = await inspect({
    "apps/api/src/modules/documents/presentation/http/note.routes.ts":
      'import type { SQL } from "bun";',
    "apps/api/src/composition/api.ts": 'import type { SQL } from "bun";',
    "apps/api/src/modules/documents/public.ts": "export const marker = true;",
    "apps/api/src/modules/documents/application/use-cases/sync-notes.use-case.ts": [
      'import { marker } from "../../public";',
      'import type { Hono } from "hono";',
      "const row = await db`SELECT id FROM records`;",
    ].join("\n"),
    "apps/api/src/modules/documents/infrastructure/repositories/postgres/record.repository.ts":
      "const row = await db`SELECT id FROM records`;",
  });

  expect(errors).toHaveLength(4);
  const messages = errors.join("\n");
  expect(messages).toContain("inject a port into the transport");
  expect(messages).toContain("own public entry point");
  expect(messages).toContain("access infrastructure through ports");
  expect(messages).toContain("Move database queries");
});

test("composition injects repositories and exposes HTTP adapters through the public context API", async () => {
  const errors = await inspect({
    "apps/api/src/runtime/database.ts": [
      'import { SQL } from "bun";',
      "export const ready = (db: SQL) => db`SELECT 1`;",
    ].join("\n"),
    "apps/api/src/modules/documents/domain/entities/note.entity.ts":
      "export interface Note { id: string }",
    "apps/api/src/modules/documents/application/ports/repositories/note.repository.ts": [
      'import type { Note } from "../../../domain/entities/note.entity";',
      "export interface NoteReader { read(id: string): Promise<Note> }",
    ].join("\n"),
    "apps/api/src/modules/documents/application/use-cases/find-note.use-case.ts": [
      'import type { Note } from "../../domain/entities/note.entity";',
      'import type { NoteReader } from "../ports/repositories/note.repository";',
      "export const findNote = (store: NoteReader, id: string): Promise<Note> => store.read(id);",
    ].join("\n"),
    "apps/api/src/modules/documents/infrastructure/repositories/postgres/record.repository.ts":
      [
        'import type { SQL } from "bun";',
        'import type { NoteReader } from "../../../application/ports/repositories/note.repository";',
        `export const records = (db: SQL): NoteReader => ({ read: async id => (await db\`SELECT id FROM notes WHERE id = \${id}\`)[0] });`,
      ].join("\n"),
    "apps/api/src/modules/documents/composition.ts":
      'export { records as createDocuments } from "./infrastructure/repositories/postgres/record.repository";',
    "apps/api/src/modules/documents/public.ts": [
      'export { createDocuments } from "./composition";',
      'export { noteRoute } from "./presentation/http/note.routes";',
    ].join("\n"),
    "apps/api/src/modules/integrations/composition.ts":
      'export { createDocuments } from "../documents/public";',
    "apps/api/src/modules/documents/presentation/http/note.routes.ts":
      'import type { Note } from "../../domain/entities/note.entity"; export const noteRoute = (read: () => Note) => read();',
    "apps/api/src/composition/api.ts":
      'import { createDocuments, noteRoute } from "../modules/documents/public";',
  });

  expect(errors).toEqual([]);
});

test("moving contexts into the API keeps transport, configuration and storage out of the core", async () => {
  const errors = await inspect({
    "apps/api/src/config/settings.ts": "export const db = 1;",
    "apps/api/src/runtime/database.ts": "export const db = 1;",
    "apps/api/src/modules/documents/presentation/http/note.routes.ts": [
      'import { db } from "../../../../runtime/database";',
      'import { records } from "../../infrastructure/repositories/postgres/record.repository";',
    ].join("\n"),
    "apps/api/src/modules/documents/domain/entities/note.entity.ts":
      'import "../../../../config/settings";',
    "apps/api/src/modules/documents/application/use-cases/find-note.use-case.ts": [
      'import "../../presentation/http/note.routes";',
      'import "../../../../runtime/database";',
    ].join("\n"),
    "apps/api/src/modules/documents/infrastructure/repositories/postgres/record.repository.ts":
      "export const records = 1;",
    "packages/example/src/shared.ts": 'import "../../../apps/api/src/config/settings";',
    "apps/reporting/src/handler.ts": 'import { version } from "@notebook/api";',
  });

  const messages = errors.join("\n");
  expect(errors).toHaveLength(7);
  expect(messages).toContain("inject a port into the transport");
  expect(messages).toContain("Inject application ports into presentation");
  expect(messages).toContain("may depend on input adapters");
  expect(messages).toContain("cannot depend on transports");
  expect(messages).toContain("access infrastructure through ports");
  expect(messages).toContain("A shared package cannot depend on an application");
  expect(messages).toContain("Share code between applications through a package");
});

test("repository contracts contain only types and do not depend on a service implementation", async () => {
  const errors = await inspect({
    "apps/api/src/modules/identity/application/ports/repositories/account.repository.ts":
      [
        'import type { Work } from "../../services/challenge.service";',
        "export interface AccountRepository { next: Work }",
        "export const accounts = new Map();",
      ].join("\n"),
    "apps/api/src/modules/identity/application/services/challenge.service.ts":
      "export type Work = () => void;",
    "apps/api/src/modules/identity/application/ports/repositories/session.repository.ts":
      "export interface SessionRepository { revoke(token: string): Promise<void> }",
  });

  expect(errors).toHaveLength(2);
  expect(errors.join("\n")).toContain("only TypeScript contracts");
  expect(errors.join("\n")).toContain("cannot depend on workflow implementations");
});

test("a misplaced module file fails the boundary CLI scan even when nothing imports it", async () => {
  const errors = await inspect({
    "apps/api/src/runtime/notes.ts": "const count = db`SELECT count(*) FROM notes`;",
    "apps/api/src/modules/documents/application/unused.ts":
      "export const placeholder = 1;",
    "apps/api/src/modules/identity/infrastructure/crypto/hash.adapter.ts":
      "export const read = (db) => db`SELECT 1`;",
  });

  expect(errors).toHaveLength(3);
  expect(errors.join("\n")).toContain("runtime/notes.ts:1: Move database queries");
  expect(errors.join("\n")).toContain("application/unused.ts");
  expect(errors.join("\n")).toContain("Move database queries");
});

test("calling another context goes through a local port wired in composition", async () => {
  const errors = await inspect({
    "apps/api/src/modules/documents/public.ts": "export const read = () => 1;",
    "apps/api/src/modules/integrations/composition.ts":
      'import { read } from "../documents/public";',
    "apps/api/src/modules/integrations/application/use-cases/get-note.use-case.ts":
      'import { read } from "../../../documents/public";',
  });

  expect(errors).toHaveLength(1);
  expect(errors[0]).toContain("Inject a local port");
});

test("the scan finds misplaced files outside src and unit tests without their subject", async () => {
  const errors = await inspect({
    "apps/api/helpers/session.repository.ts": "export interface Session {}",
    "apps/api/src/modules/identity/domain/entities/owner.entity.unit.test.ts":
      "export {};",
    "apps/api/src/modules/identity/domain/entities/grant.entity.ts":
      "export interface Grant {}",
    "apps/api/src/modules/identity/domain/entities/grant.entity.unit.test.ts":
      "export {};",
    "apps/api/db/provision.ts": "export {};",
    "apps/api/tests/fixture.ts": "export {};",
  });

  expect(errors).toHaveLength(2);
  expect(errors.join("\n")).toContain("apps/api/helpers/session.repository.ts");
  expect(errors.join("\n")).toContain("owner.entity.unit.test.ts");
});

test("module entry points isolate input adapters from persistence, process settings and other contexts", async () => {
  const module = "apps/api/src/modules/identity";
  const errors = await inspect({
    "apps/api/src/config/origin.ts": "export const origin = 'local';",
    "apps/api/src/modules/documents/public.ts": "export const api = {};",
    [`${module}/public.ts`]: "export const api = {};",
    [`${module}/composition.ts`]: "export const compose = () => ({});",
    [`${module}/presentation/mcp/lookup.tools.ts`]: [
      'import "../../composition";',
      'export type { api } from "../../public";',
      'import type { api as foreignApi } from "../../../documents/public";',
      'import "../../../../config/origin";',
      'import type { Client } from "pg";',
    ].join("\n"),
    [`${module}/domain/policies/session.policy.ts`]:
      'export * from "../../presentation/mcp/lookup.tools";',
    [`${module}/infrastructure/repositories/postgres/account.repository.ts`]:
      'import "../../../presentation/mcp/lookup.tools";',
    "apps/api/src/composition/api.ts":
      'import "../modules/identity/presentation/mcp/lookup.tools";',
  });
  expect(errors).toHaveLength(8);
  const messages = errors.join("\n");
  expect(messages).toContain("through public.ts");
  expect(messages).toContain("Inject application ports into presentation");
  expect(messages).toContain("inject a port into the transport");
  expect(messages).toContain(
    "Only presentation, module composition and public.ts may depend on input adapters",
  );
});

test("rejects a parallel context directory even if nothing imports its files", async () => {
  const errors = await inspect({
    "apps/api/src/billing/invoices.ts": "export {};",
    "apps/api/src/integrations/fixtures/shape.png": "image",
    "apps/api/src/modules/integrations/presentation/mcp/fixtures/shape.png": "image",
    "apps/api/src/modules/billing/presentation/http/invoice.routes.ts": "export {};",
  });
  expect(errors).toHaveLength(2);
  const messages = errors.join("\n");
  expect(messages).toContain("apps/api/src/billing/invoices.ts");
  expect(messages).toContain("apps/api/src/integrations/fixtures/shape.png");
});
