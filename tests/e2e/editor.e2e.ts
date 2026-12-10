import { createCanvas, loadImage } from "@napi-rs/canvas";
import { expect, type Locator, test } from "@playwright/test";

import { download } from "./support/download";

interface Point {
  x: number;
  y: number;
}

async function middleOf(locator: Locator): Promise<Point> {
  const box = await locator.boundingBox();

  if (!box) {
    throw new Error("Expected the writing surface to be visible.");
  }

  return { x: box.x + box.width / 2, y: box.y + Math.min(150, box.height / 2) };
}

function pointer(
  target: Locator,
  type: "pointerdown" | "pointermove" | "pointerup" | "pointercancel",
  pointerType: "touch" | "pen" | "mouse",
  pointerId: number,
  point: Point,
) {
  const active = type === "pointerdown" || type === "pointermove";

  return target.dispatchEvent(type, {
    bubbles: true,
    cancelable: true,
    pointerType,
    pointerId,
    isPrimary: true,
    button: 0,
    buttons: active ? 1 : 0,
    pressure: active ? 0.5 : 0,
    clientX: point.x,
    clientY: point.y,
  });
}

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Open practice page" }).click();
  await expect(page.getByRole("region", { name: "Page editor" })).toBeVisible();
});

test("only pen input creates ink while writing and edits can be undone and redone", async ({
  page,
}) => {
  const canvas = page.getByTestId("ink-canvas");
  const start = await middleOf(canvas);
  const end = { x: start.x + 18, y: start.y + 23 };

  for (const type of ["touch", "mouse"] as const) {
    await pointer(canvas, "pointerdown", type, 2, start);
    await pointer(canvas, "pointermove", type, 2, end);
    await pointer(canvas, "pointerup", type, 2, end);
  }

  await expect(canvas).toHaveAttribute("data-stroke-count", "0");
  await pointer(canvas, "pointerdown", "pen", 7, start);
  await pointer(canvas, "pointermove", "pen", 7, end);
  await pointer(canvas, "pointerup", "pen", 7, end);
  await expect(canvas).toHaveAttribute("data-stroke-count", "1");

  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(canvas).toHaveAttribute("data-stroke-count", "0");
  await page.getByRole("button", { name: "Redo", exact: true }).click();
  await expect(canvas).toHaveAttribute("data-stroke-count", "1");
});

test("switching mode quarantines existing fingers and admits a new pan", async ({
  page,
}) => {
  const canvas = page.getByTestId("ink-canvas");
  const sheet = page.getByTestId("editor-sheet");
  const start = await middleOf(canvas);
  const end = { x: start.x, y: start.y - 65 };
  const before = await sheet.getAttribute("style");

  await pointer(canvas, "pointerdown", "touch", 11, start);
  await page.getByRole("button", { name: /touch locked.*navigate/i }).click();
  await expect(
    page.getByRole("button", { name: "Waiting for touch release…" }),
  ).toBeVisible();
  await pointer(canvas, "pointermove", "touch", 11, end);
  await pointer(canvas, "pointerup", "touch", 11, end);
  await expect(sheet).toHaveAttribute("style", before ?? "");

  await pointer(canvas, "pointerdown", "touch", 12, start);
  await pointer(canvas, "pointermove", "touch", 12, end);
  await pointer(canvas, "pointerup", "touch", 12, end);
  await expect(sheet).not.toHaveAttribute("style", before ?? "");
  await expect(canvas).toHaveAttribute("data-stroke-count", "0");
  await page.getByRole("button", { name: /touch enabled.*write/i }).click();
  await expect(
    page.getByRole("button", { name: /touch locked.*navigate/i }),
  ).toBeVisible();
});

test("text entry requires explicit keyboard mode and closes on completion", async ({
  page,
}) => {
  const text = page.getByRole("textbox", { name: "Page text" });

  await expect(page.getByRole("textbox")).toHaveCount(0);
  await page.getByRole("button", { name: "Keyboard", exact: true }).click();
  await page.getByRole("button", { name: "Place text on page" }).press("Enter");
  await expect(text).toBeFocused();
  await text.fill("Writing session");
  await page.getByRole("button", { name: "Done", exact: true }).click();

  await expect(page.getByRole("textbox")).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: /touch locked.*navigate/i }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Undo", exact: true })).toBeEnabled();
});

