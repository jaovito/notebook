import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { download } from "./support/download";

const phrase = "Keep this vault secret 2026";
const note = "Unsent study note with a private title";
const fixture = join(import.meta.dir, "fixtures", "rotated-two-page.pdf");

async function setArchive(page: Page, buffer: Buffer, password = phrase) {
  await page.getByLabel("Encrypted archive", { exact: true }).setInputFiles({
    name: "snapshot.vault",
    mimeType: "application/octet-stream",
    buffer,
  });
  await page.getByLabel("Original vault passphrase").fill(password);
  await page.getByRole("button", { name: "Restore encrypted archive" }).click();
}

interface EditableCopy {
  originalPdf: string;
  document: {
    id: string;
    notebookId: string;
    pdfAssetId: string;
    pages: { texts: { text: string }[] }[];
  };
}
async function editable(page: Page): Promise<EditableCopy> {
  await page.getByRole("button", { name: "Details", exact: true }).click();
  return JSON.parse((await download(page, "Export editable copy")).toString("utf8"));
}

test("an encrypted archive restores editable pending notes and immutable PDF bytes on an empty device", async ({
  page,
  browser,
  baseURL,
}) => {
  test.setTimeout(60000);
  await page.goto("/");
  await page.getByRole("button", { name: "Set up local vault" }).click();
  await page.getByLabel("Vault passphrase", { exact: true }).fill(phrase);
  await page.getByRole("button", { name: "Create vault" }).click();
  await page.locator('input[type="file"]').setInputFiles(fixture);
  await page.getByRole("button", { name: /rotated-two-page/ }).click();
  await page.getByRole("button", { name: "Keyboard", exact: true }).click();
  await page.getByRole("button", { name: "Place text on page" }).press("Enter");
  await page.getByRole("textbox", { name: "Page text" }).fill(note);
  await page.getByRole("button", { name: "Done" }).click();
  await expect(page.getByText("Saved on this device", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Library", exact: true }).click();
  const original = await editable(page);
  await page.getByRole("button", { name: "Lock vault" }).click();
  await page.getByText("Encrypted vault recovery", { exact: true }).click();
  const encrypted = await download(page, "Download encrypted archive");
  for (const secret of [
    phrase,
    note,
    "rotated-two-page",
    "%PDF-1.4",
    "(Original vector text) Tj",
  ]) {
    expect(encrypted.includes(Buffer.from(secret))).toBe(false);
  }
  const target = await browser.newContext({ baseURL: baseURL ?? page.url() });

  try {
    const restored = await target.newPage();
    await restored.goto("/");
    await restored.getByText("Encrypted vault recovery", { exact: true }).click();
    await setArchive(restored, encrypted, "Incorrect vault passphrase");
    await expect(restored.getByText(/could not authenticate the archive/i)).toBeVisible();
    const altered = Buffer.from(encrypted);
    altered[altered.length - 1] = (altered[altered.length - 1] ?? 0) ^ 1;
    await setArchive(restored, altered);
    await expect(
      restored.getByRole("button", { name: "Restore encrypted archive" }),
    ).toBeEnabled();
    await expect(restored.getByText(/could not authenticate the archive/i)).toBeVisible();
    const stale = await target.newPage();
    await stale.goto("/");
    await stale.getByText("Encrypted vault recovery", { exact: true }).click();
    await setArchive(restored, encrypted);
    await expect(restored.getByText(/1 recovered document/)).toBeVisible();
    await setArchive(stale, encrypted);
    await expect(stale.getByText("Restore requires an empty local vault.")).toBeVisible();
    await restored.getByRole("button", { name: "Type passphrase" }).click();
    await restored.getByLabel("Vault passphrase", { exact: true }).fill(phrase);
    await restored.getByRole("button", { name: "Unlock vault" }).click();
    await expect(
      restored.getByRole("button", { name: /rotated-two-page \(recovered copy\)/ }),
    ).toBeVisible();
    const copy = await editable(restored);
    expect(copy.originalPdf).toBe(original.originalPdf);
    expect(copy.document.pages).toEqual(original.document.pages);
    expect(copy.document.pages[0]?.texts[0]?.text).toBe(note);
    expect(copy.document.id).not.toBe(original.document.id);
    expect(copy.document.pdfAssetId).not.toBe(original.document.pdfAssetId);
    expect(copy.document.notebookId).not.toBe(original.document.notebookId);
  } finally {
    await target.close();
  }
});
