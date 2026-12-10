import { type AccountSession, reauthRequest } from "@notebook/api-contracts/identity";
import type { Hono } from "hono";
import { deleteCookie, setCookie } from "hono/cookie";
import type { IdentityService } from "../../application/ports/identity.port";
import type { BrowserContext, BrowserEnvironment } from "./browser.context";
import { cookie, cookieOptions, sessionCookie } from "./browser.cookies";

export function registerSessions(
  app: Hono<BrowserEnvironment>,
  identity: IdentityService,
  browser: BrowserContext,
) {
  app.get("/session", async (c) => {
    const token = cookie(c.req.raw, sessionCookie);
    const actor = token ? await identity.session(token) : undefined;
    return actor
      ? c.json(actor satisfies AccountSession)
      : c.json({ error: "unauthorized" }, 401);
  });

  app.post("/logout", async (c) => {
    const token = cookie(c.req.raw, sessionCookie);
    if (!token || !(await browser.authorize(c.req.raw, true))) {
      return c.json({ error: "unauthorized" }, 401);
    }
    await identity.logout(token);
    deleteCookie(c, sessionCookie, cookieOptions);
    return c.body(null, 204);
  });

  app.post("/reauth", async (c) => {
    const token = cookie(c.req.raw, sessionCookie);
    if (!token || !(await browser.authorize(c.req.raw, true))) {
      return c.json({ error: "unauthorized" }, 401);
    }
    const input = reauthRequest.safeParse(await c.req.json().catch(() => null));
    if (!input.success) {
      return c.json({ error: "invalid_request" }, 400);
    }
    const result = await identity.reauthenticate(
      token,
      input.data.password,
      input.data.code,
      browser.address(c),
    );
    if (!result) {
      return c.json({ error: "authentication_denied" }, 401);
    }
    setCookie(c, sessionCookie, result.sessionToken, {
      ...cookieOptions,
      maxAge: 7 * 86400,
    });

    return c.json({
      ownerId: result.ownerId,
      csrfToken: result.csrfToken,
    } satisfies AccountSession);
  });
}
