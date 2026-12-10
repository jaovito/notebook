import { expect, type Locator, test } from "@playwright/test";

type Point = [x: number, y: number];
type Contact = "pointerdown" | "pointermove" | "pointerup" | "pointercancel";

const square: Point[] = [
  [180, 140],
  [202, 136],
  [230, 149],
  [255, 137],
  [280, 140],
  [277, 162],
  [282, 190],
  [278, 213],
  [280, 240],
  [255, 237],
  [231, 242],
  [206, 237],
  [180, 240],
  [183, 214],
  [178, 190],
  [184, 163],
  [180, 140],
];

const triangle: Point[] = [
  [230, 130],
  [258, 184],
  [292, 240],
  [258, 233],
  [228, 250],
  [194, 245],
  [166, 240],
  [190, 205],
  [210, 166],
];

const circle: Point[] = Array.from({ length: 29 }, (_, index) => {
  const angle = (index * Math.PI) / 16;
  const radius = index === 8 ? 42 : 60 + (index % 3) - 1;
  return [230 + Math.cos(angle) * radius, 200 + Math.sin(angle) * radius];
});

function sendPoints(
  canvas: Locator,
  points: Point[],
  firstEvent: Contact,
  pointerType: "pen" | "touch" = "pen",
) {
  return canvas.evaluate(
    (element, input) => {
      const rect = element.getBoundingClientRect();
      for (const [index, [x, y]] of input.points.entries()) {
        const type = index === 0 ? input.firstEvent : "pointermove";
        const inContact = type === "pointerdown" || type === "pointermove";
        element.dispatchEvent(
          new PointerEvent(type, {
            bubbles: true,
            cancelable: true,
            pointerId: 42,
            pointerType: input.pointerType,
            isPrimary: true,
            button: 0,
            buttons: inContact ? 1 : 0,
            pressure: inContact ? 0.7 : 0,
            clientX: rect.x + (x / 768) * rect.width,
            clientY: rect.y + (y / 1024) * rect.height,
          }),
        );
      }
    },
    { points, firstEvent, pointerType },
  );
}

// Sample a small neighborhood to tolerate subpixel coordinates and browser antialiasing.
function hasInk(layer: Locator, points: Point[], radius = 3) {
  return layer.evaluate(
    (element, input) => {
      const canvas = element as HTMLCanvasElement;
      const context = canvas.getContext("2d");
      if (!context) {
        throw new Error("Expected an ink canvas.");
      }
      const scale = canvas.width / 768;
      return input.points.map(([x, y]) => {
        const size = Math.ceil((input.radius * 2 + 1) * scale);
        const pixels = context.getImageData(
          Math.floor((x - input.radius) * scale),
          Math.floor((y - input.radius) * scale),
          size,
          size,
        ).data;
        return pixels.some((alpha, index) => index % 4 === 3 && alpha >= 80);
      });
    },
    { points, radius },
  );
}

const correctedTop: Point = [230, 137];
const freehandDip: Point = [230, 149];
const largerTop: Point = [230, 110];
const rotatedEdge: Point = [285, 135];

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Open practice page" }).click();
  await page.getByLabel("Smoothing").selectOption({ label: "Off" });
});

test("holding a crooked square fits its edges and dragging resizes and rotates the same stroke", async ({
  page,
}) => {
  const ink = page.getByTestId("ink-canvas");
  const live = page.locator("canvas.nb-live");
  await page.clock.install();
  await sendPoints(ink, square, "pointerdown");
  await page.clock.fastForward(1200);
  await expect
    .poll(() => hasInk(live, [correctedTop, freehandDip]))
    .toEqual([true, false]);
  await expect(ink).toHaveAttribute("data-stroke-count", "0");

  await sendPoints(ink, [[155, 115]], "pointermove");
  await expect.poll(() => hasInk(live, [largerTop, correctedTop])).toEqual([true, false]);
  await sendPoints(ink, [[230, 85]], "pointermove");
  await expect.poll(() => hasInk(live, [rotatedEdge, largerTop])).toEqual([true, false]);
  await sendPoints(ink, [[230, 85]], "pointerup");
  await expect(ink).toHaveAttribute("data-stroke-count", "1");
  await expect.poll(() => hasInk(ink, [rotatedEdge, freehandDip])).toEqual([true, false]);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect.poll(() => hasInk(ink, [rotatedEdge])).toEqual([false]);
  await page.getByRole("button", { name: "Redo", exact: true }).click();
  await expect.poll(() => hasInk(ink, [rotatedEdge])).toEqual([true]);
});

