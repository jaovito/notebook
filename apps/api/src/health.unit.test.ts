import { expect, test } from "bun:test";
import { createHealthApp } from "./health";

test("liveness stays available when the database is down", async () => {
  const app = createHealthApp(() => Promise.reject(new Error("Database offline")));

  const live = await app.request("/health");
  const ready = await app.request("/ready");

  expect(live.status).toBe(200);
  expect(await live.json()).toEqual({ status: "ok" });
  expect(ready.status).toBe(503);
  expect(await ready.json()).toEqual({ status: "unavailable" });
});

test("readiness succeeds after the database check passes", async () => {
  const app = createHealthApp(() => Promise.resolve());

  const ready = await app.request("/ready");

  expect(ready.status).toBe(200);
  expect(await ready.json()).toEqual({ status: "ready" });
});
