import { expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { SQL } from "bun";
import { migrationUrl, requireLocalFixtureDatabase } from "../../apps/api/db/connection";
import { migrate } from "../../apps/api/db/migrate";
import { appRolePassword } from "../../apps/api/src/config/environment";
import { createDocumentRoutes } from "../../apps/api/src/documents/routes";
import { createPreviewWorker } from "../../apps/api/src/modules/documents/composition";
import { PostgresPdfAssetRepository } from "../../apps/api/src/modules/documents/infrastructure/repositories/postgres/pdf-asset.repository";
import { PostgresPreviewJobRepository } from "../../apps/api/src/modules/documents/infrastructure/repositories/postgres/preview-job.repository";
import { PostgresRevisionRepository } from "../../apps/api/src/modules/documents/infrastructure/repositories/postgres/revision.repository";
import {
  createDocuments,
  type Documents,
} from "../../apps/api/src/modules/documents/public";
import { ServerKeyring } from "../../apps/api/src/modules/identity/public";
import {
  batchResponse,
  changeFeed,
  committedRevision,
  documentHistory,
  mutationConflict,
  queueStatus,
  syncTimeline,
} from "../../packages/api-contracts/src/documents";
import { createDocument } from "../../packages/document-model/src/index";
import { samplePdf } from "./document-fixture";

async function checkRevisions(docs: Documents, owner: string, other: string) {
  const original = createDocument("Confidential title", "First notebook");
  original.notebookId = crypto.randomUUID();
  const op = {
    operationId: crypto.randomUUID(),
    expectedRevision: 0,
    document: original,
  };
  expect(await docs.push(owner, op)).toEqual({ outcome: "committed", revision: 1 });
  expect(await docs.push(owner, op)).toEqual({ outcome: "committed", revision: 1 });
  expect(
    await docs.push(owner, { ...op, document: { ...original, title: "Other" } }),
  ).toEqual({ outcome: "idempotency_reuse" });
  const writes = ["Alpha", "Beta"].map((title) => ({
    ...op,
    operationId: crypto.randomUUID(),
    expectedRevision: 1,
    document: { ...original, title },
  }));

  const results = await Promise.all(writes.map((write) => docs.push(owner, write)));
  expect(results.map((result) => result.outcome).sort()).toEqual([
    "committed",
    "conflict",
  ]);
  expect(await docs.read(other, original.id)).toBeNull();
  expect(await docs.read(owner, original.id, 1)).toEqual({
    document: original,
    revision: 1,
  });
  expect((await docs.list(owner, [original.notebookId])).documents).toHaveLength(1);
  expect((await docs.list(owner, [crypto.randomUUID()])).documents).toHaveLength(0);
  const restore = { ...op, operationId: crypto.randomUUID(), expectedRevision: 2 };
  expect(await docs.push(owner, restore, "mcp", async () => false)).toEqual({
    outcome: "forbidden",
  });
  expect(
    await docs.push(
      owner,
      {
        ...restore,
        document: { ...original, notebookId: crypto.randomUUID() },
      },
      "mcp",
      async () => true,
    ),
  ).toEqual({ outcome: "immutable_notebook" });
  expect(
    await docs.push(
      owner,
      restore,
      "mcp",
      async (_tx, previous, proposed) => previous?.id === proposed.id,
    ),
  ).toEqual({ outcome: "committed", revision: 3 });
  expect(await docs.push(owner, restore, "mcp", async () => false)).toEqual({
    outcome: "forbidden",
  });
  const feed = await docs.changes(owner, "0");
  expect(feed.changes.map((item) => item.revision)).toEqual([1, 2, 3]);
  expect((await docs.changes(owner, feed.cursor)).changes).toHaveLength(0);
  expect(
    (await docs.history(owner, original.id)).revisions.map((item) => item.source),
  ).toEqual(["mcp", "owner", "owner"]);
  const moved = { ...original, notebookId: crypto.randomUUID() };
  expect(
    await docs.push(owner, {
      document: moved,
      expectedRevision: 3,
      operationId: crypto.randomUUID(),
    }),
  ).toEqual({ outcome: "committed", revision: 4 });
  expect((await docs.list(owner, [original.notebookId])).documents).toHaveLength(0);
  expect(await docs.readScoped(owner, original.id, [original.notebookId], 1)).toBeNull();
  expect(await docs.readScoped(owner, original.id, [moved.notebookId], 1)).toBeNull();
  expect((await docs.readScoped(owner, original.id, [moved.notebookId]))?.revision).toBe(
    4,
  );
  expect(
    (
      await docs.pagePreviewScoped(
        owner,
        original.id,
        [original.notebookId],
        1,
        original.pages[0]?.id ?? "",
      )
    ).status,
  ).toBe("missing");
  return original;
}

async function checkAssets(
  docs: Documents,
  owner: string,
  other: string,
  jobs: ReturnType<typeof createPreviewWorker>,
) {
  const router = createDocumentRoutes(docs, async (req) => req.headers.get("X-Owner"));
  const assetId = crypto.randomUUID();
  const pdf = samplePdf();
  const headers = { "X-Owner": owner, "Content-Type": "application/pdf" };
  const put = (body: Uint8Array<ArrayBuffer>) =>
    router.request(`/assets/${assetId}`, { method: "PUT", headers, body });
  expect((await put(pdf)).status).toBe(201);
  expect((await put(pdf)).status).toBe(200);
  expect((await put(new Uint8Array([...pdf, 32]))).status).toBe(409);
  expect(
    (await router.request(`/assets/${assetId}`, { headers: { "X-Owner": other } }))
      .status,
  ).toBe(404);
  expect(
    new Uint8Array(
      await (await router.request(`/assets/${assetId}`, { headers })).arrayBuffer(),
    ),
  ).toEqual(pdf);
  const doc = createDocument("Annotated PDF", "Binder");
  const first = doc.pages[0];
  if (!first) {
    throw new Error("Missing document page.");
  }
  doc.pdfAssetId = assetId;
  first.pdfPageIndex = 1;
  const operation = {
    expectedRevision: 0,
    operationId: crypto.randomUUID(),
    document: doc,
  };
  expect(await docs.push(owner, operation)).toEqual({ outcome: "invalid_asset" });
  first.pdfPageIndex = 0;
  first.texts.push({ id: "note", x: 32, y: 48, text: "Private annotation" });
  const timeline = await docs.timeline();
  const post = () =>
    router.request("/sync/operations", {
      method: "POST",
      headers: {
        "X-Owner": owner,
        "Content-Type": "application/json",
        "X-Sync-Timeline": timeline,
      },
      body: JSON.stringify(operation),
    });

  const committed = await post();
  expect(committed.status).toBe(200);
  expect(committedRevision.parse(await committed.json()).revision).toBe(1);
  const competing = await router.request("/sync/operations", {
    method: "POST",
    headers: {
      ...headers,
      "Content-Type": "application/json",
      "X-Sync-Timeline": timeline,
    },
    body: JSON.stringify({ ...operation, operationId: crypto.randomUUID() }),
  });
  expect(competing.status).toBe(409);
  expect(mutationConflict.parse(await competing.json())).toEqual({
    revision: 1,
    document: doc,
  });

  const route = `/documents/${doc.id}/pages/${first.id}/preview?revision=1`;
  expect((await router.request(route, { headers })).status).toBe(202);
  await jobs.dispatch();
  while (await jobs.processOne()) {
    /* Drain the private integration database. */
  }
  const preview = await router.request(route, { headers });
  expect(preview.status).toBe(200);
  const image = new DataView(await preview.arrayBuffer());
  expect(image.getUint32(0)).toBe(0x89504e47);
  expect(image.getUint32(16)).toBe(1536);
  expect(image.getUint32(20)).toBe(1152);
  expect((await router.request(route, { headers: { "X-Owner": other } })).status).toBe(
    404,
  );
  expect((await router.request(route)).status).toBe(401);
  expect(
    (await router.request(route.replace("revision=1", "revision=2"), { headers })).status,
  ).toBe(404);
}

async function checkStaging(db: SQL, docs: Documents, owner: string) {
  const pdf = samplePdf();
  const id = crypto.randomUUID();
  const digest = new Bun.CryptoHasher("sha256").update(pdf).digest("hex");
  expect(await docs.assets.begin(owner, id, digest, pdf.byteLength)).toBe("pending");
  expect(await docs.assets.finalize(owner, id)).toBe("incomplete");
  expect(await docs.assets.upload(owner, id, new Uint8Array([...pdf, 32]))).toBe(
    "conflict",
  );
  expect(await docs.assets.upload(owner, id, pdf)).toBe("uploaded");
  expect(await docs.assets.get(owner, id)).toBeNull();
  expect(await docs.assets.finalize(owner, id)).toBe("stored");
  expect(await docs.assets.finalize(owner, id)).toBe("duplicate");
  const pending = crypto.randomUUID();
  await docs.assets.begin(owner, pending, digest, pdf.byteLength);
  await db`UPDATE assets.uploads SET expires_at=now()-interval '1 hour' WHERE owner_id=${owner}`;
  await db`UPDATE assets.pdfs SET created_at=now()-interval '8 days' WHERE owner_id=${owner}`;
  await docs.assets.collectExpired();
  expect(await docs.assets.get(owner, id)).toBeNull();
  expect(await docs.assets.finalize(owner, pending)).toBe("missing");
  const [pdfs] =
    await db`SELECT count(*)::int AS count FROM assets.pdfs WHERE owner_id=${owner}`;
  expect(pdfs?.count).toBe(1);
}

async function checkBatch(db: SQL, docs: Documents, owner: string) {
  const initial = await docs.changes(owner, "0");
  const app = createDocumentRoutes(docs, async () => owner);
  const operations = Array.from({ length: 16 }, (_, index) => ({
    operationId: crypto.randomUUID(),
    expectedRevision: 0,
    document: createDocument(`Offline page ${index + 1}`, "Batch"),
  }));

  const timeline = await docs.timeline();
  const push = () =>
    app.request("/sync/batch", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Sync-Timeline": timeline },
      body: JSON.stringify({ operations }),
    });

  const result = await push();
  expect(result.status).toBe(200);
  const accepted = batchResponse.parse(await result.json());
  expect(accepted.results.length).toBe(operations.length);
  expect(await (await push()).json()).toEqual(accepted);

  const info = await app.request("/sync/timeline");
  expect(syncTimeline.parse(await info.json())).toEqual({ ownerId: owner, timeline });

  const feed = await app.request("/sync/changes", {
    headers: { "X-Sync-Timeline": timeline },
  });
  expect(changeFeed.parse(await feed.json()).changes.length).toBeGreaterThan(0);

  const history = await app.request(`/documents/${operations[0]?.document.id}/revisions`);
  const { revisions } = documentHistory.parse(await history.json());
  expect(revisions[0]?.source).toBe("owner");

  const status = await app.request("/operations/status");
  expect(queueStatus.parse(await status.json()).lastSuccessfulRenderAt).not.toBeNull();
  const page = await docs.changes(owner, initial.cursor);
  expect(page.changes).toHaveLength(16);
  await db`UPDATE documents.revisions SET created_at=now()-interval '120 days' WHERE owner_id=${owner}`;
  expect((await docs.changes(owner, "0")).hasMore).toBe(true);
}

