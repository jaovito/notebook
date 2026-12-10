import { expect, test } from "bun:test";
import { clientAddress } from "./browser.context";

test("client address follows the exact configured immediate proxy", () => {
  const request = new Request("https://example.test", {
    headers: { "X-Real-IP": "192.0.2.24" },
  });
  expect(clientAddress("192.0.2.10", "192.0.2.10", request)).toBe("192.0.2.24");
  expect(clientAddress("192.0.2.11", "192.0.2.10", request)).toBe("192.0.2.11");
});
