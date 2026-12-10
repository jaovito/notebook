import { migrationUrl, requireLocalFixtureDatabase, withDatabase } from "./connection";
import { initializeLocalKeyring } from "./initialize-keyring";
import { migrate } from "./migrate";
import { seedLocalAccounts } from "./seed";

const url = migrationUrl();

requireLocalFixtureDatabase(url);
await withDatabase(url, migrate);
const path = Bun.env.NOTEBOOK_KEYRING_FILE;
if (path) {
  await withDatabase(url, (db) => initializeLocalKeyring(db, path));
}
await seedLocalAccounts(url);
