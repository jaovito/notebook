import { createCanvas, loadImage } from "@napi-rs/canvas";
import { expect, type Page, test } from "@playwright/test";
import { createDocument, createPage } from "../../packages/document-model/src/index";
import { unlock } from "./support/browser-vault";
import { download } from "./support/download";

const paperStyle = (page: Page) => page.getByRole("combobox", { name: "Paper style" });
const sheet = (page: Page) => page.getByTestId("editor-sheet");

test.use({ hasTouch: true, isMobile: true, viewport: { width: 1120, height: 900 } });

async function importPaperSamples(page: Page) {
  const document = createDocument("Paper samples", "Study notes");
  document.pages.push(createPage("Page 2"));
  await page.locator('input[type="file"]').setInputFiles({
    name: "paper-samples.notebook.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({ format: 1, document })),
  });
  await page.getByRole("button", { name: /^Paper samples,/ }).tap();
}

async function selectPage(page: Page, number: number) {
  const list = page.getByRole("navigation", { name: "Select page" });
  if (!(await list.isVisible())) {
    await page.getByRole("button", { name: "Document pages" }).tap();
  }

  await list.getByRole("button", { name: `${number} · Page ${number}` }).tap();
  await expect(
    page.getByRole("heading", { name: `Page ${number}`, exact: true }),
  ).toBeVisible();
}

async function hasPaperMarks(bytes: Buffer) {
  const image = await loadImage(bytes);
  const context = createCanvas(image.width, image.height).getContext("2d");
  context.drawImage(image, 0, 0);

  const pixels = context.getImageData(Math.floor(image.width / 2), 0, 1, image.height);
  return pixels.data.some((channel, index) => index % 4 < 3 && channel < 250);
}

async function renderedPdfImage(page: Page) {
  const bytes = await page
    .getByRole("img", { name: "Page background" })
    .evaluate(async (element) => {
      const image = element as HTMLImageElement;
      await image.decode();
      const response = await fetch(image.currentSrc);
      return Array.from(new Uint8Array(await response.arrayBuffer()));
    });
  return Buffer.from(bytes);
}

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await unlock(page, false, "tap");
  await importPaperSamples(page);
});

test("paper styles change each page independently and survive reopening the vault", async ({
  page,
}) => {
  const picker = paperStyle(page);
  await expect(picker).toHaveValue("ruled");
  await expect(sheet(page)).toHaveAttribute("data-paper", "ruled");
  for (const style of ["grid", "dotted", "blank"]) {
    await picker.selectOption(style);
    await expect(sheet(page)).toHaveAttribute("data-paper", style);
  }

  await page.getByRole("button", { name: "Undo", exact: true }).tap();
  await expect(picker).toHaveValue("dotted");
  await expect(sheet(page)).toHaveAttribute("data-paper", "dotted");
  await page.getByRole("button", { name: "Redo", exact: true }).tap();
  await expect(picker).toHaveValue("blank");
  await expect(sheet(page)).toHaveCSS("background-image", "none");
  await selectPage(page, 2);
  await expect(picker).toHaveValue("ruled");
  await expect(sheet(page)).toHaveAttribute("data-paper", "ruled");
  await picker.selectOption("grid");
  await expect(sheet(page)).toHaveAttribute("data-paper", "grid");
  await expect(page.getByText("Saved on this device", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Library", exact: true }).tap();
  await page.reload();
  await unlock(page, true, "tap");
  await page.getByRole("button", { name: /^Paper samples,/ }).tap();
  await expect(picker).toHaveValue("blank");
  await expect(sheet(page)).toHaveAttribute("data-paper", "blank");
  await selectPage(page, 2);
  await expect(picker).toHaveValue("grid");
  await expect(sheet(page)).toHaveAttribute("data-paper", "grid");
});

test("blank and ruled backgrounds export distinctly and are kept on imported PDF pages", async ({
  page,
}) => {
  expect(await hasPaperMarks(await download(page, "Download PNG", "tap"))).toBe(true);
  await paperStyle(page).selectOption("blank");
  await expect(sheet(page)).toHaveAttribute("data-paper", "blank");
  expect(await hasPaperMarks(await download(page, "Download PNG", "tap"))).toBe(false);

  const pdf = await download(page, "Export PDF", "tap");
  await page.getByRole("button", { name: "Library", exact: true }).tap();
  await page.locator('input[type="file"]').setInputFiles({
    name: "Exported paper samples.pdf",
    mimeType: "application/pdf",
    buffer: pdf,
  });
  await page.getByRole("button", { name: /^Exported paper samples, PDF,/ }).tap();
  const background = page.getByRole("img", { name: "Page background" });
  await expect(background).toBeVisible();
  const blankPage = await background.getAttribute("src");
  await expect(paperStyle(page)).toHaveCount(0);
  expect(await hasPaperMarks(await renderedPdfImage(page))).toBe(false);

  await selectPage(page, 2);
  await expect(background).toBeVisible();
  await expect(background).not.toHaveAttribute("src", blankPage ?? "");
  await expect(paperStyle(page)).toHaveCount(0);
  expect(await hasPaperMarks(await renderedPdfImage(page))).toBe(true);
});
