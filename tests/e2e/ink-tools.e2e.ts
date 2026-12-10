import { expect, type Locator, type Page, test } from "@playwright/test";
import { signIn, sync } from "./support/browser-vault";
import { isolatedSyncServer } from "./support/sync-server";

type PencilEvent = "pointerdown" | "pointermove" | "pointerup" | "pointercancel";

async function pencil(canvas: Locator, type: PencilEvent, x: number, y: number) {
  const bounds = await canvas.boundingBox();
  if (!bounds) {
    throw new Error("Expected a visible practice page.");
  }
  const lifted = type === "pointerup" || type === "pointercancel";
  await canvas.dispatchEvent(type, {
    bubbles: true,
    pointerType: "pen",
    pointerId: 3,
    button: 0,
    buttons: lifted ? 0 : 1,
    pressure: lifted ? 0 : 0.7,
    clientX: bounds.x + (x * bounds.width) / 768,
    clientY: bounds.y + (y * bounds.height) / 1024,
  });
}

function sample(canvas: Locator, xs: number[], y: number) {
  return canvas.evaluate(
    (element, positions) => {
      const layer = element as HTMLCanvasElement;
      const ctx = layer.getContext("2d");
      if (!ctx) {
        throw new Error("Expected an ink canvas.");
      }
      const opacity = Number(getComputedStyle(layer).opacity);
      return positions.xs.map((x) => {
        const pixel = ctx.getImageData(
          Math.floor((x * layer.width) / 768),
          Math.floor((positions.y * layer.height) / 1024),
          1,
          1,
        ).data;
        return [pixel[0], pixel[1], pixel[2], Math.round((pixel[3] ?? 0) * opacity)];
      });
    },
    { xs, y },
  );
}

async function openPracticePage(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: "Open practice page" }).click();
}

test.describe("iPad ink palettes", () => {
  test.use({
    hasTouch: true,
    isMobile: true,
    viewport: { width: 820, height: 1180 },
    colorScheme: "light",
  });

  test("returning to Pen shows labeled touch targets and paints the selected color", async ({
    page,
  }) => {
    await openPracticePage(page);
    const navigate = page.getByRole("button", { name: /touch locked.*navigate/i });
    const highlighter = page.getByRole("button", { name: "Highlighter", exact: true });
    await navigate.tap();
    await highlighter.tap();
    await page.reload();
    await page.getByRole("button", { name: "Open practice page" }).tap();
    await expect(highlighter).toHaveAttribute("aria-pressed", "true");

    await navigate.tap();
    await page.getByRole("button", { name: "Pen", exact: true }).tap();
    const palette = page.getByRole("group", { name: "Pen color", exact: true });
    await expect(palette.getByText("Pen color", { exact: true })).toBeVisible();

    const colors = {
      Ink: "rgb(29, 29, 31)",
      Blue: "rgb(9, 108, 220)",
      Green: "rgb(26, 127, 55)",
      Red: "rgb(206, 34, 45)",
      Violet: "rgb(115, 64, 209)",
    };
    for (const [name, color] of Object.entries(colors)) {
      const button = palette.getByRole("button", { name, exact: true });
      await expect(button).toBeInViewport({ ratio: 1 });
      const target = await button.boundingBox();
      expect(target?.width).toBeGreaterThanOrEqual(44);
      expect(target?.height).toBeGreaterThanOrEqual(44);

      const swatch = button.locator(".nb-ink-swatch");
      await expect(swatch).toHaveCSS("background-color", color);
      const circle = await swatch.boundingBox();
      expect(circle?.width).toBeGreaterThanOrEqual(24);
      expect(circle?.height).toBeGreaterThanOrEqual(24);
    }

    const blue = palette.getByRole("button", { name: "Blue", exact: true });
    await blue.tap();
    await expect(blue).toHaveAttribute("aria-pressed", "true");
    await page.getByRole("button", { name: /touch enabled.*write/i }).tap();
    const canvas = page.getByTestId("ink-canvas");
    await pencil(canvas, "pointerdown", 150, 185);
    await pencil(canvas, "pointermove", 320, 185);
    await pencil(canvas, "pointerup", 320, 185);
    await expect.poll(() => sample(canvas, [230], 185)).toEqual([[9, 108, 220, 255]]);
  });

  test("Shapes previews and commits its own color and remembers it after reload", async ({
    page,
  }) => {
    await openPracticePage(page);
    const pen = page.getByRole("button", { name: "Pen", exact: true });
    const penPalette = page.getByRole("group", { name: "Pen color", exact: true });
    const blue = penPalette.getByRole("button", { name: "Blue", exact: true });
    await blue.tap();
    await page.getByRole("button", { name: "Shapes", exact: true }).tap();
    await page.getByRole("button", { name: "Rectangle", exact: true }).tap();

    const shapePalette = page.getByRole("group", { name: "Shape color", exact: true });
    for (const name of ["Ink", "Blue", "Green", "Red", "Violet"]) {
      await expect(shapePalette.getByRole("button", { name, exact: true })).toBeVisible();
    }

    const violet = shapePalette.getByRole("button", { name: "Violet", exact: true });
    await violet.tap();
    await expect(violet).toHaveAttribute("aria-pressed", "true");

    const canvas = page.getByTestId("ink-canvas");
    const live = page.locator("canvas.nb-live");
    const violetPixel = [[115, 64, 209, 255]];
    await pencil(canvas, "pointerdown", 150, 220);
    await pencil(canvas, "pointermove", 320, 320);
    await expect.poll(() => sample(live, [230], 220)).toEqual(violetPixel);
    await pencil(canvas, "pointerup", 320, 320);
    await expect(canvas).toHaveAttribute("data-stroke-count", "1");
    await expect.poll(() => sample(canvas, [230], 220)).toEqual(violetPixel);

    await page.reload();
    await page.getByRole("button", { name: "Open practice page" }).tap();
    await expect(violet).toHaveAttribute("aria-pressed", "true");
    await pen.tap();
    await expect(blue).toHaveAttribute("aria-pressed", "true");
  });
});

