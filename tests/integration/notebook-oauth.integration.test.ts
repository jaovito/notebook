import { expect, test } from "bun:test";
import { createHash, randomBytes } from "node:crypto";
import { provisionOwner } from "../../apps/api/db/provision-owner";
import { integratedNotebookProvider } from "../../apps/api/src/config/mcp";
import { createHealthApp } from "../../apps/api/src/health";
import { createDocuments } from "../../apps/api/src/modules/documents/public";
import {
  browserAuth,
  createIdentity,
  ServerKeyring,
} from "../../apps/api/src/modules/identity/public";
import {
  grantRoutes,
  notebookMcp,
  notebookOAuth,
} from "../../apps/api/src/modules/integrations/public";
import { probeClient } from "../../apps/api/tests/probe-client";
import { temporaryDatabase } from "../../apps/api/tests/temporary-database";
import { testFactor } from "../../apps/api/tests/test-factor";
import { createDocument } from "../../packages/document-model/src/index";
import { startNotebookProxy } from "./mcp-proxy";

const redirectUri = "https://chatgpt.com/connector_platform_oauth_redirect";

test("ChatGPT can authorize against Notebook and read only explicitly shared notebooks", async () => {
  await temporaryDatabase(async (admin, db) => {
    const keys = new ServerKeyring({
      activeKeyId: "v1",
      keys: { v1: randomBytes(32).toString("base64") },
    });

    const login = "owner@unit.test";
    const password = "Isolated notebook fixture passphrase!";
    let uri = "";

    await provisionOwner(admin, keys, { login, password }, async (secrets) => {
      uri = secrets.totpUri;
    });

    const identity = await createIdentity(db, keys);
    const signIn = async (time: number) => {
      const challenge = await identity.login(login, password, "127.0.0.1", "fixture");
      const actor = await identity.verify(
        challenge ?? "",
        testFactor(uri, time),
        "127.0.0.1",
        "fixture",
      );
      if (!actor) {
        throw new Error("Fixture owner authentication failed.");
      }
      return actor;
    };

    const first = await signIn(Date.now() - 30000);
    const documents = createDocuments(db, keys);
    const note = createDocument("Geometry", "Geometry notebook");
    const hidden = createDocument("Private material", "Other notebook");
    for (const document of [note, hidden]) {
      await documents.push(first.ownerId, {
        document,
        operationId: crypto.randomUUID(),
        expectedRevision: 0,
      });
    }

    const app = createHealthApp(async () => {});

    const service = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: (request, listener) =>
        app.fetch(request, { peerAddress: listener.requestIP(request)?.address }),
    });

    const proxy = await startNotebookProxy(service.url);
    const origin = proxy.url.origin;
    const browser = browserAuth(identity, keys, origin, "127.0.0.1");
    const config = integratedNotebookProvider({}, origin, keys);

    const issuer = await notebookOAuth(
      config,
      db,
      keys,
      browser.management,
      async (url) => {
        expect(String(url)).toBe(config.clientId);

        return Response.json({
          client_id: config.clientId,
          client_name: "ChatGPT",
          redirect_uris: [redirectUri],
          grant_types: [
            "authorization_code",
            "refresh_token",
            "urn:ietf:params:oauth:grant-type:jwt-bearer",
          ],
          response_types: ["code"],
          token_endpoint_auth_method: "private_key_jwt",
          token_endpoint_auth_methods_supported: ["none", "private_key_jwt"],
          token_endpoint_auth_signing_alg: "RS256",
          jwks_uri: "https://chatgpt.com/oauth/jwks.json",
        });
      },
    );

    const mcp = notebookMcp(
      { ...config, introspectionFetch: issuer.introspect },
      db,
      documents,
      keys,
    );
    app.route(
      "/v1/integrations/grants",
      grantRoutes(db, documents, browser.management, {
        issuer: origin,
        clientId: config.clientId,
        useOwnerSubject: true,
      }),
    );
    app.route("/", mcp.app);
    app.all("/oauth/*", (c) => issuer.fetch(c.req.raw));
    app.get("/.well-known/oauth-authorization-server", (c) => issuer.fetch(c.req.raw));

    const path = "/api/v1/integrations/grants";
    const authHeaders = (actor: typeof first) => ({
      Cookie: `__Host-session=${actor.sessionToken}`,
      Origin: origin,
      "X-CSRF-Token": actor.csrfToken,
      "Content-Type": "application/json",
    });

    try {
      const protectedResource = await fetch(
        new URL("/.well-known/oauth-protected-resource/mcp", origin),
      );
      expect(await protectedResource.json()).toMatchObject({
        resource: config.resource.href,
        authorization_servers: [origin],
      });
      const discovery = await fetch(
        new URL("/.well-known/oauth-authorization-server", origin),
      );
      expect(await discovery.json()).toMatchObject({
        issuer: origin,
        client_id_metadata_document_supported: true,
        code_challenge_methods_supported: ["S256"],
        authorization_response_iss_parameter_supported: true,
      });
      const grant = await fetch(new URL(path, origin), {
        method: "POST",
        headers: authHeaders(first),
        body: JSON.stringify({
          subject: "ignored-by-notebook",
          notebookIds: [note.id],
          scopes: ["notes:read", "pages:read"],
        }),
      });
      expect(grant.status).toBe(201);
      const { id } = (await grant.json()) as { id: string };

      await Bun.sleep(1050);
      const actor = await signIn(Date.now());
      const cookies = new Map([["__Host-session", actor.sessionToken]]);
      const request = async (url: URL, method = "GET") => {
        const response = await fetch(url, {
          method,
          redirect: "manual",
          headers: {
            Origin: origin,
            Cookie: Array.from(cookies, ([name, value]) => `${name}=${value}`).join("; "),
          },
        });
        for (const cookie of response.headers.getSetCookie()) {
          const [entry] = cookie.split(";");
          const equals = entry?.indexOf("=") ?? -1;
          if (entry && equals > 0) {
            cookies.set(entry.slice(0, equals), entry.slice(equals + 1));
          }
        }
        return response;
      };

      const location = (response: Response) =>
        new URL(response.headers.get("Location") ?? "/", origin);

      const verifier = randomBytes(32).toString("base64url");
      const authorize = new URL("/oauth/authorize", origin);
      authorize.search = new URLSearchParams({
        client_id: config.clientId,
        response_type: "code",
        redirect_uri: redirectUri,
        resource: config.resource.href,
        scope: "openid notes:read pages:read notes:edit",
        state: "fixture-state",
        code_challenge_method: "S256",
        code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      }).toString();
      const initial = await request(authorize);
      expect(initial.status).toBe(303);
      let target = location(initial);
      const interaction = await request(target);
      expect(interaction.status).toBe(200);
      expect(interaction.headers.get("Referrer-Policy")).toBe("same-origin");
      expect(interaction.headers.get("Content-Security-Policy")).toContain(
        `form-action 'self' ${redirectUri};`,
      );
      expect(await interaction.text()).toContain("Continue to authorization");

      for (let attempt = 0; attempt < 5 && target.origin === origin; attempt++) {
        const step = await request(
          target,
          target.pathname.startsWith("/oauth/interaction/") ? "POST" : "GET",
        );
        if (!step.headers.has("Location")) {
          throw new Error(
            `Unexpected authorization response ${step.status}: ${await step.text()}`,
          );
        }
        target = location(step);
      }

      expect(`${target.origin}${target.pathname}`).toBe(redirectUri);
      expect(target.searchParams.get("state")).toBe("fixture-state");
      expect(target.searchParams.get("iss")).toBe(origin);
      const code = target.searchParams.get("code");
      expect(code).toBeTruthy();
      const exchange = async (parameters: Record<string, string>) => {
        const response = await fetch(new URL("/oauth/token", origin), {
          method: "POST",
          body: new URLSearchParams({
            client_id: config.clientId,
            resource: config.resource.href,
            ...parameters,
          }),
        });
        if (!response.ok) {
          throw new Error(
            `Unexpected token response ${response.status}: ${await response.text()}`,
          );
        }
        return (await response.json()) as { access_token: string; refresh_token: string };
      };

      const token = await exchange({
        grant_type: "authorization_code",
        redirect_uri: redirectUri,
        code: code ?? "",
        code_verifier: verifier,
      });
      expect(token.access_token).toBeTruthy();
      expect(token.refresh_token).toBeTruthy();
      const refreshed = await exchange({
        grant_type: "refresh_token",
        refresh_token: token.refresh_token,
      });

      const introspected = await fetch(config.introspectionEndpoint, {
        method: "POST",
        headers: {
          Authorization: `Basic ${Buffer.from(`${config.verifierId}:${config.verifierSecret}`).toString("base64")}`,
        },
        body: new URLSearchParams({ token: refreshed.access_token }),
      });
      expect(await introspected.json()).toMatchObject({
        active: true,
        aud: config.resource.href,
        sub: actor.ownerId,
        scope: "notes:read pages:read",
        auth_time: expect.any(Number),
      });
      const client = await probeClient(config.resource, refreshed.access_token);

      try {
        expect((await client.listTools()).tools.map(({ name }) => name)).toContain(
          "get_note",
        );
        expect(
          (
            await client.callTool({
              name: "get_note",
              arguments: { noteId: hidden.id },
            })
          ).structuredContent,
        ).toEqual({ error: "unavailable" });
        const readable = await client.callTool({
          name: "get_note",
          arguments: { noteId: note.id },
        });
        expect(readable.structuredContent).not.toEqual({ error: "unavailable" });
        expect(
          (
            await fetch(new URL(`${path}/${id}/revoke`, origin), {
              method: "POST",
              headers: authHeaders(actor),
              body: "{}",
            })
          ).ok,
        ).toBe(true);
        await expect(
          probeClient(config.resource, refreshed.access_token),
        ).rejects.toThrow();
      } finally {
        await client.close();
      }
    } finally {
      await mcp.close();
      await issuer.close();
      await proxy.close();
      await service.stop(true);
    }
  });
}, 20000);
