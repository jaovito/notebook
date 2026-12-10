import { Hono } from "hono";
import { type Documents, TimelineChanged } from "../modules/documents/public";
import { registerAssetRoutes } from "./asset-routes";
import { registerRevisionRoutes } from "./revision-routes";
import type { DocumentRouter } from "./router";
import { registerSyncRoutes } from "./sync-routes";

export function createDocumentRoutes(
  documents: Documents,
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
