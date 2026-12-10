import type { Page } from "@playwright/test";

export async function download(
  page: Page,
  name: string,
  action: "tap" | "click" = "click",
) {
  const [file] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name, exact: true })[action](),
  ]);

  const path = await file.path();
  if (!path) {
    throw new Error("The browser could not save the file.");
  }
  return Buffer.from(await Bun.file(path).arrayBuffer());
}
