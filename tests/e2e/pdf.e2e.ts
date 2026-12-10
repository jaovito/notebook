import { join } from "node:path";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { download } from "./support/download";

const sample = join(import.meta.dir, "fixtures", "rotated-two-page.pdf");
const phrase = "Paper and pencil 2026";

async function inspectPixel(image: Locator, x: number, y: number) {
  const bytes = await image.evaluate(async (element) => {
    const source = (element as HTMLImageElement).currentSrc;
    if (!source.startsWith("blob:")) {
      throw new Error("Expected the rendered PDF page.");
    }
    return Array.from(new Uint8Array(await (await fetch(source)).arrayBuffer()));
  });

  const decoded = await loadImage(Buffer.from(bytes));
  const context = createCanvas(decoded.width, decoded.height).getContext("2d");
  context.drawImage(decoded, 0, 0);
  return Array.from(
    context.getImageData(
      Math.floor(decoded.width * x),
      Math.floor(decoded.height * y),
      1,
      1,
    ).data,
  );
}

async function markPage(page: Page) {
  const surface = page.getByTestId("ink-canvas");
  const box = await surface.boundingBox();
  if (!box) {
    throw new Error("The page is not visible.");
  }
  for (const [type, fraction] of [
    ["pointerdown", 0.5],
    ["pointermove", 0.6],
    ["pointerup", 0.6],
  ] as const) {
    await surface.dispatchEvent(type, {
      bubbles: true,
      cancelable: true,
      pointerType: "pen",
      pointerId: 8,
      button: 0,
      isPrimary: true,
      buttons: type === "pointerup" ? 0 : 1,
      pressure: 1,
      clientX: box.x + box.width * fraction,
      clientY: box.y + box.height * 0.24,
    });
  }
  await expect(surface).toHaveAttribute("data-stroke-count", "1");
  await expect(
    page.getByRole("status").filter({ hasText: "Saved on this device" }),
  ).toBeVisible();
}

test("rotated PDF annotations survive vault reload and preserve both source pages in the exported copy", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Set up local vault" }).click();
  await page.getByLabel("Vault passphrase").fill(phrase);
  await page.getByRole("button", { name: "Create vault" }).click();
  await page.locator('input[type="file"]').setInputFiles(sample);
  const original = page.getByRole("article").filter({ hasText: "rotated-two-page" });
  await original.getByRole("button", { name: /rotated-two-page/ }).click();
  const background = page.getByRole("img", { name: "Page background" });
  await expect(background).toBeVisible();
  expect(await inspectPixel(background, 0.3, 0.3)).toEqual([0, 166, 0, 255]);
  expect(await inspectPixel(background, 0.55, 0.24)).toEqual([255, 255, 255, 255]);
  await markPage(page);

  await page.reload();
  await page.getByRole("button", { name: "Type passphrase" }).click();
  await page.getByLabel("Vault passphrase").fill(phrase);
  await page.getByRole("button", { name: "Unlock vault" }).click();
  await expect(page.getByTestId("ink-canvas")).toHaveAttribute("data-stroke-count", "1");
  const pdf = await download(page, "Export PDF");
  expect(pdf.includes(Buffer.from("(Original vector text) Tj"))).toBe(true);
  expect(pdf.includes(Buffer.from("(Second source page) Tj"))).toBe(true);
  await page.getByRole("button", { name: "Library", exact: true }).click();
  await original.getByRole("button", { name: "Details" }).click();
  const editable = JSON.parse(
    (await download(page, "Export editable copy")).toString("utf8"),
  );
  expect(editable.originalPdf).toBe((await Bun.file(sample).bytes()).toBase64());

  await page
    .locator('input[type="file"]')
    .setInputFiles({ name: "Annotated.pdf", mimeType: "application/pdf", buffer: pdf });
  const annotated = page.getByRole("article").filter({ hasText: "Annotated" });
  await annotated.getByRole("button", { name: /Annotated/ }).click();
  await expect(background).toBeVisible();
  expect(await inspectPixel(background, 0.3, 0.3)).toEqual([0, 166, 0, 255]);
  expect(await inspectPixel(background, 0.55, 0.24)).toEqual([32, 34, 42, 255]);
  await page.getByRole("button", { name: "Library", exact: true }).click();
  await annotated.getByRole("button", { name: "Details" }).click();
  await annotated.getByRole("button", { name: "Page 2", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Page 2", exact: true })).toBeVisible();
  await expect(background).toBeVisible();
  expect(await inspectPixel(background, 0.5, 0.5)).toEqual([0, 0, 255, 255]);
});
