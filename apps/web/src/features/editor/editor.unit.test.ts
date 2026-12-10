import { expect, test } from "bun:test";
import {
  defaultPenColor,
  displayStroke,
  type InkStroke,
  type NotebookPage,
} from "@shared/notebook";
import { applyEdit, eraseAt } from "./edits";
import {
  distanceToSegment,
  fitView,
  frameView,
  insidePage,
  toPage,
  zoomView,
} from "./geometry";
import { confirmedSamples } from "./surface";

const page: NotebookPage = { id: "page", title: "Test", strokes: [], texts: [] };
const stroke: InkStroke = {
  id: "first",
  tool: "pen",
  color: "#123456",
  width: 3,
  points: [
    { x: 10, y: 20, pressure: 0.5 },
    { x: 180, y: 20, pressure: 0.7 },
  ],
};

test("undo removes only the authored operation and redo preserves intervening work", () => {
  const draw = { kind: "draw", stroke } as const;
  const drawn = applyEdit(page, draw);
  const extra = { ...stroke, id: "foreign" };
  const changed = { ...drawn, strokes: [...drawn.strokes, extra] };
  const undone = applyEdit(changed, draw, true);
  expect(undone.strokes).toEqual([extra]);
  expect(applyEdit(undone, draw).strokes).toEqual([extra, stroke]);
  expect(page.strokes).toHaveLength(0);
});

test("stroke eraser hits between recorded points and restores original stacking order", () => {
  const second = { ...stroke, id: "dot", points: [{ x: 200, y: 200, pressure: 1 }] };
  const drawn = { ...page, strokes: [stroke, second] };
  const edit = eraseAt(drawn.strokes, [{ x: 90, y: 22 }]);
  expect(edit?.kind).toBe("erase");
  expect(
    eraseAt(drawn.strokes, [
      { x: 90, y: 0 },
      { x: 90, y: 60 },
    ]),
  ).toEqual(edit);
  if (!edit) {
    throw new Error("A hit must erase the intersecting stroke.");
  }
  expect(applyEdit(drawn, edit).strokes).toEqual([second]);
  expect(applyEdit(applyEdit(drawn, edit), edit, true)).toEqual(drawn);
  expect(eraseAt(drawn.strokes, [{ x: 90, y: 44 }])).toBeUndefined();
  expect(distanceToSegment({ x: 3, y: 4 }, { x: 0, y: 0 }, { x: 0, y: 0 })).toBe(5);
});

test("rotation maps displayed corners to canonical page space", () => {
  const origin = { x: 10, y: 12, scale: 0.5 };
  expect(toPage({ x: 522, y: 12 }, { ...origin, quarterTurns: 1 })).toEqual({
    x: 0,
    y: 0,
  });
  expect(toPage({ x: 394, y: 524 }, { ...origin, quarterTurns: 2 })).toEqual({
    x: 0,
    y: 0,
  });
  expect(toPage({ x: 10, y: 396 }, { ...origin, quarterTurns: 3 })).toEqual({
    x: 0,
    y: 0,
  });
  expect(insidePage({ x: 768, y: 1024 })).toBe(true);
  expect(insidePage({ x: 768.1, y: 0 })).toBe(false);
});

test("zoom retains the page point under a pinch and pan retains visible paper", () => {
  const size = { width: 700, height: 500 };
  const view = fitView(size);
  const anchor = { x: 290, y: 220 };
  const zoomed = zoomView(view, size, anchor, anchor, 1.75);
  expect(toPage(anchor, zoomed).x).toBeCloseTo(toPage(anchor, view).x);
  expect(toPage(anchor, zoomed).y).toBeCloseTo(toPage(anchor, view).y);
  const moved = frameView({ ...zoomed, x: -1e6, y: 1e6 }, size);
  expect(moved.x + 768 * moved.scale).toBeGreaterThan(600);
  expect(moved.y).toBeLessThan(40);
});

test("confirmed coalesced samples do not duplicate the parent or include predictions", () => {
  const actual = [{ pressure: 0.25 }, { pressure: 0.6 }];
  const event = {
    getCoalescedEvents: () => actual,
    getPredictedEvents: () => {
      throw new Error("Prediction must not be persisted.");
    },
  } as unknown as PointerEvent;
  expect<unknown>(confirmedSamples(event)).toBe(actual);
  const single = {
    pressure: 0.4,
    getCoalescedEvents: () => [],
  } as unknown as PointerEvent;
  expect(confirmedSamples(single)).toEqual([single]);
});

test("the note display maps only the built-in pen and keeps the document unchanged", () => {
  const pen = { ...stroke, color: defaultPenColor };
  const highlighter = { ...pen, tool: "highlighter" } as const;
  const displayColor = "#f5f5f7";
  expect(displayStroke(pen, displayColor)).toEqual({ ...pen, color: displayColor });
  expect(pen.color).toBe(defaultPenColor);
  expect(displayStroke(stroke, displayColor)).toBe(stroke);
  expect(displayStroke(highlighter, displayColor)).toBe(highlighter);
  expect(displayStroke(pen)).toBe(pen);
});
