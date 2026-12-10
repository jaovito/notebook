import { expect, test } from "bun:test";
import { recognizeShape, shapePoints } from "./shapes";

function stroke(...coordinates: [number, number][]) {
  return coordinates.map(([x, y]) => ({ x, y, pressure: 0.6 }));
}

test("a rough square snaps to equal perpendicular sides and can rotate or scale before lift", () => {
  const original = stroke(
    [10, 10],
    [57, 14],
    [111, 13],
    [108, 65],
    [114, 107],
    [55, 111],
    [8, 105],
    [11, 45],
    [10, 11],
  );

  const square = recognizeShape(original);
  expect(square?.kind).toBe("square");
  if (!square) {
    throw new Error("Expected a square.");
  }
  const clean = shapePoints(square, square.tip);
  expect(clean).toHaveLength(5);
  expect(clean[0]).toEqual(clean.at(-1));
  const [a, b, c] = clean;
  if (!a || !b || !c) {
    throw new Error("Expected square corners.");
  }
  expect(a.y).toBeCloseTo(b.y, 5);
  expect(b.x).toBeCloseTo(c.x, 5);
  expect(b.x - a.x).toBeCloseTo(c.y - b.y, 5);
  const { x, y } = square.center;
  const transformed = shapePoints(square, {
    x: x - 2 * (square.tip.y - y),
    y: y + 2 * (square.tip.x - x),
  });
  expect(transformed[0]?.x).toBeCloseTo(x - 2 * (a.y - y), 5);
  expect(transformed[0]?.y).toBeCloseTo(y + 2 * (a.x - x), 5);
  expect(original.at(-1)?.x).toBe(10);
});

test("recognition accepts triangles, rectangles drawn from the middle of a side, ellipses and lines", () => {
  expect(recognizeShape(stroke([50, 0], [100, 80], [0, 80], [50, 0]))?.kind).toBe(
    "triangle",
  );
  expect(
    recognizeShape(stroke([80, 0], [132, 0], [132, 60], [0, 60], [0, 0], [80, 0]))?.kind,
  ).toBe("rectangle");
  for (const [ry, kind] of [
    [65, "circle"],
    [30, "ellipse"],
  ] as const) {
    const points = Array.from({ length: 71 }, (_, i) => ({
      x: 90 + 65 * Math.cos((i * Math.PI) / 35),
      y: 100 + ry * Math.sin((i * Math.PI) / 35),
      pressure: 0.5,
    }));
    expect(recognizeShape(points)?.kind).toBe(kind);
  }
  expect(recognizeShape(stroke([0, 0], [30, 13], [63, 23], [91, 34]))?.kind).toBe("line");
});

test("a narrow hand-drawn triangle with rounded corners and a bowed edge snaps", () => {
  const outline = stroke(
    [4, 105],
    [21, 73],
    [47, 38],
    [71, 12],
    [88, 0],
    [94, 6],
    [93, 23],
    [84, 54],
    [78, 86],
    [76, 108],
    [71, 122],
    [60, 109],
    [40, 102],
    [25, 101],
    [7, 111],
    [2, 102],
  );
  expect(recognizeShape(outline)?.vertices).toHaveLength(4);
});

test("handwriting, crossed loops, a pause on a dot and a small letter are left as freehand", () => {
  expect(recognizeShape(stroke([1, 1], [1, 1]))).toBeUndefined();
  expect(recognizeShape(stroke([0, 0], [9, 0], [9, 9], [0, 9], [0, 0]))).toBeUndefined();
  expect(
    recognizeShape(stroke([5, 5], [90, 75], [10, 75], [90, 5], [5, 5])),
  ).toBeUndefined();
  expect(
    recognizeShape(stroke([0, 80], [28, 0], [18, 65], [45, 35], [60, 80], [76, 50])),
  ).toBeUndefined();
});

test("a rounded square with a bowed side and closely spaced Pencil jitter snaps", () => {
  const outline = stroke(
    [4, 110],
    [4, 90],
    [2, 75],
    [5, 58],
    [7, 37],
    [10, 10],
    [12, 4],
    [18, 4],
    [38, 8],
    [64, 9],
    [88, 10],
    [102, 14],
    [108, 20],
    [111, 30],
    [112, 54],
    [112, 74],
    [110, 92],
    [107, 106],
    [103, 112],
    [96, 113],
    [71, 113],
    [47, 112],
    [25, 111],
    [9, 110],
    [3, 112],
    [7, 113],
  );

  const samples = outline.slice(1).flatMap((end, index) => {
    const start = outline[index];
    if (!start) {
      return [];
    }

    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const length = Math.hypot(dx, dy);
    const steps = Math.ceil(length / 0.8);

    return Array.from({ length: steps }, (_, i) => {
      const progress = i / steps;
      const jitter = i % 2 === 0 ? 0 : 1.35;

      return {
        x: start.x + dx * progress - (dy * jitter) / length,
        y: start.y + dy * progress + (dx * jitter) / length,
        pressure: start.pressure,
      };
    });
  });

  const tip = outline.at(-1);
  if (tip) {
    samples.push(tip);
  }

  expect(recognizeShape(samples)?.kind).toBe("square");

  for (let i = 0; i < 30; i++) {
    samples.push(...stroke([1, 111], [8, 112]));
  }

  expect(recognizeShape(samples)?.kind).toBe("square");
});
