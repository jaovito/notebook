import { expect, test } from "bun:test";
import { createDocument, createPage } from "@notebook/document-model";
import { reconcile } from "./merge";

test("independent page objects merge while trash versus offline editing preserves a conflict", () => {
  const base = createDocument("Notes", "Study");
  const page = base.pages[0];
  if (!page) {
    throw new Error("Missing page");
  }
  const local = {
    ...base,
    pages: [{ ...page, texts: [{ id: "a", x: 1, y: 2, text: "first device" }] }],
  };

  const remote = {
    ...base,
    pages: [{ ...page, texts: [{ id: "b", x: 1, y: 3, text: "other device" }] }],
  };
  expect(reconcile(base, local, remote)?.pages[0]?.texts).toHaveLength(2);
  expect(reconcile(base, local, { ...base, trashed: true })).toBeUndefined();
});

test("concurrent removals keep a conflict when neither page would survive", () => {
  const base = createDocument("Notes", "Study");
  base.pages.push(createPage("Page 2"));
  const local = { ...base, pages: base.pages.slice(0, 1) };
  const remote = { ...base, pages: base.pages.slice(1) };

  expect(reconcile(base, local, remote)).toBeUndefined();
});
