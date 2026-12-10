import { expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { composeApi } from "../../apps/api/src/composition/api";
import { apiSettings } from "../../apps/api/src/config/api-settings";
import { temporaryDatabase } from "../../apps/api/tests/temporary-database";
import { ServerKeyring } from "../../packages/backend/src/modules/identity/public";

test("production wiring mounts private routes only after setup and keeps health available", async () => {
  await temporaryDatabase(async (_, database, url) => {
    const settings = await apiSettings({ NODE_ENV: "test", DATABASE_URL: url });
    const initial = await composeApi(settings, database);

    try {
      expect((await initial.app.request("/ready")).status).toBe(200);
      const response = await initial.app.request("/v1/auth/context");
      expect(response.status).toBe(503);
      expect(await response.json()).toEqual({ error: "private_setup_required" });
    } finally {
      await initial.stopIntegrations();
      await initial.stopJobs();
    }

    const keys = new ServerKeyring({
      activeKeyId: "v1",
      keys: { v1: randomBytes(32).toString("base64") },
    });

    const configured = await composeApi(
      { ...settings, keys, origin: "https://notebook.example.test" },
      database,
    );

    try {
      const context = await configured.app.request("/v1/auth/context");
      expect(context.status).toBe(200);
      expect(context.headers.get("set-cookie")).toContain("__Host-preauth=");
      expect((await configured.app.request("/v1/sync/timeline")).status).toBe(401);
      expect((await configured.app.request("/v1/integrations/grants")).status).toBe(401);
    } finally {
      await configured.stopIntegrations();
      await configured.stopJobs();
    }
  });
});
