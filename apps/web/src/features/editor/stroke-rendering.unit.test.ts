import { expect, test } from "bun:test";
import { createCanvas, Path2D } from "@napi-rs/canvas";
import {
  createDocument,
  documentSchema,
  type InkPoint,
  type InkStroke,
} from "@notebook/document-model";
import {
  paintStroke,
  renderedStroke,
  smoothInkPoint,
} from "@notebook/document-model/render";
import { LiveHighlighter } from "./live-highlighter";
import { inkResolution } from "./paint";

const mark: InkStroke = {
  id: "jitter",
  tool: "pen",
  color: "#234567",
  width: 3,
  points: [],
};

const samples = Array.from({ length: 40 }, (_, i) => ({
  x: i + 0.25,
  y: 15 + (i % 2 === 0 ? -2 : 2),
  pressure: (i + 1) / 40,
  time: i * 5,
  tiltX: 30,
}));

test("stabilization reduces tremor progressively and preserves the original Pencil samples", () => {
  const raw = { ...mark, points: samples };
  expect(renderedStroke(raw)).toBe(raw);
  const light = renderedStroke({ ...raw, smoothing: { version: 1, amount: 0.25 } });
  const strong = renderedStroke({ ...raw, smoothing: { version: 1, amount: 1 } });
  const jitter = (points: InkPoint[]) =>
    points.slice(3, -2).reduce((sum, point) => sum + Math.abs(point.y - 15), 0);
  expect(jitter(strong.points)).toBeLessThan(jitter(light.points));
  expect(jitter(light.points)).toBeLessThan(jitter(samples));
  expect(strong.points[0]).toBe(samples[0]);
  expect(strong.points.at(-1)).toBe(samples.at(-1));
  const live: InkPoint[] = [];
  for (const point of samples) {
    live.push(smoothInkPoint(live.at(-1), point, 1));
  }
  expect(live.slice(0, -1)).toEqual(strong.points.slice(0, -1));
  expect(strong.points.map((p) => [p.pressure, p.time, p.tiltX])).toEqual(
    samples.map((p) => [p.pressure, p.time, p.tiltX]),
  );
  expect(renderedStroke(strong)).toBe(strong);
  const document = createDocument("Handwriting", "Notebook");
  document.pages[0]?.strokes.push({ ...raw, smoothing: { version: 1, amount: 1 } });
  expect(documentSchema.parse(document)).toEqual(document);
});

test("a slow highlighter is composited once per contact, including reversals and pauses", () => {
  const surface = createCanvas(140, 80).getContext("2d");
  const committed = createCanvas(140, 80).getContext("2d");
  const preview = new LiveHighlighter(new Path2D() as unknown as globalThis.Path2D);
  const color = "#edb722";
  const stroke: InkStroke = {
    ...mark,
    tool: "highlighter",
    color,
    width: 16,
    points: [],
  };

  const points = [10, 10, 12, 15, 17, 20, 19, 16, 15, 17, 22, 25, 28, 28, 30];
  for (const [index, x] of points.entries()) {
    stroke.points.push({ x, y: 25, pressure: 0.5 });
    preview.draw(surface as unknown as CanvasRenderingContext2D, stroke, index);
  }
  paintStroke(committed, stroke);
  const alpha = (context: typeof surface, x: number) =>
    context.getImageData(x, 25, 1, 1).data[3];
  for (const x of [10, 15, 17, 19, 20, 28, 30]) {
    expect(alpha(surface, x)).toBe(107);
    expect(alpha(surface, x)).toBe(alpha(committed, x));
  }
  paintStroke(committed, stroke);
  expect(alpha(committed, 19)).toBeGreaterThan(107);
});

test("zoom uses physical pixels up to the per-canvas pixel and side budgets", () => {
  const size = { width: 768, height: 1024 };
  expect(inkResolution(size, 1.5)).toBe(1.5);
  expect(inkResolution(size, 3)).toBe(3);
  const max = inkResolution(size, 9);
  expect(max * size.height).toBeLessThanOrEqual(4096);
  expect(max ** 2 * size.width * size.height).toBeLessThanOrEqual(12 * 1024 * 1024);
});

test("eraser capsules remove only the swept ink and preserve underlying and later marks", () => {
  const context = createCanvas(120, 60).getContext("2d");
  const points = [10, 100].map((x) => ({ x, y: 30, pressure: 0.5 }));
  const erasures = [
    {
      radius: 9,
      points: [
        { x: 28, y: 17 },
        { x: 32, y: 17 },
        { x: 30, y: 17 },
      ],
    },
    { radius: 5, points: [{ x: 58, y: 30 }] },
  ];
  paintStroke(context, { ...mark, points, width: 16, color: "#0000ff" });
  const blue = [0, 0, 255, 255];
  const read = (x: number, y: number) =>
    Array.from(context.getImageData(x, y, 1, 1).data);
  paintStroke(context, {
    ...mark,
    tool: "highlighter",
    width: 18,
    points,
    erasures,
    color: "#ffff00",
  });
  expect(read(30, 23)).toEqual(blue);
  expect(read(30, 30)).toEqual(read(75, 30));
  expect(read(30, 30)).not.toEqual(blue);
  expect(read(58, 30)).toEqual(blue);
  paintStroke(context, {
    ...mark,
    points: [{ x: 30, y: 23, pressure: 0.5 }],
    width: 4,
    color: "#ff0000",
  });
  expect(read(30, 23)).toEqual([255, 0, 0, 255]);
});
