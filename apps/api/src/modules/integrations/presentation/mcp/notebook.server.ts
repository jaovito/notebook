import {
  createMcpHandler,
  getOAuthProtectedResourceMetadataUrl,
  McpServer,
  OAuthError,
  OAuthErrorCode,
  requireBearerAuth,
} from "@modelcontextprotocol/server";
import { grantScopes } from "@notebook/api-contracts/grants";
import type { GrantSession } from "../../application/ports/grant-session.port";
import type { NotebookAccess } from "../../application/services/notebook-access.service";
import type { Grant } from "../../domain/entities/grant.entity";
import type { Principal } from "../../domain/value-objects/principal.value-object";
import { type ProbeConfig, tokenVerifier } from "./bearer.auth";
import { registerExports } from "./notebook-exports.tools";
import { registerReads } from "./notebook-reads.tools";
import { registerWrites } from "./notebook-writes.tools";
import { protectedResource } from "./protected.resource";

interface NotebookMcpServices {
  currentGrant(principal: Principal): Promise<Grant | undefined>;
  audit(grantId: string, scope: string): Promise<unknown>;
  open(session: GrantSession): NotebookAccess;
  jobs: {
    start(): void;
    close(): Promise<void>;
  };
}

export function createNotebookMcp(config: ProbeConfig, services: NotebookMcpServices) {
  services.jobs.start();
  const oauth = tokenVerifier(config);
  const introspect = async (token: string) => {
    const auth = await oauth.verifyAccessToken(token);
    const { subject, issuedAt, authenticatedAt, issuer } = auth.extra;
    const now = Math.floor(Date.now() / 1000);
    if (
      typeof subject !== "string" ||
      typeof issuedAt !== "number" ||
      typeof authenticatedAt !== "number" ||
      !Number.isSafeInteger(authenticatedAt) ||
      !Number.isSafeInteger(issuedAt) ||
      authenticatedAt > issuedAt ||
      issuedAt > now ||
      auth.expiresAt <= now
    ) {
      throw new OAuthError(
        OAuthErrorCode.InvalidToken,
        "An active, recently authorized integration is required.",
      );
    }
    const principal: Principal = {
      subject,
      issuer,
      authenticatedAt,
      scopes: auth.scopes,
      clientId: auth.clientId,
    };
    return { ...auth, principal };
  };

  const verify = async (token: string) => {
    const auth = await introspect(token);
    const { principal } = auth;
    const grant = await services.currentGrant(principal);
    if (!grant?.scopes.length) {
      throw new OAuthError(
        OAuthErrorCode.InvalidToken,
        "The integration is unavailable.",
      );
    }
    return { ...auth, scopes: grant.scopes, grant, principal };
  };

  const authenticate = requireBearerAuth({
    expectedResource: config.resource,
    resourceMetadataUrl: getOAuthProtectedResourceMetadataUrl(config.resource),
    verifier: { verifyAccessToken: verify },
  });

  const handler = createMcpHandler(
    async ({ authInfo }) => {
      if (!authInfo) {
        throw new Error("Authentication required.");
      }
      const token = authInfo.token;
      const { grant, principal } = await verify(token);
      const server = new McpServer({ name: "notebook", version: "1.0.0" });
      const access = services.open({
        grant,
        principal,
        confirmToken: async (scope: string) => {
          const live = await introspect(token);
          if (
            live.principal.subject !== principal.subject ||
            live.principal.authenticatedAt !== principal.authenticatedAt ||
            !live.scopes.includes(scope)
          ) {
            throw new Error("Access unavailable.");
          }
        },
        refresh: async (scope: string) => {
          const current = await verify(token);
          if (current.grant.id !== grant.id || !current.grant.scopes.includes(scope)) {
            throw new Error("Access unavailable.");
          }
          await services.audit(grant.id, scope);
          return current.grant;
        },
      });
      registerReads(server, access);
      registerWrites(server, access);
      registerExports(server, access);
      return server;
    },
    { maxRequestBodySize: 131_072, maxSubscriptions: 0 },
  );

  const app = protectedResource(config, grantScopes, "Notebook", async (req) => {
    const authInfo = await authenticate(req);
    return authInfo instanceof Response ? authInfo : handler.fetch(req, { authInfo });
  });
  return {
    app,
    close: async () => {
      await handler.close();
      await services.jobs.close();
    },
  };
}
