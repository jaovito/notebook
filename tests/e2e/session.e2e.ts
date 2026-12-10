import { expect, test } from "@playwright/test";
import { testFactor } from "../../apps/api/tests/test-factor";
import { signIn, sync } from "./support/browser-vault";
import { isolatedSyncServer } from "./support/sync-server";

test("confirmed offline changes survive an invalidated web session and sync after fresh MFA", async ({
  browser,
  baseURL,
  browserName,
}) => {
  test.setTimeout(60000);
  const tls = browserName === "webkit";
  const server = await isolatedSyncServer(baseURL, tls);
  const context = await browser.newContext({ ignoreHTTPSErrors: tls });

  try {
    const page = await context.newPage();
    await signIn(page, server, true);
    const credentials = await page.evaluate(async () => {
      const res = await fetch("/api/v1/auth/session", { credentials: "same-origin" });
      return ((await res.json()) as { csrfToken: string }).csrfToken;
    });
    await context.setOffline(true);
    await page.getByRole("button", { name: "New document" }).click();
    await page.getByLabel("Document title").fill("Offline after sign-in");
    await page.getByRole("button", { name: "Create document" }).click();
    await page.getByRole("button", { name: /Offline after sign-in/ }).click();
    await expect(page.getByText("Saved on this device", { exact: true })).toBeVisible();
    const id = new URL(page.url()).hash.split("/")[2];
    if (!id) {
      throw new Error("Missing open document ID.");
    }
    // End this test session on the server while the browser's network is disconnected.
    const logout = await context.request.post(`${server.origin}/api/v1/auth/logout`, {
      headers: { Origin: server.origin, "X-CSRF-Token": credentials },
      data: {},
    });
    expect(logout.status()).toBe(204);
    await page.getByRole("button", { name: "Library", exact: true }).click();
    await context.setOffline(false);
    await page.getByRole("button", { name: "Sign in to sync" }).click();
    await page.getByLabel("Account email").fill(server.owner.login);
    await page.getByLabel("Password", { exact: true }).fill(server.owner.password);
    await page.getByRole("button", { name: "Continue" }).click();
    await page.getByLabel("Authenticator code").fill(testFactor(server.owner.uri));
    await page.getByRole("button", { name: "Continue" }).click();
    await sync(page);
    await expect(
      page.getByRole("button", { name: /Offline after sign-in/ }),
    ).toBeVisible();
    const saved = await context.request.get(
      `${server.origin}/api/v1/documents/${encodeURIComponent(id)}`,
    );
    expect(saved.status()).toBe(200);
    expect(await saved.json()).toMatchObject({
      revision: 1,
      document: { id, title: "Offline after sign-in" },
    });
  } finally {
    try {
      await context.close();
    } finally {
      await server.close();
    }
  }
});
