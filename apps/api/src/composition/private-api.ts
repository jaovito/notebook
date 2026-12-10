import { SQL } from "bun";
import type { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { ApiSettings } from "../config/api-settings";
import { createDocumentRoutes, createDocuments } from "../modules/documents/public";
import {
  browserAuth,
  createIdentity,
  expireAuthenticationData,
  type ServerKeyring,
} from "../modules/identity/public";
import {
  collectExports,
  collectOAuthState,
  grantRoutes,
  notebookMcp,
  notebookOAuth,
} from "../modules/integrations/public";

export async function mountPrivateApi(
  app: Hono,
  database: SQL,
  keys: ServerKeyring,
  origin: string,
  settings: ApiSettings,
) {
  const identity = await createIdentity(database, keys);
  const browser = browserAuth(identity, keys, origin, settings.proxy);
  const documents = createDocuments(database, keys);
  const provider = settings.provider;

  app.route("/v1/auth", browser.app);
  app.route(
    "/v1/integrations/grants",
    grantRoutes(
      database,
      documents,
      browser.management,
      provider && {
        issuer: provider.issuerId ?? provider.issuer.href,
        clientId: provider.clientId,
        useOwnerSubject: settings.integrated,
      },
    ),
  );

  const oauth =
    settings.integrated && provider
      ? await notebookOAuth(provider, database, keys, browser.management)
      : undefined;

  const mcpConfig =
    oauth && provider ? { ...provider, introspectionFetch: oauth.introspect } : provider;

  const mcp = mcpConfig && notebookMcp(mcpConfig, database, documents, keys);
  if (mcp) {
    app.route("/", mcp.app);
  }

  if (oauth) {
    app.use("/oauth/*", bodyLimit({ maxSize: 16_384 }));
    app.all("/oauth/*", (c) => oauth.fetch(c.req.raw));
    app.all("/.well-known/oauth-authorization-server", (c) => oauth.fetch(c.req.raw));
    app.all("/.well-known/openid-configuration", (c) => oauth.fetch(c.req.raw));
  }

  app.route("/v1", createDocumentRoutes(documents, browser.authorize));

  const listener = new SQL(settings.listenerUrl, {
    max: 1,
    connectionTimeout: 3,
    idleTimeout: 0,
  });

  documents.start(listener);
  const maintenance = setInterval(() => {
    void Promise.all([
      expireAuthenticationData(database),
      collectExports(database),
      oauth && collectOAuthState(database),
    ]).catch(() => console.error("Authentication maintenance unavailable."));
  }, 60_000);

  return {
    async stopIntegrations() {
      clearInterval(maintenance);
      await Promise.all([mcp?.close(), oauth?.close()]);
    },
    async stopJobs() {
      try {
        await documents.close();
      } finally {
        await listener.close();
      }
    },
  };
}
