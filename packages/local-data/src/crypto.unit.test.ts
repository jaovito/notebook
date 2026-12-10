import { expect, test } from "bun:test";
import { importAesKey, open, seal } from "./crypto";

test("vault ciphertext authenticates its identity, revision, purpose and contents", async () => {
  const key = await importAesKey(crypto.getRandomValues(new Uint8Array(32)));
  const bytes = new TextEncoder().encode("a handwritten note");
  const context = ["document", 1, "vault", "id", 2] as const;
  const envelope = await seal(key, bytes, context);
  expect(new Uint8Array(await open(key, envelope, context))).toEqual(bytes);
  for (const changed of [
    ["pending", 1, "vault", "id", 2],
    ["document", 1, "vault", "other", 2],
    ["document", 1, "vault", "id", 3],
  ]) {
    await expect(open(key, envelope, changed)).rejects.toThrow();
  }
  new Uint8Array(envelope.ciphertext)[0] =
    0xff ^ (new Uint8Array(envelope.ciphertext)[0] ?? 0);
  await expect(open(key, envelope, context)).rejects.toThrow();
});
