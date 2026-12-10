import { expect, test } from "bun:test";
import type { SQL } from "bun";
import {
  migrationUrl,
  requireLocalFixtureDatabase,
  withDatabase,
} from "../../apps/api/db/connection";
import { migrate } from "../../apps/api/db/migrate";
import { localLogins, seedLocalAccounts } from "../../apps/api/db/seed";

const fixturePassword = Bun.env.LOCAL_SEED_PASSWORD;
if (!fixturePassword) {
  throw new Error("Set LOCAL_SEED_PASSWORD for the fixtures.");
}

interface FixtureRow {
  id: string;
  login_key: string;
  password_phc: string;
}

const testDatabaseUrl =
  Bun.env.TEST_DATABASE_URL ?? new URL("/notebook_test", migrationUrl()).href;
requireLocalFixtureDatabase(testDatabaseUrl, true);

function readFixtures(database: SQL) {
  return database<FixtureRow[]>`
    SELECT accounts.id, login_key, password_phc
    FROM identity.accounts AS accounts
    JOIN identity.credentials ON owner_id = accounts.id
    WHERE login_key IN (${localLogins[0]}, ${localLogins[1]})
    ORDER BY login_key
  `;
}

test("concurrent migrations and repeated seeds preserve identities and credentials", async () => {
  await Promise.all([
    withDatabase(testDatabaseUrl, migrate),
    withDatabase(testDatabaseUrl, migrate),
  ]);

  await Promise.all([
    seedLocalAccounts(testDatabaseUrl, fixturePassword),
    seedLocalAccounts(testDatabaseUrl, fixturePassword),
  ]);

  const initial = await withDatabase(testDatabaseUrl, readFixtures);

  expect(initial.map((row) => row.login_key)).toEqual([...localLogins]);
  for (const row of initial) {
    expect(row.password_phc).toStartWith("$argon2id$");
    expect(await Bun.password.verify(fixturePassword, row.password_phc)).toBe(true);
  }

  await seedLocalAccounts(testDatabaseUrl, "A different local fixture password");
  expect(await withDatabase(testDatabaseUrl, readFixtures)).toEqual(initial);
}, 30_000);

test("seed rejects targets outside the local fixture databases", async () => {
  await expect(
    seedLocalAccounts("postgres://db.example.test/notebook_dev"),
  ).rejects.toThrow("local notebook");
});