test("partial erasing previews the cut and restores the original colored ink on undo", async ({
  page,
}) => {
  await openPracticePage(page);
  const canvas = page.getByTestId("ink-canvas");
  const color = page.getByRole("button", { name: "Violet", exact: true });
  await color.click();
  await page.getByLabel("Smoothing").selectOption({ label: "Strong" });
  await pencil(canvas, "pointerdown", 150, 185);
  await pencil(canvas, "pointermove", 320, 185);
  await pencil(canvas, "pointerup", 320, 185);
  const violet = [115, 64, 209, 255];
  const xs = [165, 230, 305];
  await expect.poll(() => sample(canvas, xs, 185)).toEqual([violet, violet, violet]);

  await page.getByRole("button", { name: "Eraser", exact: true }).click();
  await page.getByRole("button", { name: "Partial", exact: true }).click();
  await pencil(canvas, "pointerdown", 230, 170);
  await pencil(canvas, "pointermove", 230, 200);
  const cut = [violet, [0, 0, 0, 0], violet];
  await expect.poll(() => sample(canvas, xs, 185)).toEqual(cut);
  await pencil(canvas, "pointercancel", 230, 200);
  await expect.poll(() => sample(canvas, xs, 185)).toEqual([violet, violet, violet]);

  await pencil(canvas, "pointerdown", 230, 170);
  await pencil(canvas, "pointerup", 230, 200);
  await expect.poll(() => sample(canvas, xs, 185)).toEqual(cut);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect.poll(() => sample(canvas, xs, 185)).toEqual([violet, violet, violet]);
  await page.getByRole("button", { name: "Whole stroke" }).click();
  await pencil(canvas, "pointerdown", 230, 185);
  await pencil(canvas, "pointerup", 230, 185);
  await expect(canvas).toHaveAttribute("data-stroke-count", "0");

  await page.reload();
  await page.getByRole("button", { name: "Open practice page" }).click();
  await expect(page.getByRole("button", { name: "Whole stroke" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await page.getByRole("button", { name: "Pen", exact: true }).click();
  await expect(color).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByLabel("Smoothing")).toHaveValue("1");
});

test("a slow highlighter pass has uniform opacity during writing and after lifting", async ({
  page,
}) => {
  await openPracticePage(page);
  const canvas = page.getByTestId("ink-canvas");
  const live = page.locator("canvas.nb-live");
  await page.getByRole("button", { name: "Highlighter", exact: true }).click();
  await pencil(canvas, "pointerdown", 150, 180);
  for (let x = 152; x <= 190; x += 2) {
    await pencil(canvas, "pointermove", x, 180);
  }
  for (let x = 188; x >= 172; x -= 2) {
    await pencil(canvas, "pointermove", x, 180);
  }
  const xs = [153, 165, 175, 182];
  async function isEven(layer: Locator) {
    const pixels = await sample(layer, xs, 180);
    return pixels.every((pixel) => Math.abs((pixel[3] ?? 0) - 107) <= 1);
  }
  await expect.poll(() => isEven(live)).toBe(true);
  await pencil(canvas, "pointerup", 172, 180);
  await expect.poll(() => isEven(canvas)).toBe(true);
});

test.describe("Retina highlighter joins", () => {
  test.use({
    hasTouch: true,
    isMobile: true,
    deviceScaleFactor: 2,
    viewport: { width: 820, height: 1180 },
  });

  test("a long mark stays even at frame boundaries and where it crosses itself", async ({
    page,
  }) => {
    await openPracticePage(page);
    await page.getByRole("button", { name: "Highlighter", exact: true }).click();
    await page.getByLabel("Smoothing").selectOption({ label: "Off" });
    const canvas = page.getByTestId("ink-canvas");
    const live = page.locator("canvas.nb-live");
    await pencil(canvas, "pointerdown", 120, 300);
    const path = [
      [200, 300],
      [280, 300],
      [360, 300],
      [430, 260],
      [430, 190],
      [380, 150],
      [310, 170],
      [280, 235],
      [280, 300],
      [280, 390],
      [235, 450],
      [165, 450],
      [130, 405],
      [150, 350],
      [200, 300],
      [260, 250],
      [330, 240],
      [390, 275],
      [405, 345],
      [370, 400],
    ] as const;
    for (const [x, y] of path) {
      await pencil(canvas, "pointermove", x, y);
      await live.evaluate(
        () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())),
      );
    }

    const opacityAtJoins = async (layer: Locator) =>
      (await sample(layer, [150, 200, 245, 280, 335], 300)).map((pixel) => pixel[3]);
    await expect(live).toHaveCSS("opacity", "0.42");
    await expect.poll(() => opacityAtJoins(live)).toEqual([107, 107, 107, 107, 107]);
    await pencil(canvas, "pointerup", 370, 400);
    await expect(canvas).toHaveAttribute("data-stroke-count", "1");
    await expect.poll(() => opacityAtJoins(canvas)).toEqual([107, 107, 107, 107, 107]);

    await pencil(canvas, "pointerdown", 245, 270);
    await pencil(canvas, "pointerup", 245, 330);
    await expect(canvas).toHaveAttribute("data-stroke-count", "2");
    await expect
      .poll(async () => {
        const [middle] = await sample(canvas, [245], 300);
        return middle?.[3];
      })
      .toBeGreaterThan(160);
  });
});