test("page taps place editable text in paper coordinates through zoom and rotation", async ({
  page,
}) => {
  const keyboard = page.getByRole("button", { name: "Keyboard", exact: true });
  const text = page.getByRole("textbox", { name: "Page text" });
  const sheet = page.getByTestId("editor-sheet");
  const canvas = page.getByTestId("ink-canvas");
  await keyboard.click();
  await page.getByRole("button", { name: "Rotate page" }).click();
  await page.getByRole("button", { name: "Zoom in" }).click();
  const point = await sheet.evaluate((element) => {
    const stage = element.parentElement;
    if (!stage) {
      throw new Error("Page has no viewport.");
    }
    const frame = stage.getBoundingClientRect();
    const transform = new DOMMatrix(getComputedStyle(element).transform);
    const local = transform.inverse().transformPoint({
      x: frame.width * 0.55,
      y: frame.height * 0.28,
    });
    return {
      screen: { x: frame.left + frame.width * 0.55, y: frame.top + frame.height * 0.28 },
      paper: { x: local.x, y: local.y },
    };
  });

  await page.mouse.click(point.screen.x, point.screen.y);
  await expect(text).toBeFocused();
  const position = await text.evaluate((field) => ({
    x: Number.parseFloat(field.style.left),
    y: Number.parseFloat(field.style.top),
  }));
  expect(Math.abs(position.x - point.paper.x)).toBeLessThan(2);
  expect(Math.abs(position.y - point.paper.y)).toBeLessThan(2);
  await text.fill("Initial text");
  await text.press("Control+Enter");
  await expect(canvas).toHaveAttribute("data-text-count", "1");

  await keyboard.click();
  const existing = page.getByRole("button", { name: "Edit text: Initial text" });
  await existing.click();
  await expect(text).toHaveValue("Initial text");
  await text.fill("Changed text");
  await page.getByRole("button", { name: "Pen", exact: true }).click();
  await expect(canvas).toHaveAttribute("data-text-count", "1");
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await keyboard.click();
  await existing.click();
  await text.fill("Discard me");
  await text.press("Escape");
  await keyboard.click();
  await expect(existing).toHaveCount(1);
});

test("wrapped typing stays multiline after leaving the field and editable as the original paragraph", async ({
  page,
}) => {
  const keyboard = page.getByRole("button", { name: "Keyboard", exact: true });
  const text = page.getByRole("textbox", { name: "Page text" });
  await keyboard.click();
  await page.getByRole("button", { name: "Place text on page" }).press("Enter");
  const paragraph = "Notebook paragraphs follow the ruled page across lines. ".repeat(8);
  await text.fill(paragraph);
  const fieldHeight = await text.evaluate((field) => field.clientHeight);
  expect(fieldHeight).toBeGreaterThan(52);
  await page.getByRole("button", { name: "Done", exact: true }).click();
  const layer = page.getByTestId("page-text-canvas");

  const bottom = await layer.evaluate((element) => {
    const canvas = element as HTMLCanvasElement;
    const context = canvas.getContext("2d");
    if (!context) {
      throw new Error("Missing text layer.");
    }
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
    const scale = canvas.width / 768;
    for (let index = pixels.length - 1; index >= 3; index -= 4) {
      if (pixels[index]) {
        return Math.floor(index / (4 * canvas.width)) / scale;
      }
    }
    return 0;
  });
  expect(bottom).toBeGreaterThan(84 + fieldHeight - 26);
  expect(bottom).toBeLessThanOrEqual(84 + fieldHeight);
  await keyboard.click();
  await page.getByRole("button", { name: /^Edit text:/ }).click();
  await expect(text).toHaveValue(paragraph);
});

test("an interrupted pen keeps its confirmed segment and the next stroke is independent", async ({
  page,
}) => {
  const canvas = page.getByTestId("ink-canvas");
  const start = await middleOf(canvas);
  const end = { x: start.x + 28, y: start.y + 12 };

  await pointer(canvas, "pointerdown", "pen", 9, start);
  await pointer(canvas, "pointermove", "pen", 9, end);
  await pointer(canvas, "pointercancel", "pen", 9, end);
  await expect(canvas).toHaveAttribute("data-stroke-count", "1");

  const dot = { x: end.x + 32, y: end.y + 30 };
  await pointer(canvas, "pointerdown", "pen", 10, dot);
  await pointer(canvas, "pointerup", "pen", 10, dot);
  await expect(canvas).toHaveAttribute("data-stroke-count", "2");
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(canvas).toHaveAttribute("data-stroke-count", "1");

  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Download PNG" }).click(),
  ]);

  expect(download.suggestedFilename()).toMatch(/\.png$/i);
  const path = await download.path();
  if (!path) {
    throw new Error("The page preview was not downloaded.");
  }

  const bytes = Buffer.from(await Bun.file(path).arrayBuffer());
  expect(bytes.subarray(0, 8)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  expect(bytes.readUInt32BE(16)).toBe(1536);
  expect(bytes.readUInt32BE(20)).toBe(2048);
});

