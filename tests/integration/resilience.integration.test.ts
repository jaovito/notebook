import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SQL } from "bun";
import { migrationUrl, requireLocalFixtureDatabase } from "../../apps/api/db/connection";
import { initializeLocalKeyring } from "../../apps/api/db/initialize-keyring";
import { migrate } from "../../apps/api/db/migrate";
import { appRolePassword } from "../../apps/api/src/config/environment";
import { createHealthApp } from "../../apps/api/src/health";
import { createDocuments } from "../../packages/backend/src/modules/documents/public";
import { ServerKeyring } from "../../packages/backend/src/modules/identity/public";
import { checkDatabase } from "../../packages/backend/src/runtime/database";
import { createDocument } from "../../packages/document-model/src/index";

test("saturated database connections degrade readiness and recover after release", async () => {
  const url = new URL("/notebook_test", migrationUrl());
  requireLocalFixtureDatabase(url.href, true);
  const db = new SQL(url.href, { max: 1 });

  try {
    const reserved = await db.reserve();
    const health = createHealthApp(() => checkDatabase(db, 200));

    try {
      expect((await health.request("/ready")).status).toBe(503);
    } finally {
      reserved.release();
    }
    expect((await health.request("/ready")).status).toBe(200);
  } finally {
    await db.close();
  }
});

async function until(check: () => Promise<boolean>) {
  const limit = Date.now() + 15000;
  while (Date.now() < limit) {
    if (await check()) {
      return;
    }
    await Bun.sleep(50);
  }
  throw new Error("The API did not complete the expected job transition.");
}
async function restartDuringRender(db: SQL, runtimeUrl: string, keyFile: string) {
  const keys = new ServerKeyring(await Bun.file(keyFile).json());
  const docs = createDocuments(db, keys);
  const document = createDocument("Restart evidence", "Journal");
  const owner = crypto.randomUUID();
  await db`INSERT INTO identity.accounts(id,login_key) VALUES (${owner},'restart@example.test')`;
  const operation = { operationId: crypto.randomUUID(), expectedRevision: 0, document };
  expect(await docs.push(owner, operation)).toEqual({
    outcome: "committed",
    revision: 1,
  });
  const start = () =>
    Bun.spawn([process.execPath, "apps/api/src/main.ts"], {
      env: {
        ...process.env,
        NODE_ENV: "test",
        HOST: "127.0.0.1",
        PORT: "0",
        DATABASE_URL: runtimeUrl,
        NOTEBOOK_LISTEN_DATABASE_URL: runtimeUrl,
        NOTEBOOK_WEB_ORIGIN: "http://localhost",
        NOTEBOOK_KEYRING_FILE: keyFile,
        MCP_ENABLED: "false",
        MCP_PROBE_ENABLED: "false",
      },
      stdout: "ignore",
      stderr: "ignore",
    });

  let instance: ReturnType<typeof start> | undefined;

  try {
    await db.begin(async (barrier) => {
      await barrier`LOCK TABLE documents.previews IN ACCESS EXCLUSIVE MODE`;
      instance = start();
      await until(async () => {
        const [job] =
          await db`SELECT state FROM infra.preview_jobs WHERE document_id=${document.id}`;
        return job?.state === "running";
      });
      instance.kill("SIGKILL");
      await instance.exited;
    });
    await db`UPDATE infra.preview_jobs SET lease_until=clock_timestamp()-interval '1 second' WHERE document_id=${document.id}`;
    instance = start();
    const page = document.pages[0];
    if (!page) {
      throw new Error("Missing page.");
    }
    await until(
      async () =>
        (await docs.pagePreview(owner, document.id, 1, page.id)).status === "ready",
    );
    expect(await docs.push(owner, operation)).toEqual({
      outcome: "committed",
      revision: 1,
    });
    expect((await docs.history(owner, document.id)).revisions).toHaveLength(1);
    const [job] =
      await db`SELECT attempts,state FROM infra.preview_jobs WHERE document_id=${document.id}`;
    expect(job?.attempts).toBe(2);
    expect(job?.state).toBe("done");
  } finally {
    if (instance) {
      instance.kill();
      await instance.exited;
    }
    await docs.close();
  }
}

test("a process killed during preview publication resumes the committed revision after lease expiry", async () => {
  const original = new URL("/notebook_test", migrationUrl());
  requireLocalFixtureDatabase(original.href, true);
  const admin = new SQL(original.href);
  const name = `notebook_crash_${crypto.randomUUID().replaceAll("-", "")}`;
  const path = await mkdtemp(join(tmpdir(), "notebook-crash-"));

  try {
    await admin`CREATE DATABASE ${admin(name)}`.simple();
    const url = new URL(`/${name}`, original);
    const db = new SQL(url.href, { max: 4 });

    try {
      await migrate(db);
      const keys = join(path, "keys.json");
      await initializeLocalKeyring(db, keys);
      url.username = "notebook_app";
      url.password = appRolePassword(Bun.env);
      await restartDuringRender(db, url.href, keys);
    } finally {
      await db.close();
    }
  } finally {
    await admin`DROP DATABASE IF EXISTS ${admin(name)}`.simple();
    await admin.close();
    await rm(path, { recursive: true, force: true });
  }
}, 45000);
