import { openDatabase } from "@caderno/backend/runtime/database";
import { composeApi } from "./composition/api";
import { apiSettings } from "./config/api-settings";
import { observeRequest } from "./telemetry";

const settings = await apiSettings(Bun.env);
const database = openDatabase(settings.runtimeUrl, 5);
const api = await composeApi(settings, database);

const server = Bun.serve({
  hostname: settings.hostname,
  port: settings.listenPort,
  maxRequestBodySize: 51 * 1024 * 1024,
  fetch(request, listener) {
    return observeRequest(request, () =>
      api.app.fetch(request, { peerAddress: listener.requestIP(request)?.address }),
    );
  },
});

let closing: Promise<void> | undefined;

function shutdown() {
  closing ??= api
    .stopIntegrations()
    .finally(() => server.stop())
    .finally(() => api.stopJobs())
    .finally(() => database.close());

  return closing;
}

process.once("SIGTERM", shutdown);
process.once("SIGINT", shutdown);
