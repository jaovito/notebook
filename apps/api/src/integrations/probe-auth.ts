import {
  getOAuthProtectedResourceMetadataUrl,
  OAuthError,
  OAuthErrorCode,
  requireBearerAuth,
} from "@modelcontextprotocol/server";
import * as oauth from "oauth4webapi";

export interface ProbeConfig {
  issuer: URL;
  resource: URL;
  introspectionEndpoint: URL;
  owner?: string;
  issuerId?: string;
  clientId: string;
  verifierId: string;
  verifierSecret: string;
}

function value(env: Record<string, string | undefined>, name: string) {
  const result = env[`MCP_PROBE_${name}`];

  if (!result) {
    throw new Error(`Configure MCP_PROBE_${name} to enable the interoperability probe.`);
  }

  return result;
}

export function endpoint(input: string, development: boolean) {
  if (!URL.canParse(input)) {
    throw new Error("Set a valid MCP endpoint URL.");
  }
  const url = new URL(input);
  const loopback = ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
  const secure =
    url.protocol === "https:" || (development && loopback && url.protocol === "http:");

  if (!secure || url.search || url.hash || url.username || url.password) {
    throw new Error("MCP endpoints require HTTPS or a local development loopback URL.");
  }

  return url;
}

export function probeConfig(
  env: Record<string, string | undefined>,
): ProbeConfig | undefined {
  if (env.MCP_PROBE_ENABLED !== "true") {
    return undefined;
  }

  const development = env.NODE_ENV !== "production";
  const resource = endpoint(value(env, "RESOURCE"), development);
  const issuer = endpoint(value(env, "ISSUER"), development);
  const introspectionEndpoint = endpoint(value(env, "INTROSPECTION_URL"), development);

  if (resource.pathname !== "/mcp" || issuer.origin !== introspectionEndpoint.origin) {
    throw new Error(
      "Use the /mcp resource and an introspection endpoint hosted by the issuer.",
    );
  }

  return {
    resource,
    issuer,
    issuerId: value(env, "ISSUER"),
    introspectionEndpoint,
    owner: value(env, "OWNER_SUBJECT"),
    clientId: value(env, "CLIENT_ID"),
    verifierId: value(env, "INTROSPECTION_CLIENT"),
    verifierSecret: value(env, "INTROSPECTION_SECRET"),
  };
}

export function tokenVerifier(config: ProbeConfig) {
  const issuer = config.issuerId ?? config.issuer.href.replace(/\/$/, "");
  const server = { issuer, introspection_endpoint: config.introspectionEndpoint.href };
  const client = { client_id: config.verifierId };
  const authenticate = oauth.ClientSecretBasic(config.verifierSecret);

  return {
    async verifyAccessToken(token: string) {
      const response = await oauth.introspectionRequest(
        server,
        client,
        authenticate,
        token,
        {
          signal: AbortSignal.timeout(4000),
          [oauth.allowInsecureRequests]:
            config.introspectionEndpoint.protocol === "http:",
        },
      );

      const claims = await oauth.processIntrospectionResponse(server, client, response);
      const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
      const valid =
        claims.active &&
        claims.cnf === undefined &&
        typeof claims.sub === "string" &&
        (!config.owner || claims.sub === config.owner) &&
        claims.client_id === config.clientId &&
        claims.token_type?.toLowerCase() === "bearer" &&
        audiences.includes(config.resource.href) &&
        (claims.iss === undefined || claims.iss === issuer) &&
        (claims.nbf === undefined || claims.nbf <= Date.now() / 1000);

      if (!valid || typeof claims.exp !== "number") {
        throw new OAuthError(
          OAuthErrorCode.InvalidToken,
          "The access token is invalid for this fixture.",
        );
      }

      return {
        token,
        clientId: config.clientId,
        scopes: claims.scope?.split(" ") ?? [],
        extra: {
          subject: claims.sub,
          issuedAt: claims.iat,
          authenticatedAt: claims.auth_time,
          issuer,
        },
        resource: config.resource,
        expiresAt: claims.exp,
      };
    },
  };
}
export function probeAuthenticator(config: ProbeConfig) {
  return requireBearerAuth({
    expectedResource: config.resource,
    resourceMetadataUrl: getOAuthProtectedResourceMetadataUrl(config.resource),
    requiredScopes: ["pages:read"],
    verifier: tokenVerifier(config),
  });
}
