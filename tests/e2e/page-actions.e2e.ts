import { expect, type Locator, type Page, test } from "@playwright/test";
import { unlock } from "./support/browser-vault";

test.use({ hasTouch: true, isMobile: true, viewport: { width: 820, height: 1180 } });

function pagePanel(page: Page) {
  return page.getByRole("complementary", { name: "Document pages" });
}

async function showPages(page: Page) {
  const panel = pagePanel(page);
  if (!(await panel.isVisible())) {
    await page.getByRole("button", { name: "Document pages", exact: true }).tap();
  }

  await expect(panel).toBeVisible();
  return panel;
}

async function openSample(page: Page, firstTitle = "Page 1") {
  await page.getByRole("button", { name: /^Page actions sample,/ }).tap();
  await expect(
    page.getByRole("heading", { name: firstTitle, exact: true }),
  ).toBeVisible();
}

async function reopenSample(page: Page, firstTitle?: string) {
  await expect(page.getByText("Saved on this device", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Library", exact: true }).tap();
  await page.reload();
  await unlock(page, true, "tap");
  await openSample(page, firstTitle);
}

async function touchPointer(thumbnail: Locator) {
  const bounds = await thumbnail.boundingBox();
  if (!bounds) {
    throw new Error("The page thumbnail must be visible before a long press");
  }

  return {
    pointerId: 11,
    pointerType: "touch",
    isPrimary: true,
    button: 0,
    clientX: bounds.x + bounds.width / 2,
    clientY: bounds.y + bounds.height / 2,
  };
}

async function longPress(thumbnail: Locator, remove: Locator) {
  const pointer = await touchPointer(thumbnail);
  await thumbnail.dispatchEvent("pointerdown", { ...pointer, buttons: 1 });
  await expect(remove).toBeVisible();
  await thumbnail.dispatchEvent("pointerup", { ...pointer, buttons: 0 });
  await thumbnail.dispatchEvent("click", { ...pointer, detail: 1 });
  await expect(remove).toBeVisible();
}

test("adds pages after the thumbnails and removes the page held in the list", async ({
  page,
}) => {
  await page.goto("/");
  await unlock(page, false, "tap");
  await page.getByRole("button", { name: "New document" }).tap();
  await page.getByLabel("Document title").fill("Page actions sample");
  await page.getByRole("button", { name: "Create document" }).tap();
  await openSample(page);

  const panel = await showPages(page);
  const add = panel.getByRole("button", { name: "Add page", exact: true });
  const remove = panel.getByRole("button", { name: "Remove page", exact: true });
  const confirm = page.getByRole("button", { name: "Confirm removal", exact: true });
  const first = panel.getByRole("button", { name: "1 · Page 1", exact: true });
  const second = panel.getByRole("button", { name: "2 · Page 2", exact: true });
  const remaining = panel.getByRole("button", { name: "1 · Page 2", exact: true });
  const secondHeading = page.getByRole("heading", { name: "Page 2", exact: true });
  await expect(remove).toBeHidden();
  await add.tap();
  await expect(secondHeading).toBeVisible();
  await showPages(page);
  await expect(second).toHaveAttribute("aria-current", "page");
  await expect(first.or(second).or(add)).toHaveText([
    "1 · Page 1",
    "2 · Page 2",
    "Add page",
  ]);

  await page.clock.install();
  const pointer = await touchPointer(first);
  await first.dispatchEvent("pointerdown", { ...pointer, buttons: 1 });
  await first.dispatchEvent("pointermove", {
    ...pointer,
    buttons: 1,
    clientY: pointer.clientY + 20,
  });
  await page.clock.runFor(600);
  await expect(remove).toBeHidden();
  await first.dispatchEvent("pointerup", { ...pointer, buttons: 0 });

  await first.press("Shift+F10");
  await expect(remove).toBeFocused();
  await remove.press("Escape");
  await expect(remove).toBeHidden();
  await expect(first).toBeFocused();
  await expect(second).toHaveAttribute("aria-current", "page");

  await longPress(first, remove);
  await expect(second).toHaveAttribute("aria-current", "page");
  await remove.tap();
  await expect(confirm).toBeVisible();
  await expect(page.getByText(/Remove .Page 1. from this document/)).toBeVisible();
  await page.getByRole("button", { name: "Cancel", exact: true }).tap();
  await expect(confirm).toBeHidden();
  await expect(first).toBeVisible();
  await expect(second).toHaveAttribute("aria-current", "page");
  await expect(secondHeading).toBeVisible();

  await reopenSample(page);
  await showPages(page);
  await second.tap();
  await expect(secondHeading).toBeVisible();
  await showPages(page);
  await expect(remove).toBeHidden();
  await longPress(first, remove);
  await remove.tap();
  await confirm.tap();
  await expect(secondHeading).toBeVisible();
  await showPages(page);
  await expect(remaining).toHaveAttribute("aria-current", "page");
  await expect(first).toHaveCount(0);

  await reopenSample(page, "Page 2");
  await showPages(page);
  await expect(remaining).toBeVisible();
  await expect(first).toHaveCount(0);
  await expect(remove).toBeHidden();
  await longPress(remaining, remove);
  await expect(remove).toBeDisabled();
});
