import {
  type RecoveryResponse,
  type ResetResponse,
  recoveryRequest,
  resetRequest,
} from "@notebook/api-contracts/identity";
import type { Hono } from "hono";
import type { IdentityService } from "../../application/ports/identity.port";
import type { BrowserContext, BrowserEnvironment } from "./browser.context";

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
    const input = recoveryRequest.safeParse(await c.req.json().catch(() => null));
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
      ? c.json({ resetGrant: result } satisfies RecoveryResponse)
      : c.json({ error: "authentication_denied" }, 401);
  });

  app.post("/recovery/reset", async (c) => {
    const ctx = browser.preauth(c.req.raw);
    if (!ctx) {
      return c.json({ error: "invalid_request_context" }, 403);
    }
    const input = resetRequest.safeParse(await c.req.json().catch(() => null));
    if (!input.success) {
      return c.json({ error: "invalid_request" }, 400);
    }
    const result = await identity.reset(
      input.data.resetGrant,
      input.data.password,
      browser.address(c),
      ctx,
    );
    return result
      ? c.json(result satisfies ResetResponse)
      : c.json({ error: "authentication_denied" }, 401);
  });
}
