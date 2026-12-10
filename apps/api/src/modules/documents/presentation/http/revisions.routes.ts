import {
  type DocumentHistory,
  type DocumentRevision,
  documentIdentifier,
  type PreviewPending,
  type QueueStatus,
  revisionQuery,
} from "@notebook/api-contracts/documents";
import type { DocumentOperations } from "../../application/ports/documents.port";
import type { DocumentRouter } from "./document.context";

export function registerRevisionRoutes(
  app: DocumentRouter,
  documents: Pick<DocumentOperations, "read" | "history" | "pagePreview" | "status">,
) {
  app.get("/operations/status", async (c) =>
    c.json((await documents.status(c.get("owner"))) satisfies QueueStatus),
  );
  app.get("/documents/:id", async (c) => {
    const id = documentIdentifier.safeParse(c.req.param("id")).data;
    const raw = c.req.query("revision");
    const at = revisionQuery.safeParse(raw).data;
    if (!id || (raw !== undefined && !at)) {
      return c.json({ error: "invalid_request" }, 400);
    }
    const record = await documents.read(c.get("owner"), id, at);
    return record
      ? c.json(record satisfies DocumentRevision)
      : c.json({ error: "not_found" }, 404);
  });
  app.get("/documents/:id/revisions", async (c) => {
    const id = documentIdentifier.safeParse(c.req.param("id")).data;
    const raw = c.req.query("before");
    const before = revisionQuery.safeParse(raw).data;
    if (!id || (raw !== undefined && !before)) {
      return c.json({ error: "invalid_request" }, 400);
    }
    const { revisions, nextCursor } = await documents.history(c.get("owner"), id, before);
    return c.json({
      revisions: revisions.map((row) => ({
        ...row,
        createdAt: row.createdAt.toISOString(),
      })),
      nextCursor,
    } satisfies DocumentHistory);
  });
  app.get("/documents/:id/pages/:pageId/preview", async (c) => {
    const id = documentIdentifier.safeParse(c.req.param("id")).data;
    const at = revisionQuery.safeParse(c.req.query("revision")).data;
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
        return c.json({ status: "pending" } satisfies PreviewPending, 202, {
          "Retry-After": "5",
        });
      case "failed":
        return c.json({ error: "render_failed" }, 503);
      default:
        return c.json({ error: "not_found" }, 404);
    }
  });
}
