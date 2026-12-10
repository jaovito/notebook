import { Hono } from "hono";
import type { DocumentOperations } from "../../application/ports/documents.port";
import { TimelineChanged } from "../../domain/errors/timeline-changed.error";
import { registerAssetRoutes } from "./assets.routes";
import type { DocumentRouter } from "./document.context";
import { registerRevisionRoutes } from "./revisions.routes";
import { registerSyncRoutes } from "./sync.routes";

export function createDocumentRoutes(
  documents: DocumentOperations,
  authorize: (request: Request, write: boolean) => Promise<string | null>,
) {
  const app: DocumentRouter = new Hono();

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
  registerSyncRoutes(app, documents);
  registerRevisionRoutes(app, documents);
  registerAssetRoutes(app, documents);
  return app;
}
