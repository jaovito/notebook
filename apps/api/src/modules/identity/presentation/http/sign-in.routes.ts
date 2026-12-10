import {
  type AccountSession,
  type ChallengeResponse,
  loginRequest,
  verifyRequest,
} from "@notebook/api-contracts/identity";
import type { Hono } from "hono";
import { deleteCookie, setCookie } from "hono/cookie";
import type { IdentityService } from "../../application/ports/identity.port";
import type { BrowserContext, BrowserEnvironment } from "./browser.context";
import { cookie, cookieOptions, preauthCookie, sessionCookie } from "./browser.cookies";

export function registerSignIn(
  app: Hono<BrowserEnvironment>,
  identity: IdentityService,
  browser: BrowserContext,
) {
  app.post("/login", async (c) => {
    const ctx = browser.preauth(c.req.raw);
    if (!ctx) {
      return c.json({ error: "invalid_request_context" }, 403);
    }
    const input = loginRequest.safeParse(await c.req.json().catch(() => null));
    if (!input.success) {
      return c.json({ error: "invalid_request" }, 400);
    }
    const result = await identity.login(
      input.data.login,
      input.data.password,
      browser.address(c),
      ctx,
    );
    return result
      ? c.json({ challenge: result } satisfies ChallengeResponse)
      : c.json({ error: "authentication_denied" }, 401);
  });

  app.post("/verify", async (c) => {
    const ctx = browser.preauth(c.req.raw);
    if (!ctx) {
      return c.json({ error: "invalid_request_context" }, 403);
    }
    const input = verifyRequest.safeParse(await c.req.json().catch(() => null));
    if (!input.success) {
      return c.json({ error: "invalid_request" }, 400);
    }
    const result = await identity.verify(
      input.data.challenge,
      input.data.code,
      browser.address(c),
      ctx,
      cookie(c.req.raw, sessionCookie),
    );
    if (!result) {
      return c.json({ error: "authentication_denied" }, 401);
    }
    setCookie(c, sessionCookie, result.sessionToken, {
      ...cookieOptions,
      maxAge: 7 * 86400,
    });
    deleteCookie(c, preauthCookie, cookieOptions);

    return c.json({
      ownerId: result.ownerId,
      csrfToken: result.csrfToken,
    } satisfies AccountSession);
  });
}