test("changing appearance redraws note ink and text and preserves the exported ink color", async ({
  page,
}) => {
  const canvas = page.getByTestId("ink-canvas");
  const box = await canvas.boundingBox();
  if (!box) {
    throw new Error("The note canvas is missing.");
  }
  const point = (x: number) => ({
    x: box.x + (box.width * x) / 768,
    y: box.y + (box.height * 185) / 1024,
  });
  await pointer(canvas, "pointerdown", "pen", 7, point(300));
  await pointer(canvas, "pointermove", "pen", 7, point(340));
  await pointer(canvas, "pointerup", "pen", 7, point(340));
  await page.getByRole("button", { name: "Keyboard", exact: true }).click();
  await page.getByRole("button", { name: "Place text on page" }).press("Enter");
  await page.getByLabel("Page text").fill("Notebook");
  await page.getByRole("button", { name: "Done", exact: true }).click();

  function sampleColor(layer: Locator, area: [number, number, number, number]) {
    return layer.evaluate((element, [x, y, width, height]) => {
      const surface = element as HTMLCanvasElement;
      const context = surface.getContext("2d");
      if (!context) {
        throw new Error("The note canvas is unavailable.");
      }
      const scale = surface.width / 768;
      const data = context.getImageData(
        x * scale,
        y * scale,
        width * scale,
        height * scale,
      ).data;
      for (let i = 3; i < data.length; i += 4) {
        if (data[i] === 255) {
          return Array.from(data.slice(i - 3, i));
        }
      }
      return [];
    }, area);
  }

  const displayColors = () =>
    Promise.all([
      sampleColor(canvas, [315, 183, 10, 5]),
      sampleColor(page.getByTestId("page-text-canvas"), [55, 80, 100, 30]),
    ]);

  await page.emulateMedia({ colorScheme: "light" });
  await expect.poll(displayColors).toEqual([
    [29, 29, 31],
    [29, 29, 31],
  ]);
  await page.emulateMedia({ colorScheme: "dark" });
  await expect.poll(displayColors).toEqual([
    [245, 245, 247],
    [245, 245, 247],
  ]);

  const image = await loadImage(await download(page, "Download PNG"));
  const output = createCanvas(image.width, image.height).getContext("2d");
  output.drawImage(image, 0, 0);
  expect(Array.from(output.getImageData(640, 370, 1, 1).data)).toEqual([32, 34, 42, 255]);
  await page.emulateMedia({ colorScheme: "light" });
  await expect.poll(displayColors).toEqual([
    [29, 29, 31],
    [29, 29, 31],
  ]);
});

test.describe("tablet toolbar gestures", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 820, height: 1180 } });

  test("touch can select toolbar tools while touch on the paper stays locked", async ({
    page,
  }) => {
    const highlighter = page.getByRole("button", { name: "Highlighter", exact: true });
    const keyboard = page.getByRole("button", { name: "Keyboard", exact: true });
    const locked = page.getByRole("button", { name: /touch locked.*navigate/i });
    const text = page.getByRole("textbox", { name: "Page text" });
    const placeText = page.getByRole("button", { name: "Place text on page" });
    const canvas = page.getByTestId("ink-canvas");
    const sheet = page.getByTestId("editor-sheet");
    const start = await middleOf(canvas);
    const end = { x: start.x + 25, y: start.y + 10 };
    const before = await sheet.getAttribute("style");

    await pointer(canvas, "pointerdown", "touch", 12, start);
    await pointer(canvas, "pointermove", "touch", 12, end);
    await pointer(canvas, "pointerup", "touch", 12, end);
    await expect(canvas).toHaveAttribute("data-stroke-count", "0");
    await expect(sheet).toHaveAttribute("style", before ?? "");

    await pointer(canvas, "pointerdown", "pen", 7, start);
    await pointer(canvas, "pointermove", "pen", 7, end);
    await highlighter.tap();
    await expect(highlighter).toHaveAttribute("aria-pressed", "true");
    await pointer(canvas, "pointerup", "pen", 7, end);
    await expect(canvas).toHaveAttribute("data-stroke-count", "1");
    await expect(locked).toBeVisible();
    await keyboard.tap();
    await expect(keyboard).toHaveAttribute("aria-pressed", "true");
    await expect(text).toHaveCount(0);

    await placeText.tap({ position: { x: 110, y: 90 } });
    await expect(text).toBeFocused();
    await page.getByRole("button", { name: "Cancel", exact: true }).tap();
    await expect(text).toHaveCount(0);
    await expect(locked).toBeVisible();
  });
});