test("a grazing eraser preserves the untouched half of a highlight on a second device", async ({
  browser,
  browserName,
  baseURL,
}) => {
  test.setTimeout(90000);
  const tls = browserName === "webkit";
  const server = await isolatedSyncServer(baseURL, tls);
  const first = await browser.newContext({ ignoreHTTPSErrors: tls });
  const second = await browser.newContext({ ignoreHTTPSErrors: tls });
  const title = "Highlighted text";
  async function openNote(page: Page) {
    await page
      .getByRole("article")
      .filter({ hasText: title })
      .getByRole("button", { name: new RegExp(title) })
      .click();
    return page.getByTestId("ink-canvas");
  }
  try {
    const writer = await first.newPage();
    await signIn(writer, server, true);
    await writer.getByRole("button", { name: "New document" }).click();
    await writer.getByLabel("Document title").fill(title);
    await writer.getByRole("button", { name: "Create document" }).click();
    const canvas = await openNote(writer);
    await writer.getByRole("button", { name: "Highlighter", exact: true }).click();
    await pencil(canvas, "pointerdown", 140, 180);
    await pencil(canvas, "pointerup", 260, 180);
    await writer.getByRole("button", { name: "Eraser", exact: true }).click();
    await pencil(canvas, "pointerdown", 160, 190);
    await pencil(canvas, "pointerup", 240, 190);
    await expect(writer.getByText("Saved on this device", { exact: true })).toBeVisible();
    await writer.getByRole("button", { name: "Library", exact: true }).click();
    await sync(writer);

    const reader = await second.newPage();
    await signIn(reader, server);
    await sync(reader);
    const copy = await openNote(reader);
    const xs = [175, 190, 215];
    const alphas = async (y: number) =>
      (await sample(copy, xs, y)).map((pixel) => pixel[3]);
    await expect.poll(() => alphas(176)).toEqual([107, 107, 107]);
    await expect.poll(() => alphas(185)).toEqual([0, 0, 0]);
  } finally {
    await Promise.allSettled([first.close(), second.close()]);
    await server.close();
  }
});
