import type { IdentityService } from "@caderno/backend/identity";
import type { Hono } from "hono";
import type { BrowserContext, BrowserEnvironment } from "./context";
import { recover, reset } from "./schemas";

export function registerRecovery(
  app: Hono<BrowserEnvironment>,
  identity: IdentityService,
  browser: BrowserContext,
) {
  app.post("/recovery/verify", async (c) => {
    const ctx = browser.preauth(c.req.raw);
    if (!ctx) {
      return c.json({ error: "invalid_request_context" }, 403);
    }
    const input = recover.safeParse(await c.req.json().catch(() => null));
    if (!input.success) {
      return c.json({ error: "invalid_request" }, 400);
    }
    const result = await identity.recover(
      input.data.login,
      input.data.code,
      browser.address(c),
      ctx,
    );
    return result
      ? c.json({ resetGrant: result })
      : c.json({ error: "authentication_denied" }, 401);
  });

  app.post("/recovery/reset", async (c) => {
    const ctx = browser.preauth(c.req.raw);
    if (!ctx) {
      return c.json({ error: "invalid_request_context" }, 403);
    }
    const input = reset.safeParse(await c.req.json().catch(() => null));
    if (!input.success) {
      return c.json({ error: "invalid_request" }, 400);
    }
    const result = await identity.reset(
      input.data.resetGrant,
      input.data.password,
      browser.address(c),
      ctx,
    );
    return result ? c.json(result) : c.json({ error: "authentication_denied" }, 401);
  });
}
