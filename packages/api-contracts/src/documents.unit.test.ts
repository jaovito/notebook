import { expect, test } from "bun:test";
import { changeFeed, mutationConflict, revisionQuery } from "./documents";

test("sync clients distinguish an empty head from an invalid conflict or incomplete feed", () => {
  expect(mutationConflict.safeParse({ revision: 0, document: null }).success).toBe(true);
  expect(mutationConflict.safeParse({ error: "idempotency_reuse" }).success).toBe(true);
  expect(mutationConflict.safeParse({ revision: 1, document: null }).success).toBe(false);
  expect(changeFeed.safeParse({ cursor: "0", changes: [] }).success).toBe(false);
});

test("cursor and revision validation use PostgreSQL wire ranges without truncating integers", () => {
  const feed = { changes: [], hasMore: false };
  expect(changeFeed.safeParse({ ...feed, cursor: "9223372036854775807" }).success).toBe(
    true,
  );
  expect(changeFeed.safeParse({ ...feed, cursor: "9223372036854775808" }).success).toBe(
    false,
  );
  expect(changeFeed.safeParse({ ...feed, cursor: "abc" }).success).toBe(false);
  expect(revisionQuery.safeParse("2147483647").data).toBe(2147483647);
  expect(revisionQuery.safeParse("2147483648").success).toBe(false);
  expect(revisionQuery.safeParse("01").success).toBe(false);
});
