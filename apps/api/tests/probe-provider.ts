import { once } from "node:events";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import * as oauth from "oauth4webapi";
import Provider from "oidc-provider";
import type { ProbeConfig } from "../src/modules/integrations/public";

const callback = "http://127.0.0.1:19999/callback";
const clientId = "geometry-test-client";
const owner = "synthetic-test-owner";
const localOptions = { [oauth.allowInsecureRequests]: true };

async function consent(
  provider: Provider,
  req: IncomingMessage,
  res: ServerResponse,
  resource: string,
) {
  const interaction = await provider.interactionDetails(req, res);

  if (interaction.prompt.name === "login") {
    await provider.interactionFinished(
      req,
      res,
      { login: { accountId: owner } },
      { mergeWithLastSubmission: false },
    );
    return;
  }

  const grant = new provider.Grant({ accountId: owner, clientId });
  grant.addResourceScope(resource, String(interaction.params.scope));

  await provider.interactionFinished(
    req,
    res,
    { consent: { grantId: await grant.save() } },
    { mergeWithLastSubmission: true },
  );
}

async function simulateFixtureConsent(first: URL, issuer: URL) {
  const cookies = new Map<string, string>();
  let next = first;

  for (let count = 0; count < 16; count++) {
    if (next.origin !== issuer.origin) {
      throw new Error("Unexpected fixture redirect.");
    }

    const header = Array.from(cookies, ([key, value]) => `${key}=${value}`).join("; ");
    const response = await fetch(next, {
      redirect: "manual",
      headers: { cookie: header },
    });
    for (const line of response.headers.getSetCookie()) {
      const pair = line.split(";")[0] ?? "";
      const index = pair.indexOf("=");
      cookies.set(pair.slice(0, index), pair.slice(index + 1));
    }

    const location = response.headers.get("location");
    if (!location) {
      throw new Error(`Fixture authorization stopped with HTTP ${response.status}.`);
    }

    next = new URL(location, next);
    if (next.origin + next.pathname === callback) {
      return next;
    }
  }

  throw new Error("Fixture authorization did not complete.");
}

export async function startFixtureIssuer(resource: URL) {
  const http = createServer();
  http.listen(0, "127.0.0.1");
  await once(http, "listening");
  const address = http.address();

  if (!address || typeof address === "string") {
    throw new Error("Loopback listener unavailable.");
  }

  const issuer = new URL(`http://127.0.0.1:${address.port}`);
  const secret = crypto.randomUUID();
  const verifierId = "fixture-introspection";
  const provider = new Provider(issuer.origin, {
    clients: [
      {
        client_id: clientId,
        redirect_uris: [callback],
        response_types: ["code"],
        grant_types: ["authorization_code"],
        token_endpoint_auth_method: "none",
      },
      {
        client_id: verifierId,
        client_secret: secret,
        redirect_uris: [],
        response_types: [],
        grant_types: [],
        token_endpoint_auth_method: "client_secret_basic",
      },
    ],
    cookies: { keys: [crypto.randomUUID()] },
    features: {
      devInteractions: { enabled: false },
      introspection: {
        enabled: true,
        allowedPolicy: (_context, client, token) =>
          client.clientId === verifierId && token.kind === "AccessToken",
      },
      revocation: { enabled: true },
      resourceIndicators: {
        enabled: true,
        getResourceServerInfo(_ctx, requested) {
          if (requested !== resource.href) {
            throw new Error("Unknown test resource.");
          }
          return {
            scope:
              "notebooks:read notes:read pages:read notes:create notes:append notes:edit notes:export",
            audience: resource.href,
            accessTokenFormat: "opaque",
          };
        },
      },
    },
    interactions: { url: (_ctx, interaction) => `/fixture-consent/${interaction.uid}` },
    findAccount: (_ctx, id) => ({ accountId: id, claims: () => ({ sub: id }) }),
    extraTokenClaims: (ctx) => ({
      auth_time:
        ctx.oidc.entities.AuthorizationCode?.authTime ??
        ctx.oidc.entities.RefreshToken?.authTime,
    }),
    pkce: { required: () => true },
  });

  const handle = provider.callback();

  http.on("request", (req, res) => {
    if (req.url?.startsWith("/fixture-consent/")) {
      void consent(provider, req, res, resource.href).catch(() => {
        res.writeHead(500);
        res.end();
      });
    } else {
      void handle(req, res);
    }
  });

  const discovery = await oauth.discoveryRequest(issuer, localOptions);
  const server = await oauth.processDiscoveryResponse(new URL(issuer.origin), discovery);

  const config: ProbeConfig = {
    resource,
    issuer,
    owner,
    clientId,
    verifierId,
    verifierSecret: secret,
    introspectionEndpoint: new URL(String(server.introspection_endpoint)),
  };

  const client = { client_id: clientId };

  return {
    config,
    async issue(scope: string) {
      const verifier = oauth.generateRandomCodeVerifier();
      const state = oauth.generateRandomState();
      const authorize = new URL(String(server.authorization_endpoint));
      authorize.search = new URLSearchParams({
        client_id: clientId,
        response_type: "code",
        redirect_uri: callback,
        resource: resource.href,
        scope,
        state,
        code_challenge_method: "S256",
        code_challenge: await oauth.calculatePKCECodeChallenge(verifier),
      }).toString();

      const redirected = await simulateFixtureConsent(authorize, issuer);
      const params = oauth.validateAuthResponse(server, client, redirected, state);
      const response = await oauth.authorizationCodeGrantRequest(
        server,
        client,
        oauth.None(),
        params,
        callback,
        verifier,
        { ...localOptions, additionalParameters: { resource: resource.href } },
      );

      const tokens = await oauth.processAuthorizationCodeResponse(
        server,
        client,
        response,
      );
      return tokens.access_token;
    },
    async revoke(token: string) {
      const response = await oauth.revocationRequest(
        server,
        client,
        oauth.None(),
        token,
        localOptions,
      );
      await oauth.processRevocationResponse(response);
    },
    async close() {
      http.closeAllConnections();
      const closed = once(http, "close");
      http.close();
      await closed;
    },
  };
}
