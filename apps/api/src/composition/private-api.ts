import { SQL } from "bun";
import type { Hono } from "hono";
import type { ApiSettings } from "../config/api-settings";
import { createDocumentRoutes } from "../documents/routes";
import { browserAuth } from "../identity/routes";
import { grantRoutes, notebookMcp } from "../integrations/composition";
import { createDocuments } from "../modules/documents/public";
import {
  createIdentity,
  expireAuthenticationData,
  type ServerKeyring,
} from "../modules/identity/public";
import { collectExports } from "../modules/integrations/public";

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
      },
    ),
  );

  const mcp = provider && notebookMcp(provider, database, documents, keys);
  if (mcp) {
    app.route("/", mcp.app);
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
    ]).catch(() => console.error("Authentication maintenance unavailable."));
  }, 60_000);

  return {
    async stopIntegrations() {
      clearInterval(maintenance);
      await mcp?.close();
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
