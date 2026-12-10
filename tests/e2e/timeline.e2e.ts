import { expect, type Page, test } from "@playwright/test";
import { readArchive } from "../../apps/web/src/shared/local-data/recovery-format";
import { phrase, signIn, sync, unlock } from "./support/browser-vault";
import { download } from "./support/download";
import { isolatedSyncServer } from "./support/sync-server";

const confirmed = {
  title: "Published lesson",
  text: "Confirmed integral on the original server history",
};

const pending = {
  title: "Offline worksheet",
  text: "Pending geometry exercise written before the restore",
};

async function createNote(page: Page, note: typeof confirmed) {
  await page.getByRole("button", { name: "New document" }).click();
  await page.getByLabel("Document title").fill(note.title);
  await page.getByRole("button", { name: "Create document" }).click();
  await page.getByRole("button", { name: new RegExp(note.title) }).click();
  await page.getByRole("button", { name: "Keyboard", exact: true }).click();
  await page.getByRole("button", { name: "Place text on page" }).press("Enter");
  await page.getByRole("textbox", { name: "Page text" }).fill(note.text);
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await expect(page.getByText("Saved on this device", { exact: true })).toBeVisible();
  const documentId = new URL(page.url()).hash.split("/")[2];
  expect(documentId).toMatch(/^[a-f0-9-]{36}$/);
  await page.getByRole("button", { name: "Library", exact: true }).click();
  return documentId;
}
async function archive(page: Page) {
  await page.getByRole("button", { name: "Lock vault" }).click();
  await page.getByText("Encrypted vault recovery", { exact: true }).click();
  return download(page, "Download encrypted archive");
}
async function searchBoth(page: Page, recovered = false) {
  await page.getByRole("button", { name: "Search", exact: true }).click();
  for (const note of [confirmed, pending]) {
    await page.getByRole("searchbox").fill(note.text);
    const result = page.getByRole("article");
    await expect(result).toHaveCount(1);
    await expect(
      result.getByText(recovered ? `${note.title} (recovered copy)` : note.title, {
        exact: true,
      }),
    ).toBeVisible();
  }
  await page.getByRole("button", { name: "Search", exact: true }).click();
}
test("a restored server history pauses synchronization and preserves acknowledged notes and pending operations", async ({
  browser,
  baseURL,
  browserName,
}) => {
  test.setTimeout(90000);
  const secure = browserName === "webkit";
  const server = await isolatedSyncServer(baseURL, secure);
  const original = await browser.newContext({ ignoreHTTPSErrors: secure });
  const recovery = await browser.newContext({ ignoreHTTPSErrors: secure });

  try {
    const page = await original.newPage();
    await signIn(page, server);
    const syncedId = await createNote(page, confirmed);
    await sync(page);
    const attempts = [...server.writeAttempts];
    expect(attempts.length).toBeGreaterThan(0);

    await original.setOffline(true);
    const pendingId = await createNote(page, pending);
    const before = await archive(page);
    const { records } = await readArchive(new Blob([new Uint8Array(before)]));
    expect(records.filter((r) => r.table === "remotes").map((r) => r.id)).toEqual([
      syncedId,
    ]);
    expect(records.filter((r) => r.table === "pending").map((r) => r.documentId)).toEqual(
      [pendingId],
    );
    await server.rotateTimeline();
    await unlock(page, true);
    await original.setOffline(false);
    await page.getByRole("button", { name: "Sync now" }).click();
    await expect(
      page.getByText(/Sync paused because the server history changed/),
    ).toBeVisible();
    expect(server.writeAttempts).toEqual(attempts);
    await searchBoth(page);
    const after = await archive(page);
    expect(after.equals(before)).toBe(true);

    const fresh = await recovery.newPage();
    await fresh.goto(server.origin);
    await fresh.getByText("Encrypted vault recovery", { exact: true }).click();
    await fresh.getByLabel("Encrypted archive", { exact: true }).setInputFiles({
      name: "preserved.vault",
      mimeType: "application/octet-stream",
      buffer: after,
    });
    await fresh.getByLabel("Original vault passphrase").fill(phrase);
    await fresh.getByRole("button", { name: "Restore encrypted archive" }).click();
    await expect(fresh.getByText(/2 recovered documents/)).toBeVisible();
    await unlock(fresh, true);
    await searchBoth(fresh, true);
    expect(server.writeAttempts).toEqual(attempts);
  } finally {
    try {
      await Promise.allSettled([original.close(), recovery.close()]);
    } finally {
      await server.close();
    }
  }
});
