import { expect, test } from "bun:test";
import { ServerKeyring } from "../modules/identity/public";
import { requirePrivateSettings, webOrigin } from "./identity";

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
