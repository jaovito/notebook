import { Hono } from "hono";

export function createHealthApp(checkDatabase: () => Promise<void>) {
  const app = new Hono();

  app.get("/health", (context) => context.json({ status: "ok" }));

  app.get("/ready", async (context) => {
    try {
      await checkDatabase();

      return context.json({ status: "ready" });
    } catch {
      return context.json({ status: "unavailable" }, 503);
    }
  });

  return app;
}
