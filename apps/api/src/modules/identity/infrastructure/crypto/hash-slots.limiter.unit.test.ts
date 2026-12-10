import { expect, test } from "bun:test";
import { HashSlots } from "./hash-slots.limiter";

test("hash admission bounds concurrent work and expires queued requests", async () => {
  const slots = new HashSlots(2, 1, 10);
  expect(await slots.enter()).toBe(true);
  expect(await slots.enter()).toBe(true);
  const waiting = slots.enter();
  expect(await slots.enter()).toBe(false);
  slots.leave();
  expect(await waiting).toBe(true);
  expect(await slots.enter()).toBe(false);
  slots.leave();
  slots.leave();
});
