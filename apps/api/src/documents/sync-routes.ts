import type { Documents } from "@caderno/backend/documents";
import { bodyLimit } from "hono/body-limit";
import type { DocumentRouter } from "./router";
import { identifier, operation, operationBatch, revision, validCursor } from "./schemas";

export function registerSyncRoutes(
  app: DocumentRouter,
  documents: Pick<
    Documents,
    "timeline" | "syncBase" | "syncWrite" | "syncBatch" | "syncChanges"
  >,
) {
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
    const record = await documents.syncBase(c.get("owner"), id, at, c.get("timeline"));
    return record ? c.json(record) : c.json({ error: "not_found" }, 404);
  });
  app.get("/sync/changes", async (c) => {
    const cursor = c.req.query("after") ?? "0";
    if (!validCursor(cursor)) {
      return c.json({ error: "invalid_cursor" }, 400);
    }
    return c.json(await documents.syncChanges(c.get("owner"), cursor, c.get("timeline")));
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
    const parsed = operationBatch.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ error: "invalid_batch" }, 400);
    }
    const results = await documents.syncBatch(
      c.get("owner"),
      parsed.data.operations,
      c.get("timeline"),
    );
    return c.json({ results });
  });
}
