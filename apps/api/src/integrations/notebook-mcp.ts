import type { Documents } from "@caderno/backend/documents";
import type { ServerKeyring } from "@caderno/backend/identity";
import { currentGrant, grantScopes, type Principal } from "@caderno/backend/integrations";
import {
  createMcpHandler,
  getOAuthProtectedResourceMetadataUrl,
  McpServer,
  OAuthError,
  OAuthErrorCode,
  requireBearerAuth,
} from "@modelcontextprotocol/server";
import type { SQL } from "bun";
import { ExportJobs } from "./export-jobs";
import { registerExports } from "./notebook-exports";
import { registerReads } from "./notebook-reads";
import { registerWrites } from "./notebook-writes";
import { type ProbeConfig, tokenVerifier } from "./probe-auth";
import { protectedResource } from "./resource";

export function notebookMcp(
  config: ProbeConfig,
  db: SQL,
  docs: Documents,
  keys: ServerKeyring,
) {
  const exports = new ExportJobs(db, docs, keys);
  exports.start();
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
    const grant = await currentGrant(db, principal);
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
      const access = {
        db,
        docs,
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
          await db`INSERT INTO identity.audit_events(action,subject,outcome) VALUES('mcp-access',${grant.id},${scope})`;
          return current.grant;
        },
      };
      registerReads(server, access);
      registerWrites(server, access);
      registerExports(server, access, exports);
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
      await exports.close();
    },
  };
}
