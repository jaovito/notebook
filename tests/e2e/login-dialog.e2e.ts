import { expect, test } from "@playwright/test";
import { unlock } from "./support/browser-vault";

test.use({ hasTouch: true });

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await unlock(page, false, "tap");
});

test("opening sign-in keeps the library in place and returns keyboard focus on Escape", async ({
  page,
}) => {
  const heading = page.locator(".library-heading h2");
  const trigger = page.getByRole("button", { name: "Sign in to sync" });
  await expect(heading).toBeVisible();
  const before = await heading.boundingBox();

  await trigger.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Sign in to sync" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Close", exact: true })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(dialog.getByLabel("Account email")).toBeFocused();
  expect(await dialog.evaluate((element) => element.matches("dialog:modal"))).toBe(true);
  expect(await heading.boundingBox()).toEqual(before);

  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();
  expect(await heading.boundingBox()).toEqual(before);
});

test("recovery fits a phone screen and closing it clears the unfinished sign-in", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 667 });
  const trigger = page.getByRole("button", { name: "Sign in to sync" });
  await trigger.tap();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Use a recovery code" }).tap();
  await expect(dialog.getByLabel("Recovery code")).toBeVisible();
  await expect(dialog).toBeInViewport({ ratio: 1 });
  expect(
    await dialog.evaluate((element) => element.scrollWidth - element.clientWidth),
  ).toBeLessThanOrEqual(1);
  await dialog.getByLabel("Account email").fill("reader@example.test");
  await dialog.getByLabel("Recovery code").fill("EXAMPLE");
  await dialog.getByRole("button", { name: "Close", exact: true }).tap();

  await expect(dialog).toBeHidden();
  await trigger.tap();
  await expect(dialog.getByLabel("Account email")).toHaveValue("");
  await expect(dialog.getByLabel("Password", { exact: true })).toBeVisible();
  await expect(dialog.getByLabel("Recovery code")).toHaveCount(0);
});
