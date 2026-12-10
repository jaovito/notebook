import { expect, spyOn, test } from "bun:test";
import { isServiceReady } from "./index";

test("a successful liveness response does not imply database readiness", async () => {
  const request = spyOn(globalThis, "fetch").mockResolvedValue(
    Response.json({ status: "ok" }),
  );

  try {
    const signal = new AbortController().signal;

    expect(await isServiceReady(signal)).toBe(false);
    expect(request).toHaveBeenCalledWith("/api/ready", { signal, cache: "no-store" });
  } finally {
    request.mockRestore();
  }
});
