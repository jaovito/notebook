import { liveness, readiness } from "@notebook/api-contracts/health";
import { Hono } from "hono";

export function createHealthApp(checkDatabase: () => Promise<void>) {
  const app = new Hono();

  app.get(liveness.path, (context) => context.json(liveness.ok.parse({ status: "ok" })));

  app.get(readiness.path, async (context) => {
    try {
      await checkDatabase();

      return context.json(readiness.ready.parse({ status: "ready" }));
    } catch {
      return context.json(readiness.unavailable.parse({ status: "unavailable" }), 503);
    }
  });

  return app;
}