test("an imperfect closure and Pencil drift still snap the square in Navigate", async ({
  page,
}) => {
  const ink = page.getByTestId("ink-canvas");
  const live = page.locator("canvas.nb-live");
  await page.getByLabel("Smoothing").selectOption({ label: "Strong" });
  await page.getByRole("button", { name: /touch locked.*navigate/i }).press("Enter");
  await expect(page.getByText("Drag to pan. Pinch to zoom.")).toBeVisible();
  await page.clock.install();
  await sendPoints(ink, [...square.slice(0, -2), [181, 180]], "pointerdown");
  await page.clock.fastForward(450);
  const bounds = await ink.boundingBox();
  if (!bounds) {
    throw new Error("Expected a visible ink canvas.");
  }
  const drift: Point = [181 + (9 * 768) / bounds.width, 180];
  await sendPoints(ink, [drift], "pointermove");
  await page.clock.fastForward(350);
  await expect
    .poll(() =>
      hasInk(live, [
        [230, 137],
        [180, 169],
      ]),
    )
    .toEqual([true, true]);
  await sendPoints(ink, [[drift[0] + 15, drift[1] + 12]], "pointerup");
  await expect(ink).toHaveAttribute("data-stroke-count", "1");
  await expect.poll(() => hasInk(ink, [[180, 155]])).toEqual([true]);
});

for (const { name, path, corrected, rough } of [
  { name: "circle", path: circle, corrected: [230, 260], rough: [230, 242] },
  { name: "triangle", path: triangle, corrected: [228, 240], rough: [228, 250] },
] satisfies { name: string; path: Point[]; corrected: Point; rough: Point }[]) {
  test(`holding a rough ${name} closes and corrects the outline`, async ({ page }) => {
    const ink = page.getByTestId("ink-canvas");
    const live = page.locator("canvas.nb-live");
    await page.clock.install();
    await sendPoints(ink, path, "pointerdown");
    await expect.poll(() => hasInk(live, [corrected, rough])).toEqual([false, true]);
    await page.clock.fastForward(800);
    await expect.poll(() => hasInk(live, [corrected, rough])).toEqual([true, false]);
    await sendPoints(ink, path.slice(-1), "pointerup");
    await expect(ink).toHaveAttribute("data-stroke-count", "1");
    await expect.poll(() => hasInk(ink, [corrected, rough])).toEqual([true, false]);
  });
}

test("repeated Pencil tremor does not reset a hold or distort the triangle fit", async ({
  page,
}) => {
  await page.setViewportSize({ width: 820, height: 1180 });
  await page.getByLabel("Smoothing").selectOption({ label: "Medium" });
  const ink = page.getByTestId("ink-canvas");
  const live = page.locator("canvas.nb-live");
  const bounds = await ink.boundingBox();
  if (!bounds) {
    throw new Error("Expected a visible ink canvas.");
  }
  const outline: Point[] = [
    [205, 450],
    [221, 400],
    [258, 299],
    [290, 196],
    [307, 129],
    [316, 120],
    [327, 165],
    [342, 230],
    [371, 297],
    [393, 342],
    [411, 396],
    [416, 443],
    [411, 461],
    [395, 470],
    [372, 477],
    [307, 470],
    [254, 459],
    [205, 453],
  ];

  const start = Date.now();
  await page.clock.install({ time: start });
  await page.clock.pauseAt(start + 1000);
  await sendPoints(ink, outline, "pointerdown");
  await page.clock.runFor(20);
  const corrected: Point = [365, 453];
  const bowed: Point = [365, 475];
  await expect.poll(() => hasInk(live, [corrected, bowed])).toEqual([false, true]);

  for (let index = 0; index < 12; index++) {
    await page.clock.runFor(50);
    const drift = ((index % 2 === 0 ? 15 : -15) * 768) / bounds.width;
    await sendPoints(ink, [[205 + drift, 453]], "pointermove");
  }
  await page.clock.runFor(200);
  await expect.poll(() => hasInk(live, [corrected, bowed])).toEqual([true, false]);
  await sendPoints(ink, [[205, 453]], "pointerup");
  await expect(ink).toHaveAttribute("data-stroke-count", "1");
  await expect.poll(() => hasInk(ink, [corrected, bowed])).toEqual([true, false]);
});

