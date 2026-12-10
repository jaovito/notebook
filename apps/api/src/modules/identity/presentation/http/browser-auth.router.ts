import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { IdentityService } from "../../application/ports/identity.port";
import {
  type BrowserEnvironment,
  type BrowserTokens,
  browserContext,
} from "./browser.context";
import { allowedOrigin } from "./browser.cookies";
import { registerRecovery } from "./recovery.routes";
import { registerSessions } from "./sessions.routes";
import { registerSignIn } from "./sign-in.routes";

export function createBrowserRoutes(
  identity: IdentityService,
  tokens: BrowserTokens,
  origin: string,
  trustedProxy?: string,
) {
  const app = new Hono<BrowserEnvironment>();
  const browser = browserContext(identity, tokens, origin, trustedProxy);

  app.use("*", async (c, next) => {
    c.header("Cache-Control", "no-store");
    c.header("X-Content-Type-Options", "nosniff");
    c.header("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'");
    await next();
  });

  app.use(
    "*",
    bodyLimit({
      maxSize: 4 * 1024,
      onError: (c) => c.json({ error: "request_too_large" }, 413),
    }),
  );
  app.use("*", async (c, next) => {
    if (
      c.req.method === "POST" &&
      (!allowedOrigin(c.req.raw, origin) ||
        c.req.header("Content-Type")?.split(";")[0] !== "application/json")
    ) {
      return c.json({ error: "invalid_request_context" }, 403);
    }
    await next();
  });

  app.get("/context", browser.open);
  registerSessions(app, identity, browser);
  registerSignIn(app, identity, browser);
  registerRecovery(app, identity, browser);

  return { app, authorize: browser.authorize, management: browser.management };
}
