import { randomBytes } from "node:crypto";
import type { SQL } from "bun";
import { provisionOwner } from "../../apps/api/db/provision-owner";
import { createDocumentRoutes } from "../../apps/api/src/documents/routes";
import { createHealthApp } from "../../apps/api/src/health";
import { browserAuth } from "../../apps/api/src/identity/routes";
import { createIdentity } from "../../apps/api/src/identity/service";
import { csrfBody } from "../../apps/api/tests/identity-responses";
import { temporaryDatabase } from "../../apps/api/tests/temporary-database";
import {
  createDocuments,
  type Documents,
} from "../../packages/backend/src/modules/documents/public";
import { ServerKeyring } from "../../packages/backend/src/modules/identity/public";

interface Actor {
  cookie: string;
  csrf: string;
}
interface BrowserApi {
  admin: SQL;
  documents: Documents;
  owner: { login: string; password: string; uri: string };
  preauth: Actor;
  get: (path: string, actor?: Actor) => Promise<Response>;
  post: (
    path: string,
    body: object,
    actor: Actor,
    headers?: Record<string, string>,
  ) => Promise<Response>;
}

export function cookiePair(response: Response, name: string) {
  const entry = response.headers
    .getSetCookie()
    .find((cookie) => cookie.startsWith(`${name}=`));
  if (!entry) {
    throw new Error(`Missing fixture cookie ${name}.`);
  }
  return entry.split(";", 1)[0] ?? "";
}

export function withBrowserApi(run: (fixture: BrowserApi) => Promise<void>) {
  return temporaryDatabase(async (admin, db) => {
    const keys = new ServerKeyring({
      activeKeyId: "v1",
      keys: { v1: randomBytes(32).toString("base64") },
    });

    const owner = {
      login: "fixture-owner@example.test",
      password: randomBytes(32).toString("base64url"),
      uri: "",
    };

    await provisionOwner(admin, keys, ownerCredentials(owner), async ({ totpUri }) => {
      owner.uri = totpUri;
    });

    const identity = await createIdentity(db, keys);
    const documents = createDocuments(db, keys);

    const api = createHealthApp(async () => {
      await db`SELECT 1`;
    });

    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch(request, listener) {
        return api.fetch(request, { peerAddress: listener.requestIP(request)?.address });
      },
    });

    try {
      const origin = server.url.origin;
      const browser = browserAuth(identity, keys, origin);
      api.route("/v1/auth", browser.app);
      api.route("/v1", createDocumentRoutes(documents, browser.authorize));
      const endpoint = (path: string) => new URL(`/v1${path}`, origin);
      const context = await fetch(endpoint("/auth/context"));
      const preauth = {
        cookie: cookiePair(context, "__Host-preauth"),
        csrf: csrfBody.parse(await context.json()).csrfToken,
      };
      await run({
        admin,
        documents,
        owner,
        preauth,
        get: (path, actor) =>
          fetch(endpoint(path), { headers: actor ? { Cookie: actor.cookie } : {} }),
        post: (path, body, actor, headers) =>
          fetch(endpoint(path), {
            method: "POST",
            headers: {
              Origin: origin,
              "Content-Type": "application/json",
              Cookie: actor.cookie,
              "X-CSRF-Token": actor.csrf,
              ...headers,
            },
            body: JSON.stringify(body),
          }),
      });
    } finally {
      await server.stop(true);
      await documents.close();
    }
  });
}

export function ownerCredentials({
  login,
  password,
}: {
  login: string;
  password: string;
}) {
  return { login, password };
}
