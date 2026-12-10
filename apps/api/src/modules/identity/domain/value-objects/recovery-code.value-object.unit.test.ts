import { expect, test } from "bun:test";
import { parseRecoveryCode } from "./recovery-code.value-object";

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
