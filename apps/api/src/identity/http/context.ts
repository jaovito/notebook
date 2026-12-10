import type { ContextResponse } from "@caderno/api-contracts/identity";
import type { Context } from "hono";
import { setCookie } from "hono/cookie";
import { HTTPException } from "hono/http-exception";
import {
  digest,
  type IdentityService,
  opaqueToken,
  type ServerKeyring,
  sameSecret,
} from "../../modules/identity/public";
import { clientAddress } from "../config";
import {
  allowedOrigin,
  cookie,
  cookieOptions,
  preauthCookie,
  sessionCookie,
} from "./cookies";

export type BrowserEnvironment = { Bindings: { peerAddress?: string } };

export function browserContext(
  identity: IdentityService,
  keys: ServerKeyring,
  origin: string,
  trustedProxy?: string,
) {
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

  function contextCookie(request: Request) {
    const context = cookie(request, preauthCookie);
    if (!context || !/^\d{13}\.[\w-]{43}$/.test(context)) {
      return undefined;
    }
    const age = Date.now() - Number(context.split(".")[0]);
    return age >= 0 && age <= 600_000 ? context : undefined;
  }

  function open(c: Context<BrowserEnvironment>) {
    const current = contextCookie(c.req.raw);
    const context = current ?? `${Date.now()}.${opaqueToken()}`;
    if (!current) {
      setCookie(c, preauthCookie, context, { ...cookieOptions, maxAge: 600 });
    }
    return c.json({
      csrfToken: keys.mac("csrf", ["preauth", context], keys.indexKeyId),
    } satisfies ContextResponse);
  }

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

  async function management(request: Request, write: boolean) {
    const ownerId = await authorize(request, write);
    const token = cookie(request, sessionCookie);
    return ownerId && token ? { ownerId, sessionDigest: digest(token) } : null;
  }
  const address = (c: Context<BrowserEnvironment>) =>
    clientAddress(c.env?.peerAddress, trustedProxy, c.req.raw);
  return { authorize, preauth, management, address, open };
}
export type BrowserContext = ReturnType<typeof browserContext>;
