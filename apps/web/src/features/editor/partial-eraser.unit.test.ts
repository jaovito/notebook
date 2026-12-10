import { expect, test } from "bun:test";
import { createCanvas } from "@napi-rs/canvas";
import { pageSchema } from "@notebook/document-model";
import type { InkStroke, NotebookPage } from "@shared/notebook";
import { applyEdit, eraseAt } from "./edits";
import type { Position } from "./geometry";
import { InkLayer } from "./ink-layer";

const mark: InkStroke = {
  id: "highlight",
  tool: "highlighter",
  color: "#ffee33",
  width: 18,
  points: [
    { x: 10, y: 30, pressure: 0, time: 0, tiltX: 20 },
    { x: 100, y: 30, pressure: 1, time: 100, tiltX: -20 },
  ],
};

function notebook(strokes: InkStroke[]): NotebookPage {
  return { id: "page", title: "Page", strokes, texts: [] };
}

function cut(page: NotebookPage, path: Position[]) {
  const edit = eraseAt(page.strokes, path, "partial");
  if (!edit) {
    throw new Error("Expected the eraser to intersect the drawing.");
  }
  return { edit, next: applyEdit(page, edit) };
}

function render(strokes: InkStroke[]) {
  const size = { width: 120, height: 80 };
  const context = createCanvas(size.width, size.height).getContext("2d");
  const layer = new InkLayer(context, size);
  layer.show(strokes);

  return {
    layer,
    alpha: (x: number, y: number) => context.getImageData(x, y, 1, 1).data[3],
  };
}

test("sparse sweeps erase a local hole, preserve stroke data and survive save and undo", () => {
  const untouched = { ...mark, id: "other", points: [{ x: 0, y: 90, pressure: 0.5 }] };
  const smooth = { ...mark, smoothing: { version: 1, amount: 1 } } as const;
  const page = notebook([smooth, untouched]);
  const path = [
    { x: 50, y: 0 },
    { x: 50, y: 74 },
  ];

  const { edit, next } = cut(page, path);
  const [erased, other] = next.strokes;
  expect(other).toBe(untouched);
  expect(erased?.id).toBe(smooth.id);
  expect(erased?.points).toBe(smooth.points);
  expect(erased?.smoothing).toBe(smooth.smoothing);
  const saved = pageSchema.parse(JSON.parse(JSON.stringify(next)));
  const { alpha } = render(saved.strokes);
  expect(alpha(30, 30)).toBeGreaterThan(0);
  expect(alpha(50, 30)).toBe(0);
  expect(alpha(80, 30)).toBeGreaterThan(0);
  expect(eraseAt(saved.strokes, path, "partial")).toBeUndefined();
  expect(eraseAt(saved.strokes, [{ x: 50, y: 30 }], "stroke")).toBeUndefined();
  const extra = { ...untouched, id: "added-later" };
  const undo = applyEdit({ ...next, strokes: [...next.strokes, extra] }, edit, true);
  expect(undo.strokes).toEqual([smooth, untouched, extra]);
  expect(applyEdit(undo, edit).strokes).toEqual([...next.strokes, extra]);
});

test("an eraser grazing the side of a wide highlight only removes the pixels under the nib", () => {
  const path = [
    { x: -1000, y: 43 },
    { x: 1000, y: 43 },
  ];

  const { next } = cut(notebook([mark]), path);
  const { alpha } = render(next.strokes);
  expect(alpha(50, 25)).toBeGreaterThan(0);
  expect(alpha(50, 31)).toBeGreaterThan(0);
  expect(alpha(50, 37)).toBe(0);
  const stored = next.strokes[0]?.erasures?.[0]?.points;
  expect(stored?.[0]?.x).toBeGreaterThan(-15);
  expect(stored?.at(-1)?.x).toBeLessThan(125);
});

test("a light graze nicks the edge of a dot, while full nib coverage removes the object", () => {
  const dot = { ...mark, points: [{ x: 40, y: 30, pressure: 1 }] };
  const { next } = cut(notebook([dot]), [{ x: 53, y: 30 }]);
  const { alpha } = render(next.strokes);
  expect(alpha(33, 30)).toBeGreaterThan(0);
  expect(alpha(41, 30)).toBeGreaterThan(0);
  expect(alpha(47, 30)).toBe(0);
  expect(cut(notebook([dot]), [{ x: 40, y: 30 }]).next.strokes).toHaveLength(0);
});

test("an eraser zigzag keeps separate cutouts and strokes above the erasure", () => {
  const page = notebook([mark]);
  const { edit, next } = cut(page, [
    { x: 25, y: 0 },
    { x: 25, y: 68 },
    { x: 75, y: 68 },
    { x: 75, y: 0 },
  ]);

  const { alpha } = render(next.strokes);
  expect(alpha(25, 30)).toBe(0);
  expect(alpha(75, 30)).toBe(0);
  expect(alpha(50, 30)).toBeGreaterThan(0);
  expect(applyEdit(next, edit, true)).toEqual(page);
  const above = { ...mark, id: "later", tool: "pen" as const };
  expect(render([...next.strokes, above]).alpha(25, 30)).toBe(255);
});

test("a cancelled eraser drag restores the committed ink and leaves other pixels untouched", () => {
  const { layer, alpha } = render([mark]);
  const baseline = alpha(50, 30);
  expect(baseline).toBeGreaterThan(0);
  layer.previewErase([
    { x: 50, y: 0 },
    { x: 50, y: 60 },
  ]);
  expect(alpha(50, 30)).toBe(0);
  expect(alpha(10, 30)).toBe(baseline);
  layer.endErasePreview();
  expect(alpha(50, 30)).toBe(baseline);
});
