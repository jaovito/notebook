import { expect, type Page, test } from "@playwright/test";
import { phrase, signIn, sync, unlock } from "./support/browser-vault";
import { isolatedSyncServer, publicShell } from "./support/sync-server";

const title = "Cross-device study";

function card(page: Page, name = title) {
  return page.getByRole("article").filter({ has: page.getByText(name, { exact: true }) });
}
async function write(page: Page, text: string) {
  await card(page)
    .getByRole("button", { name: new RegExp(title) })
    .click();
  await page.getByRole("button", { name: "Keyboard", exact: true }).click();
  await page.getByRole("button", { name: "Place text on page" }).press("Enter");
  await page.getByRole("textbox", { name: "Page text" }).fill(text);
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await expect(page.getByText("Saved on this device", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Library", exact: true }).click();
}
async function textCount(page: Page, name: string, count: number) {
  await card(page, name)
    .getByRole("button", { name: new RegExp(title) })
    .click();
  await expect(page.getByTestId("ink-canvas")).toHaveAttribute(
    "data-text-count",
    String(count),
  );
  await page.getByRole("button", { name: "Library", exact: true }).click();
}
test("two encrypted vaults merge independent edits, retry a lost commit and recover an offline edit after a deletion", async ({
  browser,
  baseURL,
  browserName,
}) => {
  test.setTimeout(120000);
  // WebKit requires TLS for Secure cookies. Chromium trusts its loopback origin for
  // both Secure cookies and offline workers and rejects untrusted worker certificates.
  const secureLoopback = browserName === "webkit";
  const server = await isolatedSyncServer(baseURL, secureLoopback);
  const first = await browser.newContext({ ignoreHTTPSErrors: secureLoopback });
  const second = await browser.newContext({ ignoreHTTPSErrors: secureLoopback });
  const a = await first.newPage();
  const b = await second.newPage();

  try {
    await signIn(a, server, true);
    await signIn(b, server);
    await a.getByRole("button", { name: "New document" }).click();
    await a.getByLabel("Document title").fill(title);
    await a.getByRole("button", { name: "Create document" }).click();
    await expect(card(a)).toBeVisible();
    server.loseNextAcknowledgement();
    await a.getByRole("button", { name: "Sync now" }).click();
    await expect(a.getByText(/HTTP 502/)).toBeVisible();
    await sync(a);
    expect(server.writeAttempts).toHaveLength(2);
    expect(server.writeAttempts[1]).toBe(server.writeAttempts[0]);
    await sync(b);
    await expect(card(b)).toHaveCount(1);

    await b.evaluate(async () => {
      await navigator.serviceWorker.ready;
      if (!navigator.serviceWorker.controller) {
        await new Promise<void>((resolve) =>
          navigator.serviceWorker.addEventListener("controllerchange", () => resolve(), {
            once: true,
          }),
        );
      }
    });
    await second.setOffline(true);
    await write(b, "Independent offline note");
    await b.reload({ waitUntil: "domcontentloaded" });
    await unlock(b, true);
    await textCount(b, title, 1);
    await write(a, "Independent online note");
    await sync(a);
    await second.setOffline(false);
    await sync(b);
    await sync(a);
    await textCount(a, title, 2);
    await textCount(b, title, 2);

    await second.setOffline(true);
    await write(b, "Edit during deletion");
    await card(a).getByRole("button", { name: "Details" }).click();
    await card(a).getByRole("button", { name: "Move to trash" }).click();
    await sync(a);
    await second.setOffline(false);
    await sync(b);
    await sync(a);
    const recovery = `${title} (recovered copy)`;
    await textCount(a, recovery, 3);
    await a.getByRole("button", { name: "Trash", exact: true }).click();
    await expect(card(a)).toBeVisible();
    await card(a).getByRole("button", { name: "Restore", exact: true }).click();
    await sync(a);
    await sync(b);
    await textCount(b, title, 2);
    await textCount(b, recovery, 3);
  } finally {
    try {
      await Promise.allSettled([first.close(), second.close()]);
    } finally {
      await server.close();
    }
  }
});

test("a waiting shell update preserves pending edits across activation and a damaged local envelope stays intact", async ({
  page,
  context,
  baseURL,
}) => {
  test.setTimeout(60000);
  const shell = publicShell(baseURL);
  let update = false;
  const server = Bun.serve({
    hostname: "localhost",
    port: 0,
    async fetch(request) {
      const response = await shell(request);
      if (!update || new URL(request.url).pathname !== "/sw.js") {
        return response;
      }
      const script = await response.text();
      const next = script.replaceAll(
        /notebook-shell-[a-f0-9]{20}/g,
        "notebook-shell-update-fixture",
      );
      if (next === script) {
        return new Response(
          "A production build with a versioned offline shell is required.",
          { status: 503 },
        );
      }
      return new Response(next, {
        headers: { "Content-Type": "text/javascript", "Cache-Control": "no-store" },
      });
    },
  });

  try {
    await page.goto(server.url.origin);
    await unlock(page);
    await page.getByRole("button", { name: "New document" }).click();
    await page.getByLabel("Document title").fill(title);
    await page.getByRole("button", { name: "Create document" }).click();
    await write(page, "Locally confirmed before the update");
    await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
    update = true;
    await page.evaluate(async () => {
      const registration = await navigator.serviceWorker.ready;
      await registration.update();
    });
    await expect
      .poll(() =>
        page.evaluate(async () => (await navigator.serviceWorker.ready).waiting?.state),
      )
      .toBe("installed");
    await textCount(page, title, 1);
    await page.close();

    const reopened = await context.newPage();
    await reopened.goto(server.url.origin);
    await unlock(reopened, true);
    await textCount(reopened, title, 1);
    await expect
      .poll(() => reopened.evaluate(() => caches.keys()))
      .toEqual(["notebook-shell-update-fixture"]);
    const pendingBefore = await reopened.evaluate(inspectLocalCopy, "damage" as const);
    expect(pendingBefore.pending).toBeGreaterThan(0);
    await reopened.reload();
    await reopened.getByRole("button", { name: "Type passphrase" }).click();
    await reopened.getByLabel("Vault passphrase").fill(phrase);
    await reopened.getByRole("button", { name: "Unlock vault" }).click();
    await expect(reopened.getByRole("alert")).toBeVisible();
    await expect(reopened.getByRole("button", { name: "New document" })).toHaveCount(0);
    expect(await reopened.evaluate(inspectLocalCopy, "inspect" as const)).toEqual(
      pendingBefore,
    );
    await reopened.evaluate(inspectLocalCopy, "repair" as const);
    const unlockButton = reopened.getByRole("button", { name: "Unlock vault" });
    if (!(await unlockButton.isVisible())) {
      await reopened.getByRole("button", { name: "Type passphrase" }).click();
    }
    await reopened.getByLabel("Vault passphrase").fill(phrase);
    await unlockButton.click();
    await textCount(reopened, title, 1);
  } finally {
    await server.stop(true);
  }
});

// Runs only in the disposable origin created for this test. Flipping the same bit twice
// permits verification that the failed unlock leaves the original encrypted row in place.
async function inspectLocalCopy(mode: "damage" | "inspect" | "repair") {
  const database = await new Promise<IDBDatabase>((resolve, reject) => {
    const opening = indexedDB.open("notebook-local-v1");
    opening.onsuccess = () => resolve(opening.result);
    opening.onerror = () => reject(opening.error);
  });

  try {
    return await new Promise<{ pending: number; ciphertext: string }>(
      (resolve, reject) => {
        const tx = database.transaction(["documents", "pending"], "readwrite");
        const store = tx.objectStore("documents");
        const request = store.openCursor();
        const pending = tx.objectStore("pending").count();
        let ciphertext = "";
        request.onsuccess = () => {
          const cursor = request.result;
          if (!cursor) {
            tx.abort();
            return;
          }
          const row = cursor.value as { envelope: { ciphertext: ArrayBuffer } };
          const bytes = new Uint8Array(row.envelope.ciphertext);
          if (mode !== "inspect") {
            bytes[0] = (bytes[0] ?? 0) ^ 1;
            cursor.update(row);
          }
          ciphertext = Array.from(bytes).join(",");
        };
        tx.oncomplete = () => resolve({ pending: pending.result, ciphertext });
        tx.onabort = () =>
          reject(tx.error ?? new Error("Could not inspect the test vault."));
      },
    );
  } finally {
    database.close();
  }
}
