import { createECDH } from "node:crypto";
import { once } from "node:events";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { GrantScope } from "@notebook/api-contracts/grants";
import Provider, {
  type AdapterFactory,
  type Configuration,
  errors,
  interactionPolicy,
} from "oidc-provider";
import type { ManagementActor } from "../../application/dtos/grant-management.dto";
import type { Grant } from "../../domain/entities/grant.entity";
import type { Principal } from "../../domain/value-objects/principal.value-object";
import type { ProbeConfig } from "./bearer.auth";

const chatGptCallback = "https://chatgpt.com/connector_platform_oauth_redirect";
type ReadActor = (request: Request, write: boolean) => Promise<ManagementActor | null>;

interface Dependencies {
  adapter: AdapterFactory;
  secret: (purpose: string) => string;
  actor: ReadActor;
  authenticationTime(actor: ManagementActor): Promise<number | undefined>;
  currentGrant(principal: Principal): Promise<Grant | undefined>;
  scopes: readonly GrantScope[];
  fetchMetadata?: Configuration["fetch"];
}

function signingKey(secret: string) {
  const ecdh = createECDH("prime256v1");
  const privateKey = Buffer.from(secret, "hex");
  ecdh.setPrivateKey(privateKey);
  const publicKey = ecdh.getPublicKey();
  return {
    kty: "EC",
    crv: "P-256",
    alg: "ES256",
    use: "sig",
    kid: "notebook-oauth-v1",
    x: publicKey.subarray(1, 33).toString("base64url"),
    y: publicKey.subarray(33, 65).toString("base64url"),
    d: privateKey.toString("base64url"),
  };
}

function providerSettings(config: ProbeConfig, deps: Dependencies): Configuration {
  const policy = interactionPolicy.base();
  policy
    .get("login")
    ?.checks.add(
      new interactionPolicy.Check(
        "notebook_login",
        "Confirm the Notebook account.",
        "login_required",
        (context) => !context.oidc.result?.login,
      ),
    );

  return {
    adapter: deps.adapter,
    ...(deps.fetchMetadata && { fetch: deps.fetchMetadata }),
    clientAuthMethods: ["none", "client_secret_basic"],
    clientDefaults: { id_token_signed_response_alg: "ES256" },
    loadExistingGrant: (context) => {
      const grantId = context.oidc.result?.consent?.grantId;
      return grantId ? context.oidc.provider.Grant.find(grantId) : undefined;
    },
    clients: [
      {
        client_id: config.verifierId,
        client_secret: config.verifierSecret,
        redirect_uris: [],
        response_types: [],
        grant_types: [],
        token_endpoint_auth_method: "client_secret_basic",
        id_token_signed_response_alg: "ES256",
      },
    ],
    jwks: { keys: [signingKey(deps.secret("signing"))] },
    cookies: { keys: [deps.secret("cookies")] },
    routes: {
      authorization: "/oauth/authorize",
      introspection: "/oauth/introspection",
      jwks: "/oauth/jwks",
      revocation: "/oauth/revoke",
      token: "/oauth/token",
    },
    ttl: {
      AccessToken: 900,
      AuthorizationCode: 60,
      RefreshToken: 604800,
      Interaction: 900,
      Session: 900,
      Grant: 604800,
      IdToken: 900,
    },
    rotateRefreshToken: true,
    issueRefreshToken: (_context, client) => client.clientId === config.clientId,
    pkce: { required: () => true },
    features: {
      clientIdMetadataDocument: {
        enabled: true,
        ack: "draft-03",
        allowFetch: (_context, clientId) => clientId === config.clientId,
        allowClient: (_context, client) =>
          client.clientId === config.clientId &&
          client.redirectUris?.length === 1 &&
          client.redirectUris[0] === chatGptCallback,
      },
      devInteractions: { enabled: false },
      userinfo: { enabled: false },
      introspection: {
        enabled: true,
        allowedPolicy: (_context, client, token) =>
          client.clientId === config.verifierId && token.kind === "AccessToken",
      },
      revocation: { enabled: true },
      resourceIndicators: {
        enabled: true,
        defaultResource: () => config.resource.href,
        useGrantedResource: () => true,
        getResourceServerInfo(_context, requested) {
          if (requested !== config.resource.href) {
            throw new errors.InvalidTarget();
          }
          return {
            scope: deps.scopes.join(" "),
            audience: config.resource.href,
            accessTokenFormat: "opaque",
          };
        },
      },
    },
    interactions: {
      policy,
      url: (_context, interaction) => `/oauth/interaction/${interaction.uid}`,
    },
    findAccount: (_context, id) => ({ accountId: id, claims: () => ({ sub: id }) }),
    extraTokenClaims: (context) => ({
      auth_time:
        context.oidc.entities.AuthorizationCode?.authTime ??
        context.oidc.entities.RefreshToken?.authTime,
    }),
  };
}

function interactionPage(
  response: ServerResponse,
  message: string,
  status = 200,
  action = "Continue to authorization",
) {
  response.writeHead(status, {
    "Cache-Control": "no-store",
    "Content-Security-Policy": `default-src 'none'; form-action 'self' ${chatGptCallback}; frame-ancestors 'none'; base-uri 'none'`,
    "Content-Type": "text/html; charset=utf-8",
    // A same-origin form POST needs its Origin header for the consent check.
    "Referrer-Policy": "same-origin",
    "X-Content-Type-Options": "nosniff",
  });
  response.end(
    `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Connect Notebook to ChatGPT</title><main><h1>Connect Notebook to ChatGPT</h1><p>${message}</p><p><a href="/" target="_blank" rel="noopener noreferrer">Open Notebook</a></p><form method="post"><button type="submit">${action}</button></form></main></html>`,
  );
}

