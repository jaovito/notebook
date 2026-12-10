import type { Documents } from "@caderno/backend/documents";
import {
  grantScopes,
  grantStore,
  type ManagementActor,
  notebookSamples,
} from "@caderno/backend/integrations";
import type { SQL } from "bun";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";

export function grantRoutes(
  db: SQL,
  docs: Documents,
  authorize: (request: Request, write: boolean) => Promise<ManagementActor | null>,
  provider?: { issuer: string; clientId: string },
) {
  const app = new Hono<{ Variables: { actor: ManagementActor } }>();
  const store = grantStore(db);

  app.use("*", bodyLimit({ maxSize: 16_384 }), async (c, next) => {
    c.header("Cache-Control", "no-store");
    const actor = await authorize(c.req.raw, c.req.method !== "GET");
    if (!actor) {
      return c.json({ error: "unauthorized" }, 401);
    }
    c.set("actor", actor);
    await next();
  });
  app.get("/", async (c) => {
    const ownerId = c.get("actor").ownerId;
    const samples = await notebookSamples(db, ownerId);
    const notebooks = [];
    for (const sample of samples) {
      const record = await docs.read(ownerId, sample.documentId);
      if (record) {
        notebooks.push({ id: sample.id, name: record.document.notebook });
      }
    }
    return c.json({
      available: Boolean(provider),
      issuer: provider?.issuer ?? null,
      clientId: provider?.clientId ?? null,
      scopes: grantScopes,
      notebooks,
      grants: await store.list(ownerId),
    });
  });
  app.post("/", async (c) => {
    if (!provider) {
      return c.json({ error: "provider_unavailable" }, 503);
    }
    const parsed = z
      .strictObject({
        subject: z.string().min(1).max(255),
        scopes: z.array(z.enum(grantScopes)).min(1).max(grantScopes.length),
        notebookIds: z.array(z.uuid()).min(1).max(100),
      })
      .safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ error: "invalid_request" }, 400);
    }
    const result = await store.create(c.get("actor"), { ...parsed.data, ...provider });
    if ("error" in result) {
      return c.json(result, result.error === "reauth_required" ? 403 : 409);
    }
    return c.json(result, 201);
  });
  app.post("/:id/revoke", async (c) => {
    const id = z.uuid().safeParse(c.req.param("id")).data;
    if (!id) {
      return c.json({ error: "unknown_grant" }, 404);
    }
    const status = await store.revoke(c.get("actor"), id);
    if (status === "revoked") {
      return c.body(null, 204);
    }
    return c.json({ error: status }, status === "reauth_required" ? 403 : 404);
  });
  return app;
}
