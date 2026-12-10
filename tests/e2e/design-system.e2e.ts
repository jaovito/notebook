import { expect, type Page, test } from "@playwright/test";
import { unlock } from "./support/browser-vault";

test.use({ hasTouch: true });

async function expectTheme(page: Page, theme: "light" | "dark") {
  const background = theme === "light" ? "rgb(245, 245, 247)" : "rgb(0, 0, 0)";

  await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
  await expect(page.locator("html")).toHaveCSS("background-color", background);
  const chrome = page.locator('meta[name="theme-color"]');
  await expect
    .poll(() =>
      chrome.evaluate((meta) => {
        const swatch = document.createElement("span");
        swatch.style.color = meta.getAttribute("content") ?? "";
        return swatch.style.color;
      }),
    )
    .toBe(background);
}

async function expectNoHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );

  expect(overflow).toBeLessThanOrEqual(1);
}

test("appearance follows the device until the user chooses a persistent override", async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/");

  const appearance = page.getByRole("combobox", { name: "Appearance" });
  await expect(appearance).toHaveValue("system");
  await expectTheme(page, "light");
  await page.emulateMedia({ colorScheme: "dark" });
  await expectTheme(page, "dark");

  await appearance.selectOption("light");
  await expectTheme(page, "light");
  await page.reload();
  await expect(appearance).toHaveValue("light");
  await expectTheme(page, "light");

  await page.emulateMedia({ colorScheme: "light" });
  await appearance.selectOption("dark");
  await expectTheme(page, "dark");
  await appearance.selectOption("system");
  await expectTheme(page, "light");
});

test("the library uses a themed sidebar on desktop and accessible navigation on mobile", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/");
  await unlock(page, false, "tap");

  const sidebar = page.getByRole("complementary", { name: "Library navigation" });
  const appearance = page.getByRole("combobox", { name: "Appearance" });
  await appearance.selectOption("light");
  await expect(sidebar).toHaveCSS("width", "280px");
  await expect(sidebar).toHaveCSS("background-color", "rgb(255, 255, 255)");
  await appearance.selectOption("dark");
  await expect(sidebar).toHaveCSS("background-color", "rgb(29, 29, 31)");

  await page.setViewportSize({ width: 375, height: 812 });
  await expect(sidebar).toBeHidden();
  await expectNoHorizontalOverflow(page);
  await page.getByRole("button", { name: "Open library navigation" }).tap();
  const drawer = page.getByRole("dialog");
  await expect(drawer).toBeVisible();
  await drawer.getByRole("button", { name: "Favorites" }).tap();
  await expect(drawer).toBeHidden();
  await expect(page.getByRole("heading", { name: "Favorites" })).toBeVisible();
});

test("mobile writing keeps a reachable high-contrast touch lock in dark mode", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/");
  await page.getByRole("button", { name: "Open practice page" }).tap();

  const locked = page.getByRole("button", { name: /touch locked.*navigate/i });
  await expect(locked).toBeInViewport({ ratio: 1 });
  await expect(locked).toHaveCSS("position", "fixed");
  await expect(locked).toHaveCSS("background-color", "rgb(245, 245, 247)");
  await expect(locked).toHaveCSS("color", "rgb(29, 29, 31)");

  const height = await locked.evaluate((button) => button.getBoundingClientRect().height);
  expect(height).toBeGreaterThanOrEqual(48);
  await expectNoHorizontalOverflow(page);
  await locked.tap();
  const unlocked = page.getByRole("button", { name: /touch enabled.*write/i });
  await expect(unlocked).toHaveCSS("background-color", "rgb(0, 113, 227)");
  await expect(unlocked).toHaveCSS("color", "rgb(255, 255, 255)");
});

test("a document keeps the page in view as its panels switch to drawers", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/");
  await unlock(page, false, "tap");
  await page.getByRole("button", { name: "New document" }).tap();
  await page.getByLabel("Document title").fill("Layout study");
  await page.getByRole("button", { name: "Create document" }).tap();
  await page.getByRole("button", { name: /Layout study/ }).tap();

  const pages = page.getByRole("complementary", { name: "Document pages" });
  const inspector = page.getByRole("complementary", { name: "Revisions and MCP" });
  await expect(pages).toHaveCSS("width", "236px");
  await expect(inspector).toHaveCSS("width", "364px");
  await page.setViewportSize({ width: 1024, height: 768 });
  await expect(pages).toBeVisible();
  await expect(inspector).toBeHidden();
  await page.setViewportSize({ width: 820, height: 1180 });
  await expect(pages).toBeHidden();
  await page.getByRole("button", { name: /touch locked.*navigate/i }).tap();
  const togglePages = page.getByRole("button", { name: "Document pages" });
  await togglePages.tap();
  await expect(pages).toBeVisible();
  await togglePages.tap();
  await page.getByRole("button", { name: "Revisions and MCP" }).tap();
  await expect(inspector).toBeVisible();
  await expectNoHorizontalOverflow(page);
});
