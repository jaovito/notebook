import { expect, type Page, test } from "@playwright/test";
import { signIn, sync } from "./support/browser-vault";
import { isolatedSyncServer } from "./support/sync-server";

const title = "Paused incoming change";
function openPage(page: Page) {
  return page.getByRole("button", { name: new RegExp(title) }).click();
}
function library(page: Page) {
  return page.getByRole("button", { name: "Library", exact: true }).click();
}
async function addInk(page: Page) {
  const canvas = page.getByTestId("ink-canvas");
  const box = await canvas.boundingBox();
  if (!box) {
    throw new Error("The writing surface must be visible.");
  }
  for (const type of ["pointerdown", "pointermove", "pointerup"]) {
    await canvas.dispatchEvent(type, {
      bubbles: true,
      cancelable: true,
      pointerType: "pen",
      pointerId: 7,
      isPrimary: true,
      button: 0,
      buttons: type === "pointerup" ? 0 : 1,
      pressure: type === "pointerup" ? 0 : 0.5,
      clientX: box.x + (type === "pointerdown" ? 90 : 110),
      clientY: box.y + 120,
    });
  }
  await expect(canvas).toHaveAttribute("data-stroke-count", "1");
  await expect(page.getByText("Saved on this device", { exact: true })).toBeVisible();
}

test("a remote pull interrupted by pen input preserves the next local revision and merges on retry", async ({
  baseURL,
  browser,
  browserName,
}) => {
  test.setTimeout(90000);
  const secure = browserName === "webkit";
  const server = await isolatedSyncServer(baseURL, secure);
  const options = { ignoreHTTPSErrors: secure, serviceWorkers: "block" as const };
  const first = await browser.newContext(options);
  const second = await browser.newContext(options);
  const a = await first.newPage();
  const b = await second.newPage();
  const gate = Promise.withResolvers<void>();

  try {
    await signIn(a, server, true);
    await signIn(b, server);
    await a.getByRole("button", { name: "New document" }).click();
    await a.getByLabel("Document title").fill(title);
    await a.getByRole("button", { name: "Create document" }).click();
    await sync(a);
    await sync(b);
    await openPage(b);
    await b.getByRole("button", { name: "Keyboard", exact: true }).click();
    await b.getByRole("button", { name: "Place text on page" }).press("Enter");
    await b.getByLabel("Page text").fill("Independent note on another device");
    await b.getByRole("button", { name: "Done", exact: true }).click();
    await expect(b.getByText("Saved on this device", { exact: true })).toBeVisible();
    await library(b);
    await sync(b);

    const feed = "**/api/v1/sync/changes?*";

    await a.route(
      feed,
      async (route) => {
        const response = await route.fetch();
        await gate.promise;
        await route.fulfill({ response });
      },
      { times: 1 },
    );
    await Promise.all([
      a.waitForRequest(feed),
      a.getByRole("button", { name: "Sync now" }).click(),
    ]);
    await openPage(a);
    await addInk(a);
    const received = a.waitForResponse(feed);
    gate.resolve();
    await (await received).finished();
    await library(a);
    await expect(a.getByText("Pending sync", { exact: true })).toBeVisible();
    await sync(a);
    await sync(b);
    await openPage(b);
    const surface = b.getByTestId("ink-canvas");
    await expect(surface).toHaveAttribute("data-stroke-count", "1");
    await expect(surface).toHaveAttribute("data-text-count", "1");
  } finally {
    gate.resolve();
    await Promise.allSettled([first.close(), second.close()]);
    await server.close();
  }
});
