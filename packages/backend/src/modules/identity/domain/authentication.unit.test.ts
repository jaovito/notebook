import { expect, test } from "bun:test";
import { sameCredentials } from "./owner";
import { needsPasswordUpgrade } from "./password";
import { parseRecoveryCode } from "./recovery";

test("a password verification is bound to both credential and session generations", () => {
  const snapshot = { credentialVersion: "4", authEpoch: "7" };
  expect(sameCredentials(snapshot, { ...snapshot })).toBe(true);
  expect(sameCredentials(snapshot, { ...snapshot, credentialVersion: "5" })).toBe(false);
  expect(sameCredentials(snapshot, { ...snapshot, authEpoch: "8" })).toBe(false);
});

test("both stored Argon2id cost parameters must satisfy the enrollment policy", () => {
  expect(needsPasswordUpgrade("$argon2id$v=19$m=65536,t=3,p=1$hash")).toBe(false);
  expect(needsPasswordUpgrade("$argon2id$v=19$m=65536,t=2,p=1$hash")).toBe(true);
  expect(needsPasswordUpgrade("$argon2id$v=19$m=8192,t=3,p=1$hash")).toBe(true);
});

test("recovery codes use the original identifier and canonical base32 secret", () => {
  const id = "240e6f52-d5e7-4d67-a3bb-e9ead8f4b293";
  const secret = "a".repeat(32);
  expect(parseRecoveryCode(`${id}.${secret}`)).toEqual({
    id,
    code: secret.toUpperCase(),
  });
  expect(parseRecoveryCode(`${id}.${secret}2`)).toBeUndefined();
  expect(parseRecoveryCode(`${id}.${"0".repeat(32)}`)).toBeUndefined();
});