function browserRequest(request: IncomingMessage, issuer: URL) {
  const headers = new Headers();
  for (const key of ["cookie", "origin", "sec-fetch-site"]) {
    const value = request.headers[key];
    if (typeof value === "string") {
      headers.set(key, value);
    }
  }
  return new Request(new URL("/oauth/interaction", issuer).href, { headers });
}

async function authorizeInteraction(
  provider: Provider,
  config: ProbeConfig,
  deps: Dependencies,
  request: IncomingMessage,
  response: ServerResponse,
) {
  const details = await provider.interactionDetails(request, response);
  const consent = details.prompt.name === "consent";
  const action = consent ? "Authorize ChatGPT" : "Continue to authorization";
  if (request.method === "GET") {
    return interactionPage(
      response,
      consent
        ? "Approve access to the notebooks and permissions you granted in Notebook. You will then return to ChatGPT."
        : "Sign in to sync and grant access under Integration access in Notebook. Then return here to continue.",
      200,
      action,
    );
  }
  if (
    request.method !== "POST" ||
    request.headers.origin !== config.issuer.origin ||
    (request.headers["sec-fetch-site"] &&
      request.headers["sec-fetch-site"] !== "same-origin")
  ) {
    response.writeHead(403).end();
    return;
  }
  const actor = await deps.actor(browserRequest(request, config.issuer), false);
  const authenticatedAt = actor && (await deps.authenticationTime(actor));
  if (!actor || !authenticatedAt) {
    return interactionPage(
      response,
      "Open Notebook and sign in to sync with your account password and authenticator, then try again.",
      401,
      action,
    );
  }
  const principal = {
    subject: actor.ownerId,
    issuer: config.issuer.origin,
    authenticatedAt,
    scopes: [...deps.scopes],
    clientId: config.clientId,
  };

  const allowed = await deps.currentGrant(principal);
  if (!allowed?.scopes.length || details.params.client_id !== config.clientId) {
    return interactionPage(
      response,
      "Grant access to at least one synced notebook. If you just granted access, sign in to sync again before continuing.",
      403,
      action,
    );
  }
  if (details.prompt.name === "login") {
    await provider.interactionFinished(
      request,
      response,
      {
        login: { accountId: actor.ownerId, ts: authenticatedAt, remember: false },
      },
      { mergeWithLastSubmission: false },
    );
    return;
  }
  if (!consent || details.session?.accountId !== actor.ownerId) {
    response.writeHead(403).end();
    return;
  }
  const grant = new provider.Grant({
    accountId: actor.ownerId,
    clientId: config.clientId,
  });
  grant.addOIDCScope("openid");
  grant.addResourceScope(config.resource.href, allowed.scopes.join(" "));
  const denied = deps.scopes.filter((scope) => !allowed.scopes.includes(scope));
  grant.rejectResourceScope(config.resource.href, denied.join(" "));
  await provider.interactionFinished(
    request,
    response,
    { consent: { grantId: await grant.save() } },
    { mergeWithLastSubmission: true },
  );
}

export async function startNotebookOAuth(config: ProbeConfig, deps: Dependencies) {
  const provider = new Provider(config.issuer.origin, providerSettings(config, deps));
  provider.proxy = true;
  const handle = provider.callback();

  const server = createServer((request, response) => {
    if (request.url?.startsWith("/oauth/interaction/")) {
      void authorizeInteraction(provider, config, deps, request, response).catch(() => {
        if (!response.headersSent) {
          interactionPage(
            response,
            "This authorization session expired. Start again from ChatGPT.",
            400,
          );
        } else if (!response.writableEnded) {
          response.end();
        }
      });
      return;
    }
    void handle(request, response);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") {
    server.close();
    throw new Error("Notebook OAuth could not open its private listener.");
  }
  const loopback = new URL(`http://127.0.0.1:${address.port}`);
  const bridge = {
    async fetch(request: Request) {
      const url = new URL(request.url);
      if (request.headers.get("Host") !== config.issuer.host) {
        return new Response("Unrecognized OAuth host.", { status: 403 });
      }
      const target = new URL(loopback);
      target.pathname = url.pathname;
      target.search = url.search;

      const headers = new Headers(request.headers);
      headers.delete("forwarded");
      headers.delete("x-forwarded-for");
      headers.delete("x-real-ip");
      headers.set("Host", config.issuer.host);
      headers.set("X-Forwarded-Host", config.issuer.host);
      headers.set("X-Forwarded-Proto", config.issuer.protocol.slice(0, -1));

      return fetch(target, {
        method: request.method,
        headers,
        body: request.body,
        redirect: "manual",
        signal: request.signal,
      });
    },
    close: () =>
      new Promise<void>((resolve, reject) =>
        server.close((error) => {
          if (error) {
            reject(error);
          } else {
            resolve();
          }
        }),
      ),
  };

  return {
    ...bridge,
    introspect(input: string, init: RequestInit) {
      if (input !== config.introspectionEndpoint.href) {
        throw new Error("Unexpected Notebook introspection endpoint.");
      }

      const headers = new Headers(init.headers);
      headers.set("Host", config.issuer.host);

      return bridge.fetch(new Request(input, { ...init, headers }));
    },
  };
}
