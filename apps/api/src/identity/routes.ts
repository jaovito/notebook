import { type ServerKeyring, sameSecret } from "@caderno/backend/identity";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { deleteCookie, setCookie } from "hono/cookie";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { clientAddress } from "./config";
import { digest, opaqueToken } from "./factors";
import type { IdentityService } from "./service";

const sessionCookie = "__Host-session";
const preauthCookie = "__Host-preauth";
const cookieOptions = {
  path: "/",
  httpOnly: true,
  secure: true,
  sameSite: "Strict",
} as const;

const login = z.strictObject({
  login: z.string().min(1).max(254),
  password: z.string().min(1).max(512),
});

const verify = z.strictObject({
  challenge: z.string().length(43),
  code: z.string().regex(/^\d{6}$/),
});

const recover = z.strictObject({
  login: z.string().min(1).max(254),
  code: z.string().min(1).max(100),
});

const reset = z.strictObject({
  resetGrant: z.string().length(43),
  password: z.string().min(1).max(512),
});

function cookie(request: Request, name: string): string | undefined {
  const found = (request.headers.get("Cookie") ?? "")
    .split(";")
    .map((part) => part.trim())
    .filter((part) => part.startsWith(`${name}=`));
  return found.length === 1 ? found[0]?.slice(name.length + 1) : undefined;
}

function allowedOrigin(request: Request, origin: string) {
  const site = request.headers.get("Sec-Fetch-Site");
  return (
    request.headers.get("Origin") === origin &&
    (!site || site === "same-origin" || site === "none")
  );
}

export function browserAuth(
  identity: IdentityService,
  keys: ServerKeyring,
  origin: string,
  trustedProxy?: string,
) {
  const app = new Hono<{ Bindings: { peerAddress?: string } }>();
  async function authorize(request: Request, write: boolean) {
    const token = cookie(request, sessionCookie);
    if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token)) {
      return null;
    }
    const actor = await identity.session(token);
    if (!actor) {
      return null;
    }
    if (
      write &&
      (!allowedOrigin(request, origin) ||
        (request.method === "POST" &&
          request.headers.get("Content-Type")?.split(";")[0] !== "application/json") ||
        !sameSecret(actor.csrfToken, request.headers.get("X-CSRF-Token") ?? ""))
    ) {
      throw new HTTPException(403, { message: "Invalid request context." });
    }
    return actor.ownerId;
  }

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

  function contextCookie(request: Request) {
    const context = cookie(request, preauthCookie);
    if (!context || !/^\d{13}\.[\w-]{43}$/.test(context)) {
      return undefined;
    }
    const age = Date.now() - Number(context.split(".")[0]);
    return age >= 0 && age <= 600_000 ? context : undefined;
  }
  app.get("/context", (c) => {
    const current = contextCookie(c.req.raw);
    if (current) {
      return c.json({
        csrfToken: keys.mac("csrf", ["preauth", current], keys.indexKeyId),
      });
    }
    const context = `${Date.now()}.${opaqueToken()}`;
    setCookie(c, preauthCookie, context, { ...cookieOptions, maxAge: 600 });
    return c.json({ csrfToken: keys.mac("csrf", ["preauth", context], keys.indexKeyId) });
  });

  function preauth(request: Request) {
    const context = contextCookie(request);
    return context &&
      sameSecret(
        keys.mac("csrf", ["preauth", context], keys.indexKeyId),
        request.headers.get("X-CSRF-Token") ?? "",
      )
      ? context
      : undefined;
  }

  app.get("/session", async (c) => {
    const token = cookie(c.req.raw, sessionCookie);
    const actor = token ? await identity.session(token) : undefined;
    return actor ? c.json(actor) : c.json({ error: "unauthorized" }, 401);
  });
  app.post("/logout", async (c) => {
    const token = cookie(c.req.raw, sessionCookie);
    if (!token || !(await authorize(c.req.raw, true))) {
      return c.json({ error: "unauthorized" }, 401);
    }
    await identity.logout(token);
    deleteCookie(c, sessionCookie, cookieOptions);
    return c.body(null, 204);
  });

  app.post("/reauth", async (c) => {
    const token = cookie(c.req.raw, sessionCookie);
    if (!token || !(await authorize(c.req.raw, true))) {
      return c.json({ error: "unauthorized" }, 401);
    }
    const input = z
      .strictObject({ password: login.shape.password, code: verify.shape.code })
      .safeParse(await c.req.json().catch(() => null));
    if (!input.success) {
      return c.json({ error: "invalid_request" }, 400);
    }
    const result = await identity.reauthenticate(
      token,
      input.data.password,
      input.data.code,
      clientAddress(c.env?.peerAddress, trustedProxy, c.req.raw),
    );
    if (!result) {
      return c.json({ error: "authentication_denied" }, 401);
    }
    setCookie(c, sessionCookie, result.sessionToken, {
      ...cookieOptions,
      maxAge: 7 * 86400,
    });
    return c.json({ ownerId: result.ownerId, csrfToken: result.csrfToken });
  });

  app.post("/login", async (c) => {
    const ctx = preauth(c.req.raw);
    if (!ctx) {
      return c.json({ error: "invalid_request_context" }, 403);
    }
    const input = login.safeParse(await c.req.json().catch(() => null));
    if (!input.success) {
      return c.json({ error: "invalid_request" }, 400);
    }
    const result = await identity.login(
      input.data.login,
      input.data.password,
      clientAddress(c.env?.peerAddress, trustedProxy, c.req.raw),
      ctx,
    );
    return result
      ? c.json({ challenge: result })
      : c.json({ error: "authentication_denied" }, 401);
  });

  app.post("/verify", async (c) => {
    const ctx = preauth(c.req.raw);
    if (!ctx) {
      return c.json({ error: "invalid_request_context" }, 403);
    }
    const input = verify.safeParse(await c.req.json().catch(() => null));
    if (!input.success) {
      return c.json({ error: "invalid_request" }, 400);
    }
    const result = await identity.verify(
      input.data.challenge,
      input.data.code,
      clientAddress(c.env?.peerAddress, trustedProxy, c.req.raw),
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
    return c.json({ ownerId: result.ownerId, csrfToken: result.csrfToken });
  });

  app.post("/recovery/verify", async (c) => {
    const ctx = preauth(c.req.raw);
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
      clientAddress(c.env?.peerAddress, trustedProxy, c.req.raw),
      ctx,
    );
    return result
      ? c.json({ resetGrant: result })
      : c.json({ error: "authentication_denied" }, 401);
  });

  app.post("/recovery/reset", async (c) => {
    const ctx = preauth(c.req.raw);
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
      clientAddress(c.env?.peerAddress, trustedProxy, c.req.raw),
      ctx,
    );
    return result ? c.json(result) : c.json({ error: "authentication_denied" }, 401);
  });

  async function management(request: Request, write: boolean) {
    const ownerId = await authorize(request, write);
    const token = cookie(request, sessionCookie);
    return ownerId && token ? { ownerId, sessionDigest: digest(token) } : null;
  }
  return { app, authorize, management };
}
