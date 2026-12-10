import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { IdentityService, ServerKeyring } from "../modules/identity/public";
import { type BrowserEnvironment, browserContext } from "./http/context";
import { allowedOrigin } from "./http/cookies";
import { registerRecovery } from "./http/recovery";
import { registerSessions } from "./http/sessions";
import { registerSignIn } from "./http/sign-in";

export function browserAuth(
  identity: IdentityService,
  keys: ServerKeyring,
  origin: string,
  trustedProxy?: string,
) {
  const app = new Hono<BrowserEnvironment>();
  const browser = browserContext(identity, keys, origin, trustedProxy);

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
