import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./tests/e2e",
  testMatch: "**/*.e2e.ts",
  forbidOnly: true,
  workers: 3,
  reporter: "list",
  use: {
    baseURL:
      process.env.E2E_BASE_URL ?? `http://127.0.0.1:${process.env.WEB_PORT ?? 45173}`,
    trace: "retain-on-failure",
  },
  projects: [
    { name: "chromium", use: { browserName: "chromium" } },
    { name: "webkit", use: { browserName: "webkit" } },
  ],
});
