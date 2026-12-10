import { expect, type Page, test } from "@playwright/test";
import { signIn, sync } from "./support/browser-vault";
import { isolatedSyncServer } from "./support/sync-server";

const title = "Calculus workbook";
const notebook = "Spring term";
const folder = "Mathematics";
const note = "Surface integral before restoration";
const subject = "private-study-client";

async function editAndSearch(page: Page) {
  await page.getByRole("button", { name: "New document" }).click();
  await page.getByLabel("Document title").fill(title);
  await page.getByLabel("Notebook name").fill(notebook);
  await page.getByLabel("Folder", { exact: true }).fill(folder);
  await page.getByRole("button", { name: "Create document" }).click();
  await sync(page);
  await page.getByRole("button", { name: new RegExp(title) }).click();
  const editor = page.getByRole("region", { name: "Page editor" });
  await expect(editor).toBeVisible();
  const editorUrl = page.url();
  expect(new URL(editorUrl).hash).toMatch(/^#\/documents\/.+\/pages\/.+$/);
  await page.goBack();
  await expect(page.getByRole("article")).toBeVisible();
  await page.goForward();
  await expect(editor).toBeVisible();
  await expect(page).toHaveURL(editorUrl);
  await page.getByRole("button", { name: "Keyboard", exact: true }).click();
  await page.getByRole("button", { name: "Place text on page" }).press("Enter");
  await page.getByRole("textbox", { name: "Page text" }).fill(note);
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await expect(page.getByText("Saved on this device", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Library", exact: true }).click();
  await sync(page);
  const sidebar = page.getByRole("complementary", { name: "Library navigation" });
  await expect(sidebar.getByRole("heading", { name: folder })).toBeVisible();
  await sidebar.getByRole("button", { name: notebook }).click();
  await page.getByRole("button", { name: "Search", exact: true }).click();
  const search = page.getByRole("searchbox");
  await search.fill("No such topic");
  await expect(page.getByRole("article")).toHaveCount(0);
  await search.fill("surface integral");
  await expect(page.getByRole("article")).toHaveCount(1);
  await page.getByRole("button", { name: "Search", exact: true }).click();
}
async function verifyGrant(page: Page) {
  await page.getByText("Integration access", { exact: true }).click();
  await page.getByLabel("OAuth subject").fill(subject);
  await page.getByRole("checkbox", { name: notebook }).check();
  await page.getByRole("checkbox", { name: "pages:read", exact: true }).check();
  const [granted] = await Promise.all([
    page.waitForResponse(
      (response) =>
        response.url().endsWith("/integrations/grants") &&
        response.request().method() === "POST",
    ),
    page.getByRole("button", { name: "Grant access" }).click(),
  ]);
  expect(granted.status()).toBe(201);
  await expect(page.getByText(subject, { exact: true })).toBeVisible();
  await expect(page.getByText(`pages:read · ${notebook}`, { exact: true })).toBeVisible();
  const [revoked] = await Promise.all([
    page.waitForResponse(
      (response) =>
        response.url().endsWith("/revoke") && response.request().method() === "POST",
    ),
    page.getByRole("button", { name: "Revoke access" }).click(),
  ]);
  expect(revoked.status()).toBe(204);
  await expect(page.getByText("Revoked", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Revoke access" })).toHaveCount(0);
}
test("a signed-in owner restores a revision, checks the generated preview and grants then revokes notebook access", async ({
  browser,
  browserName,
  baseURL,
}) => {
  test.setTimeout(90000);
  const secureLoopback = browserName === "webkit";
  const server = await isolatedSyncServer(baseURL, secureLoopback);
  const context = await browser.newContext({ ignoreHTTPSErrors: secureLoopback });

  try {
    const page = await context.newPage();
    await signIn(page, server);
    await editAndSearch(page);
    await page.getByRole("button", { name: "Details", exact: true }).click();
    const history = page.getByText("Server history", { exact: true });
    await history.click();
    const second = page.getByRole("listitem").filter({ hasText: /^Revision 2 · owner/ });
    const check = second.getByRole("button", { name: "Check preview" });
    await check.click();
    await expect(
      page.getByText("Revision 2 is synced. Its preview is pending."),
    ).toBeVisible();
    server.startPreviews();
    await expect(async () => {
      await check.click();
      await expect(
        page.getByText("First-page preview ready for revision 2."),
      ).toBeVisible({ timeout: 750 });
    }).toPass({ timeout: 15000 });
    await page.getByRole("button", { name: "Restore revision 1", exact: true }).click();
    await expect(page.getByText(/Restoring revision 1\./)).toBeVisible();
    await sync(page);
    await history.click();
    await history.click();
    for (const revision of [1, 2, 3]) {
      await expect(
        page.getByRole("button", { name: `Restore revision ${revision}`, exact: true }),
      ).toBeVisible();
    }
    await page.getByRole("button", { name: new RegExp(title) }).click();
    await expect(page.getByTestId("ink-canvas")).toHaveAttribute("data-text-count", "0");
    await page.getByRole("button", { name: "Library", exact: true }).click();
    await verifyGrant(page);
  } finally {
    try {
      await context.close();
    } finally {
      await server.close();
    }
  }
});
