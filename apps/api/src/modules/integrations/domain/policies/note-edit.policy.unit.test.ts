import { expect, test } from "bun:test";
import type { NotebookPage } from "@notebook/document-model";
import { replaceText } from "./note-edit.policy";

const original = { id: "line", x: 40, y: 64, text: "original", wrap: true } as const;
const page: NotebookPage = {
  id: "page",
  title: "Draft",
  pdfPageIndex: 1,
  texts: [original],
  strokes: [],
};

test("an invalid edit leaves the revision intact when a later block is missing", () => {
  const edited = replaceText(page, [
    { blockId: "line", text: "replace" },
    { blockId: "missing", text: "unused" },
  ]);
  expect(edited).toBeNull();
  expect(page.texts[0]?.text).toBe("original");
});

test("repeated block edits use the last replacement and preserve layout and PDF metadata", () => {
  expect(
    replaceText(page, [
      { blockId: "line", text: "first" },
      { blockId: "line", text: "final" },
    ]),
  ).toEqual({
    ...page,
    texts: [{ ...original, text: "final" }],
  });
  expect(page.texts[0]?.text).toBe("original");
});
