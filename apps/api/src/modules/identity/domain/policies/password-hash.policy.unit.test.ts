import { expect, test } from "bun:test";
import { needsPasswordUpgrade } from "./password-hash.policy";

test("both stored Argon2id cost parameters must satisfy the enrollment policy", () => {
  expect(needsPasswordUpgrade("$argon2id$v=19$m=65536,t=3,p=1$hash")).toBe(false);
  expect(needsPasswordUpgrade("$argon2id$v=19$m=65536,t=2,p=1$hash")).toBe(true);
  expect(needsPasswordUpgrade("$argon2id$v=19$m=8192,t=3,p=1$hash")).toBe(true);
});