async function checkLeases(
  db: SQL,
  docs: Documents,
  owner: string,
  jobs: PostgresPreviewJobRepository,
) {
  const doc = createDocument("Lease test", "Notebook");
  await docs.push(owner, {
    expectedRevision: 0,
    operationId: crypto.randomUUID(),
    document: doc,
  });
  await jobs.dispatch();
  const first = await jobs.claim();
  if (!first) {
    throw new Error("Missing job.");
  }
  await db`UPDATE infra.preview_jobs SET lease_until=clock_timestamp()-interval '1 second' WHERE job_id=${first.jobId}`;
  const second = await jobs.claim();
  if (!second) {
    throw new Error("Missing reclaimed job.");
  }
  expect(second.jobId).toBe(first.jobId);
  expect(second.leaseToken).not.toBe(first.leaseToken);
  expect(await jobs.finish(first, new Uint8Array([1]))).toBe(false);
  await db`UPDATE infra.preview_jobs SET attempts=8,lease_until=clock_timestamp()-interval '1 second' WHERE job_id=${second.jobId}`;
  expect(await jobs.claim()).toBeNull();
  const page = doc.pages[0];
  if (!page) {
    throw new Error("Missing page.");
  }
  expect((await docs.pagePreview(owner, doc.id, 1, page.id)).status).toBe("failed");
}

