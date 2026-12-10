import { expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { apiSettings } from "./api-settings";
import { databaseUrl } from "./environment";

test("PostgreSQL URLs escape development credentials and use separate local roles", () => {
  const secret = "test-local@p:a/%#?";
  const env = {
    NOTEBOOK_DB_ADMIN_PASSWORD: secret,
    NOTEBOOK_APP_PASSWORD: secret,
    DB_HOST_PORT: "32123",
  };

  const runtime = new URL(databaseUrl(env));
  const migration = new URL(databaseUrl(env, true));
  expect(decodeURIComponent(runtime.password)).toBe(secret);
  expect(runtime.port).toBe("32123");
  expect(runtime.username).toBe("notebook_app");
  expect(migration.username).toBe("notebook_admin");
});

test("production rejects missing role credentials and invalid database URLs without exposing input", async () => {
  expect(() =>
    databaseUrl({
      NODE_ENV: "production",
      NOTEBOOK_APP_PASSWORD: "irrelevant-local-credential",
    }),
  ).toThrow("DATABASE_URL");
  expect(() => databaseUrl({ NODE_ENV: "production" }, true)).toThrow(
    "MIGRATION_DATABASE_URL",
  );
  expect(() =>
    databaseUrl({ NODE_ENV: "production", DATABASE_URL: "postgres://role@db/name" }),
  ).toThrow("DATABASE_URL");
  const candidate = "private-marker@not-a-postgres-url";
  await expect(apiSettings({ DATABASE_URL: candidate })).rejects.toThrow(
    /^Missing or invalid DATABASE_URL\.$/,
  );
  expect(() =>
    databaseUrl({
      NODE_ENV: "production",
      DATABASE_URL: "postgres://role:notebook_local_fixture@db/name",
    }),
  ).toThrow("DATABASE_URL");
});

test("startup rejects malformed security flags, insecure origins and corrupted keyrings by name", async () => {
  const env = { DATABASE_URL: "postgres://runtime@db/notebook" };
  await expect(apiSettings({ ...env, NODE_ENV: "prod" })).rejects.toThrow("NODE_ENV");
  await expect(apiSettings({ ...env, MCP_ENABLED: "yes" })).rejects.toThrow(
    "MCP_ENABLED",
  );
  await expect(apiSettings({ ...env, NOTEBOOK_TRUSTED_PROXY_IP: "*" })).rejects.toThrow(
    "NOTEBOOK_TRUSTED_PROXY_IP",
  );
  await expect(
    apiSettings({ ...env, NOTEBOOK_LISTEN_DATABASE_URL: "https://db.example.test" }),
  ).rejects.toThrow("NOTEBOOK_LISTEN_DATABASE_URL");
  const path = await mkdtemp(join(tmpdir(), "notebook-invalid-keyring-"));

  try {
    const file = join(path, "broken.json");
    await writeFile(file, "secret-material-which-must-never-appear-in-an-error", {
      mode: 0o600,
    });
    await expect(apiSettings({ ...env, NOTEBOOK_KEYRING_FILE: file })).rejects.toThrow(
      /^Invalid NOTEBOOK_KEYRING_FILE\./,
    );
  } finally {
    await rm(path, { recursive: true, force: true });
  }
});
