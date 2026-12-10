import { localPassword, setting } from "../src/config/environment";
import { migrationUrl, requireLocalFixtureDatabase, withDatabase } from "./connection";

export const localLogins = ["owner@example.test", "reviewer@example.test"] as const;

export async function seedLocalAccounts(
  url: string,
  password = Bun.env.LOCAL_SEED_PASSWORD,
): Promise<void> {
  requireLocalFixtureDatabase(url);
  const secret = setting("LOCAL_SEED_PASSWORD", localPassword, password);

  const credentials: { login: string; hash: string }[] = [];
  for (const login of localLogins) {
    const hash = await Bun.password.hash(secret, {
      algorithm: "argon2id",
      memoryCost: 65_536,
      timeCost: 3,
    });

    credentials.push({ login, hash });
  }

  await withDatabase(url, async (database) => {
    await database.begin(async (transaction) => {
      for (const { login, hash } of credentials) {
        // Only write credentials for accounts inserted by this transaction.
        await transaction`
          WITH created AS (
            INSERT INTO identity.accounts (login_key)
            VALUES (${login})
            ON CONFLICT (login_key) DO NOTHING
            RETURNING id
          )
          INSERT INTO identity.credentials (owner_id, password_phc)
          SELECT id, ${hash} FROM created
        `;
      }
    });
  });
}

if (import.meta.main) {
  await seedLocalAccounts(migrationUrl());
}
