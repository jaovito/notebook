import { expect, test } from "bun:test";
import { pageLayout } from "@notebook/document-model/render";

test("sheet corners map to original PDF coordinates across all crop rotations", () => {
  // A 200 x 300 crop with a non-zero origin in PDF user space.
  const rotations = [
    {
      width: 200,
      height: 300,
      transform: [1, 0, 0, -1, -30, 340],
      from: [30, 340],
      to: [230, 40],
    },
    {
      width: 300,
      height: 200,
      transform: [0, 1, 1, 0, -40, -30],
      from: [30, 40],
      to: [230, 340],
    },
    {
      width: 200,
      height: 300,
      transform: [-1, 0, 0, 1, 230, -40],
      from: [230, 40],
      to: [30, 340],
    },
    {
      width: 300,
      height: 200,
      transform: [0, -1, -1, 0, 340, 230],
      from: [230, 340],
      to: [30, 40],
    },
  ];
  for (const rotation of rotations) {
    const {
      width,
      height,
      matrix: [a, b, c, d, e, f],
    } = pageLayout(rotation);
    expect([e, f]).toEqual(rotation.from);
    expect(a * width + c * height + e).toBeCloseTo(rotation.to[0] ?? NaN);
    expect(b * width + d * height + f).toBeCloseTo(rotation.to[1] ?? NaN);
  }
});

test("extreme page ratios and singular transforms are rejected before rendering", () => {
  expect(() =>
    pageLayout({ width: 200000, height: 1, transform: [1, 0, 0, -1, 0, 1] }),
  ).toThrow("page size");
  expect(() =>
    pageLayout({ width: 100, height: 75, transform: [1, 0, 0, -1, Infinity, 75] }),
  ).toThrow("transform");
  expect(() =>
    pageLayout({ width: 300, height: 200, transform: [1, 1, 1, 1, 0, 0] }),
  ).toThrow("transform");
});
