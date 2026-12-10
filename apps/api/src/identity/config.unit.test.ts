import { expect, test } from "bun:test";
import { ServerKeyring } from "../modules/identity/public";
import { clientAddress, requirePrivateSettings, webOrigin } from "./config";

test("production startup requires the private keyring and an HTTPS origin", () => {
  const keys = new ServerKeyring({
    activeKeyId: "v1",
    keys: { v1: Buffer.alloc(32, 1).toString("base64") },
  });
  expect(() =>
    requirePrivateSettings("production", undefined, "https://example.test"),
  ).toThrow("Production requires");
  expect(() => requirePrivateSettings("production", keys, undefined)).toThrow(
    "Production requires",
  );
  expect(() =>
    webOrigin({ NODE_ENV: "production", NOTEBOOK_WEB_ORIGIN: "http://localhost" }),
  ).toThrow("HTTPS");
  expect(() =>
    requirePrivateSettings("production", keys, "https://example.test"),
  ).not.toThrow();
});
test("client address follows the exact configured immediate proxy", () => {
  const request = new Request("https://example.test", {
    headers: { "X-Real-IP": "192.0.2.24" },
  });
  expect(clientAddress("192.0.2.10", "192.0.2.10", request)).toBe("192.0.2.24");
  expect(clientAddress("192.0.2.11", "192.0.2.10", request)).toBe("192.0.2.11");
});
