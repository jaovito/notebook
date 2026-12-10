import {
  assetLimit,
  type Documents,
  documentSchema,
  InvalidPdf,
  TimelineChanged,
} from "@caderno/backend/documents";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";

const identifier = z.uuid();
const revisionNumber = z.number().int().min(1).max(2_147_483_647);
const operation = z.strictObject({
  operationId: identifier,
  expectedRevision: z.number().int().min(0).max(2_147_483_646),
  document: documentSchema,
});

function revision(raw: string | undefined) {
  if (!raw || !/^[1-9]\d{0,9}$/.test(raw)) {
    return undefined;
  }
  return revisionNumber.safeParse(Number(raw)).data;
}

export function createDocumentRoutes(
  documents: Documents,
  authorize: (request: Request, write: boolean) => Promise<string | null>,
) {
  const app = new Hono<{ Variables: { owner: string; timeline: string } }>();

  app.use("*", async (c, next) => {
    c.header("Cache-Control", "private, no-store");
    c.header("X-Content-Type-Options", "nosniff");
    const owner = await authorize(c.req.raw, !["GET", "HEAD"].includes(c.req.method));
    if (!owner) {
      return c.json({ error: "unauthorized" }, 401);
    }
    c.set("owner", owner);
    return next();
  });
  app.onError((error, c) => {
    if (error instanceof TimelineChanged) {
      return c.json({ error: "timeline_changed" }, 412);
    }
    throw error;
  });
  app.get("/sync/timeline", async (c) =>
    c.json({ ownerId: c.get("owner"), timeline: await documents.timeline() }),
  );
  app.use("/sync/*", async (c, next) => {
    const expected = identifier.safeParse(c.req.header("X-Sync-Timeline")).data;
    if (!expected) {
      return c.json({ error: "timeline_required" }, 428);
    }
    c.set("timeline", expected);
    await next();
  });
  app.get("/sync/bases/:id", async (c) => {
    const id = identifier.safeParse(c.req.param("id")).data;
    const at = revision(c.req.query("revision"));
    if (!id || !at) {
      return c.json({ error: "invalid_request" }, 400);
    }
    const record = await documents.guardedRead(c.get("timeline"), (records) =>
      records.read(c.get("owner"), id, at),
    );
    return record ? c.json(record) : c.json({ error: "not_found" }, 404);
  });
  app.get("/operations/status", async (c) =>
    c.json(await documents.status(c.get("owner"))),
  );
  app.get("/sync/changes", async (c) => {
    const cursor = c.req.query("after") ?? "0";
    if (!/^(?:0|[1-9]\d{0,18})$/.test(cursor) || BigInt(cursor) > 9223372036854775807n) {
      return c.json({ error: "invalid_cursor" }, 400);
    }
    return c.json(
      await documents.guardedRead(c.get("timeline"), (records) =>
        records.changes(c.get("owner"), cursor),
      ),
    );
  });
  app.post("/sync/operations", bodyLimit({ maxSize: 8 * 1024 * 1024 }), async (c) => {
    const parsed = operation.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ error: "invalid_operation" }, 400);
    }
    const result = await documents.syncWrite(
      c.get("owner"),
      parsed.data,
      c.get("timeline"),
    );
    switch (result.outcome) {
      case "committed":
        return c.json({ revision: result.revision });
      case "conflict":
        return c.json(result.current ?? { document: null, revision: 0 }, 409);
      case "invalid_asset":
        return c.json({ error: result.outcome }, 422);
      case "forbidden":
        return c.json({ error: result.outcome }, 403);
      default:
        return c.json({ error: result.outcome }, 409);
    }
  });
  app.post("/sync/batch", bodyLimit({ maxSize: 8 * 1024 * 1024 }), async (c) => {
    const parsed = z
      .strictObject({ operations: z.array(operation).min(1).max(16) })
      .safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ error: "invalid_batch" }, 400);
    }
    const results = [];
    for (const op of parsed.data.operations) {
      results.push({
        operationId: op.operationId,
        ...(await documents.syncWrite(c.get("owner"), op, c.get("timeline"))),
      });
    }
    return c.json({ results });
  });
  app.get("/documents/:id", async (c) => {
    const id = identifier.safeParse(c.req.param("id")).data;
    const raw = c.req.query("revision");
    const at = revision(raw);
    if (!id || (raw !== undefined && !at)) {
      return c.json({ error: "invalid_request" }, 400);
    }
    const record = await documents.read(c.get("owner"), id, at);
    return record ? c.json(record) : c.json({ error: "not_found" }, 404);
  });
  app.get("/documents/:id/revisions", async (c) => {
    const id = identifier.safeParse(c.req.param("id")).data;
    const raw = c.req.query("before");
    const before = revision(raw);
    if (!id || (raw !== undefined && !before)) {
      return c.json({ error: "invalid_request" }, 400);
    }
    return c.json(await documents.history(c.get("owner"), id, before));
  });
  app.get("/documents/:id/pages/:pageId/preview", async (c) => {
    const id = identifier.safeParse(c.req.param("id")).data;
    const at = revision(c.req.query("revision"));
    const pageId = c.req.param("pageId");
    if (!id || !at || !pageId || pageId.length > 128) {
      return c.json({ error: "invalid_request" }, 400);
    }
    const preview = await documents.pagePreview(c.get("owner"), id, at, pageId);
    switch (preview.status) {
      case "ready":
        return c.body(Uint8Array.from(preview.bytes), 200, {
          "Content-Type": "image/png",
        });
      case "pending":
        return c.json({ status: "pending" }, 202, { "Retry-After": "5" });
      case "failed":
        return c.json({ error: "render_failed" }, 503);
      default:
        return c.json({ error: "not_found" }, 404);
    }
  });
  app.post("/assets/:id/intent", bodyLimit({ maxSize: 1024 }), async (c) => {
    const id = identifier.safeParse(c.req.param("id")).data;
    const body = z
      .strictObject({
        sha256: z.string().regex(/^[0-9a-f]{64}$/),
        byteLength: z.number().int().min(1).max(assetLimit),
      })
      .safeParse(await c.req.json().catch(() => null));
    if (!id || !body.success) {
      return c.json({ error: "invalid_intent" }, 400);
    }
    const status = await documents.assets.begin(
      c.get("owner"),
      id,
      body.data.sha256,
      body.data.byteLength,
      c.req.header("X-Sync-Timeline"),
    );
    return c.json({ status }, status === "conflict" ? 409 : 200);
  });
  app.put("/assets/:id/content", bodyLimit({ maxSize: assetLimit }), async (c) => {
    const id = identifier.safeParse(c.req.param("id")).data;
    if (!id) {
      return c.json({ error: "invalid_asset_id" }, 400);
    }
    if (
      c.req.header("Content-Type")?.split(";")[0]?.trim().toLowerCase() !==
      "application/pdf"
    ) {
      return c.json({ error: "expected_pdf" }, 415);
    }
    try {
      const status = await documents.assets.upload(
        c.get("owner"),
        id,
        new Uint8Array(await c.req.arrayBuffer()),
        c.req.header("X-Sync-Timeline"),
      );
      if (status === "missing") {
        return c.json({ error: "missing_intent" }, 404);
      }
      return c.json({ status }, status === "conflict" ? 409 : 200);
    } catch (error) {
      if (error instanceof InvalidPdf) {
        return c.json({ error: "invalid_pdf" }, 422);
      }
      throw error;
    }
  });
  app.post("/assets/:id/finalize", async (c) => {
    const id = identifier.safeParse(c.req.param("id")).data;
    if (!id) {
      return c.json({ error: "invalid_asset_id" }, 400);
    }
    const status = await documents.assets.finalize(
      c.get("owner"),
      id,
      c.req.header("X-Sync-Timeline"),
    );
    if (status === "missing") {
      return c.json({ error: "missing_intent" }, 404);
    }
    if (status === "incomplete") {
      return c.json({ error: "incomplete_upload" }, 409);
    }
    return c.json({ id }, status === "stored" ? 201 : 200);
  });
  app.put("/assets/:id", bodyLimit({ maxSize: assetLimit }), async (c) => {
    const id = identifier.safeParse(c.req.param("id")).data;
    if (!id) {
      return c.json({ error: "invalid_asset_id" }, 400);
    }
    if (
      c.req.header("Content-Type")?.split(";")[0]?.trim().toLowerCase() !==
      "application/pdf"
    ) {
      return c.json({ error: "expected_pdf" }, 415);
    }
    try {
      const result = await documents.assets.put(
        c.get("owner"),
        id,
        new Uint8Array(await c.req.arrayBuffer()),
        c.req.header("X-Sync-Timeline"),
      );
      return result === "conflict"
        ? c.json({ error: "asset_id_in_use" }, 409)
        : c.json({ id }, result === "stored" ? 201 : 200);
    } catch (error) {
      if (error instanceof InvalidPdf) {
        return c.json({ error: "invalid_pdf" }, 422);
      }
      throw error;
    }
  });
  app.get("/assets/:id", async (c) => {
    const id = identifier.safeParse(c.req.param("id")).data;
    if (!id) {
      return c.json({ error: "invalid_asset_id" }, 400);
    }
    const timeline = c.req.header("X-Sync-Timeline");
    const asset = timeline
      ? await documents.guardedRead(timeline, (_, assets) =>
          assets.get(c.get("owner"), id),
        )
      : await documents.assets.get(c.get("owner"), id);
    return asset
      ? c.body(asset, 200, {
          "Content-Type": "application/pdf",
          "Content-Disposition": "attachment",
          "Content-Security-Policy": "sandbox",
        })
      : c.json({ error: "not_found" }, 404);
  });
  return app;
}
