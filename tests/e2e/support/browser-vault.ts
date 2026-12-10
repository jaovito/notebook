import { expect, type Page } from "@playwright/test";
import { testFactor } from "../../../apps/api/tests/test-factor";
import type { isolatedSyncServer } from "./sync-server";

type ServerFixture = Awaited<ReturnType<typeof isolatedSyncServer>>;
export const phrase = "Temporary local vault phrase";

export async function unlock(
  page: Page,
  existing = false,
  action: "tap" | "click" = "click",
) {
  const setup = page.getByRole("button", {
    name: existing ? "Type passphrase" : "Set up local vault",
  });
  await setup[action]();
  await page.getByLabel("Vault passphrase").fill(phrase);
  const confirm = page.getByRole("button", {
    name: existing ? "Unlock vault" : "Create vault",
  });
  await confirm[action]();
  await expect(page.getByRole("button", { name: "New document" })).toBeVisible();
}
export async function signIn(
  page: Page,
  server: ServerFixture,
  previousStep = false,
  action: "tap" | "click" = "click",
) {
  await page.goto(server.origin);
  await unlock(page, false, action);
  await signInToSync(page, server, previousStep, action);
}

export async function signInToSync(
  page: Page,
  server: ServerFixture,
  previousStep = false,
  action: "tap" | "click" = "click",
) {
  await page.getByRole("button", { name: "Sign in to sync" })[action]();
  await page.getByLabel("Account email").fill(server.owner.login);
  await page.getByLabel("Password", { exact: true }).fill(server.owner.password);
  await page.getByRole("button", { name: "Continue" })[action]();
  const code = page.getByLabel("Authenticator code");
  await expect(code).toBeVisible();
  if (previousStep && Date.now() % 30000 > 27500) {
    await Bun.sleep(30000 - (Date.now() % 30000));
  }
  await code.fill(testFactor(server.owner.uri, Date.now() - (previousStep ? 30000 : 0)));
  await page.getByRole("button", { name: "Continue" })[action]();
  await expect(page.getByRole("button", { name: "Sync now" })).toBeVisible();
}

export async function sync(page: Page, action: "tap" | "click" = "click") {
  const [, response] = await Promise.all([
    page.getByRole("button", { name: "Sync now" })[action](),
    page.waitForResponse((r) => r.url().includes("/v1/sync/changes?") && r.ok()),
  ]);
  await response.finished();
  await expect(page.getByText("Data synced", { exact: true })).toBeVisible();
}