test.describe("shape correction on a touch screen", () => {
  test.use({ viewport: { width: 820, height: 1180 }, hasTouch: true, isMobile: true });

  test("Correct shape straightens a lifted pen stroke and supports undo and redo", async ({
    page,
  }) => {
    const ink = page.getByTestId("ink-canvas");
    await page.clock.install();
    await sendPoints(ink, triangle, "pointerdown");
    await sendPoints(ink, triangle.slice(-1), "pointerup");
    await expect(ink).toHaveAttribute("data-stroke-count", "1");
    const corrected: Point = [228, 240];
    const bowed: Point = [228, 250];
    await expect.poll(() => hasInk(ink, [corrected, bowed])).toEqual([false, true]);

    await page.getByRole("button", { name: /touch locked.*navigate/i }).tap();
    await page.getByRole("button", { name: "Correct shape", exact: true }).tap();
    await expect(ink).toHaveAttribute("data-stroke-count", "1");
    await expect.poll(() => hasInk(ink, [corrected, bowed])).toEqual([true, false]);
    await page.getByRole("button", { name: "Undo", exact: true }).click();
    await expect.poll(() => hasInk(ink, [corrected, bowed])).toEqual([false, true]);
    await page.getByRole("button", { name: "Redo", exact: true }).click();
    await expect.poll(() => hasInk(ink, [corrected, bowed])).toEqual([true, false]);
  });

  test("Correct shape recognizes a rounded square with Pencil drift at the closure", async ({
    page,
  }) => {
    const ink = page.getByTestId("ink-canvas");
    await page.getByLabel("Smoothing").selectOption({ label: "Medium" });
    const zoom = page.getByRole("button", { name: "Zoom in", exact: true });
    for (let step = 0; step < 5; step++) {
      await zoom.click();
    }
    await expect(page.getByRole("button", { name: "Fit page width" })).toHaveText("300%");
    await page.clock.install();

    const outline: Point[] = [
      [20, 117],
      [23, 103],
      [22, 94],
      [19, 84],
      [19, 76],
      [22, 62],
      [24, 46],
      [27, 28],
      [29, 13],
      [33, 12],
      [53, 17],
      [69, 20],
      [87, 20],
      [104, 21],
      [114, 24],
      [120, 31],
      [122, 42],
      [122, 58],
      [123, 76],
      [121, 93],
      [118, 108],
      [114, 118],
      [107, 120],
      [92, 120],
      [72, 119],
      [52, 117],
      [37, 117],
      [25, 115],
      [19, 116],
      [23, 117],
    ];

    const closure = Array.from(
      { length: 56 },
      (_, index): Point => (index % 2 ? [24, 117] : [18, 115]),
    );

    const stroke = [...outline, ...closure].map(([x, y]): Point => [312 + x, 440 + y]);

    await sendPoints(ink, stroke, "pointerdown");
    await sendPoints(ink, stroke.slice(-1), "pointerup");
    await expect(ink).toHaveAttribute("data-stroke-count", "1");
    const corner: Point = [435, 458];
    await expect.poll(() => hasInk(ink, [corner], 5)).toEqual([false]);

    await page.getByRole("button", { name: /touch locked.*navigate/i }).tap();
    await page.getByRole("button", { name: "Correct shape", exact: true }).tap();
    await expect(page.getByText("No shape found", { exact: false })).toHaveCount(0);
    await expect(ink).toHaveAttribute("data-stroke-count", "1");
    await expect.poll(() => hasInk(ink, [corner], 5)).toEqual([true]);

    await page.getByRole("button", { name: "Undo", exact: true }).click();
    await expect.poll(() => hasInk(ink, [corner], 5)).toEqual([false]);
  });
});

