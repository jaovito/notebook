import { expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import type { SecretContext } from "../../domain/value-objects/secret-envelope.value-object";
import { ServerKeyring } from "./keyring.adapter";

test("envelopes authenticate the object context and survive explicit key rotation", () => {
  const keys = {
    v1: randomBytes(32).toString("base64"),
    v2: randomBytes(32).toString("base64"),
  };

  const initial = new ServerKeyring({ activeKeyId: "v1", keys: { v1: keys.v1 } });
  const next = new ServerKeyring({ activeKeyId: "v2", keys });
  const context: SecretContext = {
    ownerId: "owner",
    objectId: "page",
    revision: 1,
    purpose: "document",
  };

  const sealed = initial.encrypt(Buffer.from("private"), context);
  expect(() => initial.decrypt(sealed, { ...context, objectId: "elsewhere" })).toThrow();
  expect(() =>
    initial.decrypt({ ...sealed, payload: { ...sealed.payload, data: "AAAA" } }, context),
  ).toThrow();
  const rotated = next.rewrap(sealed, context);
  expect(rotated.payload).toEqual(sealed.payload);
  expect(rotated.keyId).toBe("v2");
  expect(Buffer.from(next.decrypt(rotated, context)).toString()).toBe("private");
  expect(() => initial.decrypt(rotated, context)).toThrow();
  expect(initial.mac("guard", ["owner"], initial.indexKeyId)).toBe(
    next.mac("guard", ["owner"], next.indexKeyId),
  );
});
