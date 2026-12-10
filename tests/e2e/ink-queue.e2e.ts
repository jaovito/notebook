import { expect, test } from "@playwright/test";
import type { NotebookDocument } from "../../packages/document-model/src/index";
import { signIn, sync, unlock } from "./support/browser-vault";
import { holdDocumentWrites } from "./support/hold-document-writes";
import { isolatedSyncServer } from "./support/sync-server";

async function inspectInk(
  element: Element,
  options: { starts: number[]; draw: boolean },
) {
  const canvas = element as HTMLCanvasElement;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Expected an ink layer.");
  }
  const rect = canvas.getBoundingClientRect();
  const frame = () =>
    new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

  const y = 150;
  function send(type: string, x: number) {
    const up = type === "pointerup";
    canvas.dispatchEvent(
      new PointerEvent(type, {
        bubbles: true,
        cancelable: true,
        pointerType: "pen",
        pointerId: 7,
        isPrimary: true,
        button: 0,
        buttons: up ? 0 : 1,
        pressure: up ? 0 : 0.6,
        clientX: rect.left + (rect.width * x) / 768,
        clientY: rect.top + (rect.height * y) / 1024,
      }),
    );
  }
  let fullClears = 0;
  const originalClear = ctx.clearRect;
  ctx.clearRect = function (x, top, width, height) {
    if (width >= 768 && height >= 1024) {
      fullClears++;
    }

    originalClear.call(this, x, top, width, height);
  };
  const visible: boolean[] = [];

  try {
    for (const x of options.starts) {
      if (options.draw) {
        send("pointerdown", x);
        // Touch browsers can transfer implicit capture from the canvas to the stage.
        send("lostpointercapture", x);
        await frame();
        send("pointermove", x + 12);
        send("pointerup", x + 12);
        await frame();
      }
      const center = Math.round(((x + 6) * canvas.width) / 768);
      const row = Math.round((y * canvas.height) / 1024);
      const { data } = ctx.getImageData(center - 2, row - 2, 5, 5);
      visible.push(data.some((value, i) => i % 4 === 3 && value > 0));
    }
  } finally {
    ctx.clearRect = originalClear;
  }
  return { fullClears, visible };
}

test("consecutive pen strokes remain visible and durable while local writes and sync are blocked", async ({
  baseURL,
  browser,
  browserName,
}) => {
  test.setTimeout(60000);
  const secure = browserName === "webkit";
  const server = await isolatedSyncServer(baseURL, secure);
  const context = await browser.newContext({
    hasTouch: true,
    isMobile: true,
    viewport: { width: 742, height: 1180 },
    ignoreHTTPSErrors: secure,
    serviceWorkers: "block",
  });

  const page = await context.newPage();
  let resumeUpload = () => {};
  const uploadGate = new Promise<void>((resolve) => {
    resumeUpload = resolve;
  });

  try {
    await signIn(page, server, false, "tap");
    await page.getByRole("button", { name: "New document" }).tap();
    await page.getByLabel("Document title").fill("Pen queue study");
    await page.getByRole("button", { name: "Create document" }).tap();

    const endpoint = "**/api/v1/sync/operations";

    await page.route(
      endpoint,
      async (route) => {
        await uploadGate;
        await route.continue();
      },
      { times: 1 },
    );
    await Promise.all([
      page.waitForRequest(endpoint),
      page.getByRole("button", { name: "Sync now" }).tap(),
    ]);
    const card = page.getByRole("button", { name: /Pen queue study/ });
    await card.tap();
    const ink = page.getByTestId("ink-canvas");
    await expect(ink).toHaveAttribute("data-stroke-count", "0");
    const stage = page.getByTestId("editor-stage");
    const idleBounds = await stage.boundingBox();
    expect(idleBounds).toBeTruthy();
    const lock = await page.evaluateHandle(holdDocumentWrites);

    const starts = Array.from({ length: 12 }, (_, index) => 100 + index * 27);
    const expectedPixels = starts.map(() => true);
    const burst = await ink.evaluate(inspectInk, { starts, draw: true });
    await expect(ink).toHaveAttribute("data-stroke-count", String(starts.length));
    await expect(page.getByText("Saving on this device…", { exact: true })).toBeVisible();
    expect(await stage.boundingBox()).toEqual(idleBounds);
    expect(burst.visible).toEqual(expectedPixels);
    expect
      .soft(burst.fullClears, "committed layer clears during append")
      .toBeLessThanOrEqual(1);

    await lock.evaluate((gate) => gate.release());
    await expect(page.getByText("Saved on this device", { exact: true })).toBeVisible();
    expect(await stage.boundingBox()).toEqual(idleBounds);
    const writes = await lock.evaluate((gate) => gate.writes());
    test.info().annotations.push({
      type: "pen-burst",
      description: `${starts.length} strokes, ${burst.fullClears} full canvas clears, ${writes} local writes`,
    });
    expect(writes).toBeGreaterThan(0);
    expect.soft(writes, "physical saves for the blocked burst").toBeLessThanOrEqual(2);
    const synced = page.waitForResponse((response) => {
      if (!response.url().endsWith("/v1/sync/operations") || !response.ok()) {
        return false;
      }
      const { document } = response.request().postDataJSON() as {
        document: NotebookDocument;
      };
      return document.pages[0]?.strokes.length === starts.length;
    });
    await page.getByRole("button", { name: "Library", exact: true }).press("Enter");
    await expect(card).toBeVisible();
    const firstAcknowledgement = page.waitForResponse(endpoint);
    resumeUpload();
    await (await firstAcknowledgement).finished();
    await page.route("**/api/v1/sync/**", (route) => route.abort());
    await page.reload();
    await unlock(page, true, "tap");
    await card.tap();
    await expect(ink).toHaveAttribute("data-stroke-count", String(starts.length));
    await expect
      .poll(async () => (await ink.evaluate(inspectInk, { starts, draw: false })).visible)
      .toEqual(expectedPixels);

    await page.getByRole("button", { name: "Library", exact: true }).press("Enter");
    await page.unroute("**/api/v1/sync/**");
    await sync(page, "tap");
    const { document } = (await synced).request().postDataJSON() as {
      document: NotebookDocument;
    };
    expect(
      document.pages[0]?.strokes.map((stroke) =>
        Math.round(stroke.points[0]?.x ?? Number.NaN),
      ),
    ).toEqual(starts);
  } finally {
    resumeUpload();
    await context.close();
    await server.close();
  }
});
