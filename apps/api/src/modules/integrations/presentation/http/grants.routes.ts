import {
  type GrantCreated,
  type GrantOverview,
  grantId,
  grantRequest,
  grantScopes,
} from "@notebook/api-contracts/grants";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { ManagementActor } from "../../application/dtos/grant-management.dto";
import type { createGrant } from "../../application/use-cases/create-grant.use-case";
import type { listGrants } from "../../application/use-cases/list-grants.use-case";
import type { revokeGrant } from "../../application/use-cases/revoke-grant.use-case";

interface GrantManagement {
  create: ReturnType<typeof createGrant>;
  list: ReturnType<typeof listGrants>;
  revoke: ReturnType<typeof revokeGrant>;
}

export function createGrantRoutes(
  management: GrantManagement,
  authorize: (request: Request, write: boolean) => Promise<ManagementActor | null>,
  provider?: { issuer: string; clientId: string; useOwnerSubject?: boolean },
) {
  const app = new Hono<{ Variables: { actor: ManagementActor } }>();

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
    const { grants, notebooks } = await management.list(ownerId);
    return c.json({
      available: Boolean(provider),
      issuer: provider?.issuer ?? null,
      clientId: provider?.clientId ?? null,
      subject: provider?.useOwnerSubject ? ownerId : null,
      scopes: [...grantScopes],
      notebooks,
      grants: grants.map((grant) => ({
        ...grant,
        createdAt: grant.createdAt.toISOString(),
        revokedAt: grant.revokedAt?.toISOString() ?? null,
      })),
    } satisfies GrantOverview);
  });
  app.post("/", async (c) => {
    if (!provider) {
      return c.json({ error: "provider_unavailable" }, 503);
    }
    const parsed = grantRequest.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ error: "invalid_request" }, 400);
    }
    const result = await management.create(c.get("actor"), {
      ...parsed.data,
      issuer: provider.issuer,
      clientId: provider.clientId,
      subject: provider.useOwnerSubject ? c.get("actor").ownerId : parsed.data.subject,
    });
    if ("error" in result) {
      return c.json(result, result.error === "reauth_required" ? 403 : 409);
    }
    return c.json(result satisfies GrantCreated, 201);
  });
  app.post("/:id/revoke", async (c) => {
    const id = grantId.safeParse(c.req.param("id")).data;
    if (!id) {
      return c.json({ error: "unknown_grant" }, 404);
    }
    const status = await management.revoke(c.get("actor"), id);
    if (status === "revoked") {
      return c.body(null, 204);
    }
    return c.json({ error: status }, status === "reauth_required" ? 403 : 404);
  });
  return app;
}
