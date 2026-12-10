import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import type { NotebookDocument } from "../../packages/document-model/src/index";
import { phrase, signIn, signInToSync, sync, unlock } from "./support/browser-vault";
import { download } from "./support/download";
import { holdDocumentWrites } from "./support/hold-document-writes";
import { isolatedSyncServer } from "./support/sync-server";

const sample = join(import.meta.dir, "fixtures", "rotated-two-page.pdf");
const note = "Margin note from the source vault";

async function editable(page: Page) {
  const card = page.getByRole("article").filter({ hasText: "rotated-two-page" });
  await expect(card).toHaveCount(1);
  await card.getByRole("button", { name: "Details", exact: true }).tap();
  const bytes = await download(page, "Export editable copy", "tap");
  await card.getByRole("button", { name: "Details", exact: true }).tap();
  return JSON.parse(bytes.toString("utf8")) as {
    document: NotebookDocument;
    originalPdf: string;
  };
}

async function readVaultState() {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open("notebook-local-v1");
    open.onerror = () => reject(open.error);
    open.onsuccess = () => resolve(open.result);
  });

  const tx = db.transaction([...db.objectStoreNames]);
  function read<T>(request: IDBRequest<T>) {
    return new Promise<T>((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }
  const stores = ["documents", "assets", "remotes", "pending"];

  try {
    const [header, keys] = await Promise.all([
      read(tx.objectStore("header").get("local")) as Promise<
        | {
            vaultId: string;
            timeline: string;
            ownerId: string;
            cursor: string;
          }
        | undefined
      >,
      Promise.all(stores.map((table) => read(tx.objectStore(table).getAllKeys()))),
    ]);

    const binding = header && {
      vaultId: header.vaultId,
      timeline: header.timeline,
      ownerId: header.ownerId,
      cursor: header.cursor,
    };
    return { binding, keys };
  } finally {
    db.close();
  }
}

test("an existing vault can reopen offline until it is explicitly locked", async ({
  page,
  context,
}) => {
  await page.goto("/");
  await unlock(page);
  await page.getByRole("button", { name: "New document" }).click();
  await page.getByLabel("Document title").fill("Study notes");
  await page.getByRole("button", { name: "Create document" }).click();
  const noteCard = page.getByRole("button", { name: /^Study notes,/ });
  await noteCard.click();
  await expect(page.getByText("Saved on this device", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Library", exact: true }).click();
  await page.getByRole("button", { name: "Lock vault" }).click();
  await page.getByRole("button", { name: "Type passphrase" }).click();
  await page.getByLabel("Vault passphrase").fill(phrase);
  await page.getByLabel("Open automatically on this device").check();
  await page.getByRole("button", { name: "Unlock vault" }).click();
  await expect(page.getByRole("button", { name: "New document" })).toBeVisible();
  await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));

  await context.setOffline(true);
  await page.reload();
  await expect(noteCard).toBeVisible();

  await page.getByRole("button", { name: "Lock vault" }).click();
  const locked = page.getByRole("heading", { name: "Your vault is locked" });
  await expect(locked).toBeVisible();
  await page.reload();
  await expect(locked).toBeVisible();
  await unlock(page, true);
});

test("transfer opens the same annotated vault in another install and both can sync its pending edit", async ({
  browser,
  browserName,
  baseURL,
}) => {
  test.setTimeout(90000);
  const secure = browserName === "webkit";
  const server = await isolatedSyncServer(baseURL, secure);
  const options = {
    hasTouch: true,
    isMobile: true,
    serviceWorkers: "block" as const,
    viewport: { width: 820, height: 1180 },
    ignoreHTTPSErrors: secure,
  };

  const source = await browser.newContext(options);
  const target = await browser.newContext(options);

  try {
    const safari = await source.newPage();
    const installed = await target.newPage();
    await signIn(safari, server, true, "tap");
    await safari.locator('input[type="file"]').setInputFiles(sample);
    await safari.getByRole("button", { name: /rotated-two-page/ }).tap();
    await safari.getByRole("button", { name: "Keyboard", exact: true }).press("Enter");
    await safari.getByRole("button", { name: "Place text on page" }).press("Enter");
    await safari.getByRole("textbox", { name: "Page text" }).fill(note);
    await safari.getByRole("button", { name: "Done" }).press("Enter");
    await safari.getByRole("button", { name: "Library", exact: true }).press("Enter");
    await sync(safari, "tap");

    const lock = await safari.evaluateHandle(holdDocumentWrites);
    await safari.getByRole("button", { name: "Favorite", exact: true }).tap();
    await safari.getByRole("button", { name: "Open library navigation" }).tap();
    const ready = safari.waitForEvent("download");
    await safari.getByRole("button", { name: "Transfer vault", exact: true }).tap();
    await lock.evaluate((gate) => gate.release());
    const file = await ready;
    expect(file.suggestedFilename()).toMatch(/\.notebook-vault$/);
    const path = await file.path();
    if (!path) {
      throw new Error("The vault transfer was not downloaded.");
    }
    const buffer = Buffer.from(await Bun.file(path).arrayBuffer());
    for (const secret of [phrase, note, "(Original vector text) Tj"]) {
      expect(buffer.includes(Buffer.from(secret))).toBe(false);
    }
    await safari.getByRole("button", { name: "Close library navigation" }).tap();
    const originalVault = await safari.evaluate(readVaultState);
    expect(originalVault.binding?.vaultId).toBeTruthy();
    expect(originalVault.binding?.timeline).toBeTruthy();
    const original = await editable(safari);
    expect(original.document.favorite).toBe(true);
    expect(original.document.pages[0]?.texts[0]?.text).toBe(note);
    expect(original.originalPdf).toBe((await Bun.file(sample).bytes()).toBase64());

    await installed.goto(server.origin);
    await installed
      .getByRole("button", { name: "Open existing vault", exact: true })
      .tap();
    const archive = installed.getByLabel("Vault transfer file");
    const passphrase = installed.getByLabel("Original vault passphrase");
    const open = installed.getByRole("button", { name: "Open vault", exact: true });
    await archive.setInputFiles({
      name: file.suggestedFilename(),
      mimeType: "application/octet-stream",
      buffer,
    });
    await passphrase.fill("Incorrect device passphrase");
    await open.tap();
    await expect(installed.getByRole("alert")).toBeVisible();
    expect(await installed.evaluate(readVaultState)).toEqual({
      binding: undefined,
      keys: [[], [], [], []],
    });
    const damaged = Buffer.from(buffer);
    damaged[damaged.length - 1] = (damaged[damaged.length - 1] ?? 0) ^ 1;
    await archive.setInputFiles({
      name: file.suggestedFilename(),
      mimeType: "application/octet-stream",
      buffer: damaged,
    });
    await passphrase.fill(phrase);
    await open.tap();
    await expect(open).toBeEnabled();
    await expect(installed.getByRole("alert")).toBeVisible();
    expect(await installed.evaluate(readVaultState)).toEqual({
      binding: undefined,
      keys: [[], [], [], []],
    });
    await archive.setInputFiles({
      name: file.suggestedFilename(),
      mimeType: "application/octet-stream",
      buffer,
    });
    await passphrase.fill(phrase);
    await open.tap();
    await expect(installed.getByRole("button", { name: "New document" })).toBeVisible();
    expect(await installed.evaluate(readVaultState)).toEqual(originalVault);
    expect(await editable(installed)).toEqual(original);
    await expect(
      installed.getByRole("button", { name: "Sign in to sync" }),
    ).toBeVisible();
    await signInToSync(installed, server, false, "tap");

    const prior = server.writeAttempts.length;
    await sync(installed, "tap");
    await sync(safari, "tap");
    const attempts = server.writeAttempts.slice(prior);
    expect(attempts).toHaveLength(2);
    expect(new Set(attempts).size).toBe(1);
    expect(await editable(safari)).toEqual(original);
    expect(await editable(installed)).toEqual(original);
  } finally {
    await Promise.allSettled([source.close(), target.close()]);
    await server.close();
  }
});