test("Shapes keeps the starting corner fixed when a rectangle crosses quadrants", async ({
  page,
}) => {
  const ink = page.getByTestId("ink-canvas");
  const live = page.locator("canvas.nb-live");
  await page.getByRole("button", { name: "Shapes", exact: true }).click();
  await page.getByRole("button", { name: "Rectangle", exact: true }).click();
  const anchor: Point = [300, 350];
  const corners: Point[] = [
    [420, 430],
    [180, 430],
    [180, 270],
    [420, 270],
  ];

  await sendPoints(ink, [anchor], "pointerdown");
  let previous: Point = [240, 310];
  for (const corner of corners) {
    await sendPoints(ink, [corner], "pointermove");

    const [x, y] = corner;
    const edges: Point[] = [anchor, corner, [anchor[0], y], [x, anchor[1]], previous];
    await expect.poll(() => hasInk(live, edges)).toEqual([true, true, true, true, false]);
    previous = corner;
  }

  await expect(ink).toHaveAttribute("data-stroke-count", "0");
  await sendPoints(ink, [[420, 270]], "pointerup");
  await expect(ink).toHaveAttribute("data-stroke-count", "1");
  await expect.poll(() => hasInk(ink, [anchor, [420, 270]])).toEqual([true, true]);
});

test("Shapes uses the starting corner for the square, circle and triangle bounds", async ({
  page,
}) => {
  const ink = page.getByTestId("ink-canvas");
  const live = page.locator("canvas.nb-live");
  await page.getByRole("button", { name: "Shapes", exact: true }).click();
  const anchor: Point = [300, 350];
  const target: Point = [400, 410];
  const shapes: [name: string, edges: Point[], outside: Point][] = [
    ["Square", [anchor, [400, 450]], [400, 460]],
    [
      "Circle",
      [
        [300, 400],
        [350, 350],
        [400, 400],
        [350, 450],
      ],
      [350, 300],
    ],
    [
      "Triangle",
      [
        [350, 350],
        [300, 410],
        [400, 410],
      ],
      [350, 330],
    ],
  ];

  for (const [name, edges, outside] of shapes) {
    await page.getByRole("button", { name, exact: true }).click();
    await sendPoints(ink, [anchor, target], "pointerdown");
    await expect
      .poll(() => hasInk(live, [...edges, outside]))
      .toEqual([...edges.map(() => true), false]);
    await expect(ink).toHaveAttribute("data-stroke-count", "0");
    await sendPoints(ink, [target], "pointerup");
    await expect(ink).toHaveAttribute("data-stroke-count", "1");
    await expect.poll(() => hasInk(ink, edges)).toEqual(edges.map(() => true));
    await page.getByRole("button", { name: "Undo", exact: true }).click();
  }
});

