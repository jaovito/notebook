import { expect, test } from "bun:test";
import { createDocument, createPage, type InkStroke } from "@notebook/document-model";
import { packSnapshot, unpackSnapshot } from "./snapshot";

function stroke(id: string): InkStroke {
  return {
    id,
    tool: "pen",
    width: 2,
    color: "#123",
    points: [{ x: 1, y: 2, pressure: 0.5 }],
  };
}

test("worker messages reuse confirmed samples while preserving appended, erased and reordered ink", () => {
  const a = stroke("a");
  const b = stroke("b");
  const page = { ...createPage("Ink"), strokes: [a, b] };
  const untouched = createPage("Other");
  const first = { ...createDocument("Notes", "Study"), pages: [page, untouched] };
  const remote = unpackSnapshot(structuredClone(packSnapshot(first)));
  const c = stroke("c");
  const next = { ...first, pages: [{ ...page, strokes: [a, b, c] }, untouched] };
  const packed = packSnapshot(next, first);
  expect(packed.pages).toEqual([{ ...page, strokes: [0, 1, c] }, 1]);
  const received = unpackSnapshot(structuredClone(packed), remote);
  expect(received).toEqual(next);
  expect(received.pages[1]).toBe(remote.pages[1]);
  expect(received.pages[0]?.strokes[0]).toBe(remote.pages[0]?.strokes[0]);
  const erased = { ...next, pages: [{ ...page, strokes: [c, a] }] };
  expect(unpackSnapshot(structuredClone(packSnapshot(erased, next)), received)).toEqual(
    erased,
  );
  const other = createDocument("New notes", "Study");
  expect(unpackSnapshot(structuredClone(packSnapshot(other, erased)))).toEqual(other);
});