test("encrypted revisions, scoped sync, PDF previews and fenced durable jobs", async () => {
  const base = new URL(
    Bun.env.TEST_DATABASE_URL ?? new URL("/notebook_test", migrationUrl()).href,
  );
  requireLocalFixtureDatabase(base.href, true);
  const admin = new SQL(base.href, { max: 1 });
  const name = `document_test_${crypto.randomUUID().replaceAll("-", "")}`;
  await admin`CREATE DATABASE ${admin(name)}`.simple();
  base.pathname = `/${name}`;

  const db = new SQL(base.href, { max: 2 });
  const runtime = new URL(base);
  runtime.username = "notebook_app";
  runtime.password = appRolePassword(Bun.env);

  const client = new SQL(runtime.href, { max: 6 });

  try {
    await migrate(db);
    const owner = crypto.randomUUID();
    const other = crypto.randomUUID();
    await db`INSERT INTO identity.accounts(id,login_key) VALUES (${owner},'first@example.test'), (${other},'second@example.test')`;
    const keys = new ServerKeyring({
      activeKeyId: "v1",
      keys: { v1: randomBytes(32).toString("base64") },
    });

    const docs = createDocuments(client, keys);
    const jobs = new PostgresPreviewJobRepository(client, keys);
    const worker = createPreviewWorker(
      jobs,
      new PostgresRevisionRepository(client, keys),
      new PostgresPdfAssetRepository(client, keys),
    );

    const document = await checkRevisions(docs, owner, other);
    const [row] =
      await db`SELECT envelope::text AS encrypted FROM documents.revisions WHERE owner_id=${owner} LIMIT 1`;
    expect(row?.encrypted).not.toContain(document.title);
    expect((await docs.status(owner)).pending).toBe(4);
    expect((await docs.status(other)).pending).toBe(0);
    await checkAssets(docs, owner, other, worker);
    await checkStaging(db, docs, owner);
    await checkLeases(db, docs, owner, jobs);
    expect((await docs.status(owner)).dead).toBe(1);
    expect((await docs.status(owner)).lastSuccessfulRenderAt).not.toBeNull();
    await checkBatch(db, docs, owner);
    await docs.close();
  } finally {
    await client.close();
    await db.close();
    await admin`DROP DATABASE ${admin(name)}`.simple();
    await admin.close();
  }
}, 30000);
