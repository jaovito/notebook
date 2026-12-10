import { SQL } from "bun";

import { databaseUrl } from "../src/config/environment";

export function migrationUrl() {
  return databaseUrl(Bun.env, true);
}

export function requireLocalFixtureDatabase(url: string, testOnly = false): void {
  const target = new URL(url);
  const localHosts = ["127.0.0.1", "localhost", "[::1]", "db"];
  const databases = testOnly ? ["/notebook_test"] : ["/notebook_dev", "/notebook_test"];

  if (
    Bun.env.NODE_ENV === "production" ||
    !["postgresql:", "postgres:"].includes(target.protocol) ||
    !localHosts.includes(target.hostname) ||
    !databases.includes(target.pathname) ||
    target.search
  ) {
    throw new Error(
      "Test fixtures require a local notebook development or test database.",
    );
  }
}

export async function withDatabase<T>(
  url: string,
  action: (database: SQL) => Promise<T>,
): Promise<T> {
  const database = new SQL(url, { max: 1, connectionTimeout: 5 });

  try {
    return await action(database);
  } finally {
    await database.close();
  }
}
