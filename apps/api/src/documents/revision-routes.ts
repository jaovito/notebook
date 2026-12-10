import type { Documents } from "@caderno/backend/documents";
import type { DocumentRouter } from "./router";
import { identifier, revision } from "./schemas";

export function registerRevisionRoutes(
  app: DocumentRouter,
  documents: Pick<Documents, "read" | "history" | "pagePreview" | "status">,
) {
  app.get("/operations/status", async (c) =>
    c.json(await documents.status(c.get("owner"))),
  );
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
}