test("the arrow has a fixed tail, a thin shaft and an open point in the drag direction", async ({
  page,
}) => {
  const ink = page.getByTestId("ink-canvas");
  const live = page.locator("canvas.nb-live");
  await page.getByRole("button", { name: "Shapes", exact: true }).click();
  await page.getByRole("button", { name: "Arrow", exact: true }).click();
  const anchor: Point = [300, 350];
  await sendPoints(ink, [anchor, [400, 350]], "pointerdown");
  await expect
    .poll(() =>
      hasInk(live, [
        anchor,
        [350, 350],
        [400, 350],
        [390, 344],
        [390, 356],
        [350, 365],
        [260, 350],
      ]),
    )
    .toEqual([true, true, true, true, true, false, false]);

  const vertical: Point[] = [anchor, [300, 420], [300, 490], [306, 480], [294, 480]];
  await sendPoints(ink, [[300, 490]], "pointermove");
  await expect
    .poll(() => hasInk(live, [...vertical, [400, 350]]))
    .toEqual([true, true, true, true, true, false]);
  await expect(ink).toHaveAttribute("data-stroke-count", "0");
  await sendPoints(ink, [[300, 490]], "pointerup");
  await expect(ink).toHaveAttribute("data-stroke-count", "1");
  await expect.poll(() => hasInk(ink, vertical)).toEqual([true, true, true, true, true]);
});

test("a mouse drag can constrain a rectangle with Shift", async ({ page }) => {
  const ink = page.getByTestId("ink-canvas");
  const live = page.locator("canvas.nb-live");
  await page.getByRole("button", { name: "Shapes", exact: true }).click();
  await page.getByRole("button", { name: "Rectangle", exact: true }).click();
  const paperPoints: Point[] = [
    [280, 210],
    [400, 290],
  ];

  const [start, end] = await ink.evaluate((element, points) => {
    const rect = element.getBoundingClientRect();
    return points.map(([x, y]) => ({
      x: rect.x + (x * rect.width) / 768,
      y: rect.y + (y * rect.height) / 1024,
    }));
  }, paperPoints);

  if (!start || !end) {
    throw new Error("Expected a mouse drag with a start and end point.");
  }

  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(end.x, end.y, { steps: 5 });
  await expect.poll(() => hasInk(live, paperPoints)).toEqual([true, true]);

  await page.keyboard.down("Shift");
  await page.mouse.move(end.x, end.y + 1);
  const squareCorner: Point = [400, 330];
  const rectangleEdge: Point = [340, 290];
  await expect
    .poll(() => hasInk(live, [squareCorner, rectangleEdge]))
    .toEqual([true, false]);
  await page.mouse.up();
  await page.keyboard.up("Shift");
  await expect(ink).toHaveAttribute("data-stroke-count", "1");
  await expect
    .poll(() => hasInk(ink, [[280, 210], squareCorner, rectangleEdge]))
    .toEqual([true, true, false]);
});

test("pen and eraser sizes change the painted width and swept area", async ({ page }) => {
  const ink = page.getByTestId("ink-canvas");
  const pen = page.getByRole("group", { name: "Pen size" });
  await pen.getByRole("button", { name: "Fine", exact: true }).click();
  await sendPoints(
    ink,
    [
      [150, 205],
      [320, 205],
    ],
    "pointerdown",
  );
  await sendPoints(ink, [[320, 205]], "pointerup");
  await pen.getByRole("button", { name: "Extra broad", exact: true }).click();
  await sendPoints(
    ink,
    [
      [150, 255],
      [320, 255],
    ],
    "pointerdown",
  );
  await sendPoints(ink, [[320, 255]], "pointerup");
  await expect
    .poll(() =>
      hasInk(
        ink,
        [
          [235, 207],
          [235, 257],
        ],
        0,
      ),
    )
    .toEqual([false, true]);

  await page.getByRole("button", { name: "Eraser", exact: true }).click();
  const eraser = page.getByRole("group", { name: "Eraser size" });
  await eraser.getByRole("button", { name: "Small", exact: true }).click();
  await sendPoints(ink, [[200, 255]], "pointerdown");
  await sendPoints(ink, [[200, 255]], "pointerup");
  await expect
    .poll(() =>
      hasInk(
        ink,
        [
          [200, 255],
          [215, 255],
        ],
        0,
      ),
    )
    .toEqual([false, true]);
  await eraser.getByRole("button", { name: "Extra large", exact: true }).click();
  await sendPoints(ink, [[200, 255]], "pointerdown");
  await sendPoints(ink, [[200, 255]], "pointerup");
  await expect
    .poll(() =>
      hasInk(
        ink,
        [
          [200, 255],
          [215, 255],
        ],
        0,
      ),
    )
    .toEqual([false, false]);
});

