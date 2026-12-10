import { expect, test } from "bun:test";
import { observeRequest } from "./telemetry";

test("request telemetry uses only generated identifiers and fixed operation labels", async () => {
  const records: string[] = [];
  const response = await observeRequest(
    new Request("https://example.test/v1/documents/private-title?token=private-query", {
      headers: { Authorization: "secret-credential", "X-Request-Id": "caller-value" },
    }),
    () => Response.json({ private: "content" }),
    (line) => records.push(line),
  );
  expect(await response.json()).toEqual({ private: "content" });
  const record = JSON.parse(records[0] ?? "{}");
  expect(record).toMatchObject({
    requestId: response.headers.get("X-Request-Id"),
    method: "GET",
    operation: "documents",
    status: 200,
  });
  expect(records.join("")).not.toMatch(/private|credential|caller-value/);
});
