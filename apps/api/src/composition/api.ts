import { postgresProbe } from "@caderno/backend/integrations";
import { checkDatabase } from "@caderno/backend/runtime/database";
import type { SQL } from "bun";
import { HTTPException } from "hono/http-exception";
import type { ApiSettings } from "../config/api-settings";
import { createHealthApp } from "../health";
import { createProbe } from "../integrations/probe";
import { mountPrivateApi } from "./private-api";

export async function composeApi(settings: ApiSettings, database: SQL) {
  const app = createHealthApp(() => checkDatabase(database));

  app.onError((error, context) => {
    if (error instanceof HTTPException) {
      return error.getResponse();
    }
    context.header("Cache-Control", "no-store");
    return context.json({ error: "internal_error" }, 500);
  });

  const probe = settings.probe && createProbe(settings.probe, postgresProbe(database));
  if (probe) {
    app.route("/", probe.app);
  }

  const { keys, origin } = settings;
  const privateApi =
    keys && origin
      ? await mountPrivateApi(app, database, keys, origin, settings)
      : undefined;

  if (!privateApi) {
    app.all("/v1/*", (context) => {
      context.header("Cache-Control", "no-store");
      return context.json({ error: "private_setup_required" }, 503);
    });
  }

  return {
    app,
    async stopIntegrations() {
      try {
        await privateApi?.stopIntegrations();
      } finally {
        await probe?.close();
      }
    },
    stopJobs: () => privateApi?.stopJobs(),
  };
}
