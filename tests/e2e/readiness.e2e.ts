import { expect, test } from "@playwright/test";

test("shows readiness from the API and PostgreSQL", async ({ page }) => {
  await page.goto("/");

  await expect(
    page.getByRole("heading", { name: "Notebook", level: 1, exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("status")).toHaveText("Service ready");
});

test("reports an unavailable service when the readiness request fails", async ({
  page,
}) => {
  await page.route("**/api/ready", (route) => route.fulfill({ status: 503 }));

  await page.goto("/");

  await expect(page.getByRole("status")).toHaveText("Service unavailable");
});
