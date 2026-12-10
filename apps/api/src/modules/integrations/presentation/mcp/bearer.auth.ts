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
  introspectionFetch?: (input: string, init: RequestInit) => Promise<Response>;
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
          ...(config.introspectionFetch && {
            [oauth.customFetch]: config.introspectionFetch,
          }),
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
