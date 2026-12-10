import {
  type BatchResponse,
  batchRequest,
  type ChangeFeed,
  type CommittedRevision,
  changeCursor,
  type DocumentRevision,
  documentIdentifier,
  type MutationConflict,
  revisionQuery,
  type SyncTimeline,
  syncOperation,
} from "@notebook/api-contracts/documents";
import { bodyLimit } from "hono/body-limit";
import type { DocumentOperations } from "../../application/ports/documents.port";
import type { DocumentRouter } from "./document.context";

export function registerSyncRoutes(
  app: DocumentRouter,
  documents: Pick<
    DocumentOperations,
    "timeline" | "syncBase" | "syncWrite" | "syncBatch" | "syncChanges"
  >,
) {
  app.get("/sync/timeline", async (c) =>
    c.json({
      ownerId: c.get("owner"),
      timeline: await documents.timeline(),
    } satisfies SyncTimeline),
  );
  app.use("/sync/*", async (c, next) => {
    const expected = documentIdentifier.safeParse(c.req.header("X-Sync-Timeline")).data;
    if (!expected) {
      return c.json({ error: "timeline_required" }, 428);
    }
    c.set("timeline", expected);
    await next();
  });
  app.get("/sync/bases/:id", async (c) => {
    const id = documentIdentifier.safeParse(c.req.param("id")).data;
    const at = revisionQuery.safeParse(c.req.query("revision")).data;
    if (!id || !at) {
      return c.json({ error: "invalid_request" }, 400);
    }
    const record = await documents.syncBase(c.get("owner"), id, at, c.get("timeline"));
    return record
      ? c.json(record satisfies DocumentRevision)
      : c.json({ error: "not_found" }, 404);
  });
  app.get("/sync/changes", async (c) => {
    const cursor = c.req.query("after") ?? "0";
    if (!changeCursor.safeParse(cursor).success) {
      return c.json({ error: "invalid_cursor" }, 400);
    }
    return c.json(
      (await documents.syncChanges(
        c.get("owner"),
        cursor,
        c.get("timeline"),
      )) satisfies ChangeFeed,
    );
  });
  app.post("/sync/operations", bodyLimit({ maxSize: 8 * 1024 * 1024 }), async (c) => {
    const parsed = syncOperation.safeParse(await c.req.json().catch(() => null));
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
        return c.json({ revision: result.revision } satisfies CommittedRevision);
      case "conflict":
        return c.json(
          (result.current ?? { document: null, revision: 0 }) satisfies MutationConflict,
          409,
        );
      case "invalid_asset":
        return c.json({ error: result.outcome }, 422);
      case "forbidden":
        return c.json({ error: result.outcome }, 403);
      default:
        return c.json({ error: result.outcome } satisfies MutationConflict, 409);
    }
  });
  app.post("/sync/batch", bodyLimit({ maxSize: 8 * 1024 * 1024 }), async (c) => {
    const parsed = batchRequest.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ error: "invalid_batch" }, 400);
    }
    const results = await documents.syncBatch(
      c.get("owner"),
      parsed.data.operations,
      c.get("timeline"),
    );
    return c.json({ results } satisfies BatchResponse);
  });
}
