import { expect, test } from "bun:test";
import { sameCredentials } from "./owner.entity";

test("a password verification is bound to both credential and session generations", () => {
  const snapshot = { credentialVersion: "4", authEpoch: "7" };
  expect(sameCredentials(snapshot, { ...snapshot })).toBe(true);
  expect(sameCredentials(snapshot, { ...snapshot, credentialVersion: "5" })).toBe(false);
  expect(sameCredentials(snapshot, { ...snapshot, authEpoch: "8" })).toBe(false);
});
