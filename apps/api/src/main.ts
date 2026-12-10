import { createDocuments, type Documents } from "@caderno/backend/documents";
import { postgresProbe } from "@caderno/backend/integrations";
import { checkDatabase, openDatabase } from "@caderno/backend/runtime/database";
import { SQL } from "bun";
import { HTTPException } from "hono/http-exception";
import { apiSettings } from "./config/api-settings";
import { createDocumentRoutes } from "./documents/routes";
import { createHealthApp } from "./health";
import { browserAuth } from "./identity/routes";
import { createIdentity } from "./identity/service";
import { collectExports } from "./integrations/export-jobs";
import { grantRoutes } from "./integrations/grant-routes";
import { notebookMcp } from "./integrations/notebook-mcp";
import { createProbe } from "./integrations/probe";
import { observeRequest } from "./telemetry";

const settings = await apiSettings(Bun.env);
const database = openDatabase(settings.runtimeUrl, 5);
const app = createHealthApp(() => checkDatabase(database));

app.onError((error, c) => {
  if (error instanceof HTTPException) {
    return error.getResponse();
  }
  c.header("Cache-Control", "no-store");
  return c.json({ error: "internal_error" }, 500);
});

const config = settings.probe;
const probe = config && createProbe(config, postgresProbe(database));

if (probe) {
  app.route("/", probe.app);
}

const { keys, origin, provider } = settings;

let documents: Documents | undefined;
let listener: SQL | undefined;
let maintenance: ReturnType<typeof setInterval> | undefined;
let mcp: ReturnType<typeof notebookMcp> | undefined;

if (keys && origin) {
  const identity = await createIdentity(database, keys);
  const browser = browserAuth(identity, keys, origin, settings.proxy);
  app.route("/v1/auth", browser.app);
  documents = createDocuments(database, keys);
  app.route(
    "/v1/integrations/grants",
    grantRoutes(
      database,
      documents,
      browser.management,
      provider
        ? {
            issuer: provider.issuerId ?? provider.issuer.href,
            clientId: provider.clientId,
          }
        : undefined,
    ),
  );

  if (provider) {
    mcp = notebookMcp(provider, database, documents, keys);
    app.route("/", mcp.app);
  }

  app.route("/v1", createDocumentRoutes(documents, browser.authorize));
  listener = new SQL(settings.listenerUrl, {
    max: 1,
    connectionTimeout: 3,
    idleTimeout: 0,
  });

  documents.start(listener);
  maintenance = setInterval(() => {
    void Promise.all([
      database`SELECT identity.expire_authentication_data()`,
      collectExports(database),
    ]).catch(() => {
      console.error("Authentication maintenance unavailable.");
    });
  }, 60_000);
} else {
  app.all("/v1/*", (context) => {
    context.header("Cache-Control", "no-store");
    return context.json({ error: "private_setup_required" }, 503);
  });
}

const server = Bun.serve({
  hostname: settings.hostname,
  port: settings.listenPort,
  maxRequestBodySize: 51 * 1024 * 1024,
  fetch(request, listener) {
    return observeRequest(request, () =>
      app.fetch(request, { peerAddress: listener.requestIP(request)?.address }),
    );
  },
});

async function shutdown() {
  clearInterval(maintenance);
  await mcp?.close();
  await probe?.close();
  await server.stop();
  await documents?.close();
  await listener?.close();
  await database.close();
}

process.once("SIGTERM", shutdown);
process.once("SIGINT", shutdown);