test("a short pause leaves freehand intact and an interrupted shape keeps its original ink", async ({
  page,
}) => {
  const ink = page.getByTestId("ink-canvas");
  const live = page.locator("canvas.nb-live");
  await page.clock.install();
  await sendPoints(ink, square, "pointerdown");
  await page.clock.fastForward(200);
  await sendPoints(ink, [[180, 140]], "pointerup");
  await page.clock.fastForward(1200);
  await expect
    .poll(() => hasInk(ink, [freehandDip, correctedTop]))
    .toEqual([true, false]);
  await page.getByRole("button", { name: "Undo", exact: true }).click();

  await sendPoints(ink, square, "pointerdown");
  await page.clock.fastForward(1200);
  await expect
    .poll(() => hasInk(live, [correctedTop, freehandDip]))
    .toEqual([true, false]);
  await sendPoints(ink, [[180, 140]], "pointercancel");
  await expect(ink).toHaveAttribute("data-stroke-count", "1");
  await expect
    .poll(() => hasInk(ink, [freehandDip, correctedTop]))
    .toEqual([true, false]);
});

test("fingers and the highlighter do not activate shape recognition", async ({
  page,
}) => {
  const ink = page.getByTestId("ink-canvas");
  await page.clock.install();
  await sendPoints(ink, square, "pointerdown", "touch");
  await page.clock.fastForward(1200);
  await sendPoints(ink, [[180, 140]], "pointerup", "touch");
  await expect(ink).toHaveAttribute("data-stroke-count", "0");

  await page.getByRole("button", { name: "Highlighter", exact: true }).click();
  await sendPoints(ink, square, "pointerdown");
  await page.clock.fastForward(1200);
  await sendPoints(ink, [[180, 140]], "pointerup");
  await expect(ink).toHaveAttribute("data-stroke-count", "1");
  // This point is inside the 18-unit marker at the original dip, below the fitted square.
  await expect.poll(() => hasInk(ink, [[230, 155]], 1)).toEqual([true]);
});

test("a pause in handwriting preserves every turn and allows the next freehand segment", async ({
  page,
}) => {
  const ink = page.getByTestId("ink-canvas");
  await page.clock.install();
  await sendPoints(
    ink,
    [
      [140, 150],
      [145, 130],
      [151, 153],
      [158, 133],
      [163, 155],
      [171, 131],
      [177, 154],
    ],
    "pointerdown",
  );
  await page.clock.fastForward(1200);
  await sendPoints(ink, [[196, 159]], "pointermove");
  await sendPoints(ink, [[196, 159]], "pointerup");
  await expect(ink).toHaveAttribute("data-stroke-count", "1");
  await expect
    .poll(() =>
      hasInk(ink, [
        [145, 130],
        [158, 133],
        [171, 131],
        [194, 159],
      ]),
    )
    .toEqual([true, true, true, true]);
});

test("a toolbar height change at tablet width keeps the page zoom and position", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1024, height: 1000 });
  const ink = page.getByTestId("ink-canvas");
  const zoom = page.getByRole("button", { name: "Zoom in", exact: true });
  await zoom.click();
  await zoom.click();
  const before = await ink.boundingBox();
  if (!before) {
    throw new Error("Expected a visible zoomed page.");
  }
  const toolbar = page.locator(".nb-toolstrip");
  const originalHeight = await toolbar.evaluate((element) => element.clientHeight);
  await page.getByRole("button", { name: "Highlighter", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Highlighter", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect
    .poll(() => toolbar.evaluate((element) => element.clientHeight))
    .toBeLessThan(originalHeight);
  await expect
    .poll(async () => {
      const after = await ink.boundingBox();
      return after && [after.width, after.x, after.y].map(Math.round);
    })
    .toEqual([before.width, before.x, before.y].map(Math.round));
});
