import { SQL } from "bun";
import { migrationUrl, requireLocalFixtureDatabase } from "../db/connection";
import { migrate } from "../db/migrate";
import { appRolePassword } from "../src/config/environment";

export async function temporaryDatabase<T>(
  run: (admin: SQL, app: SQL, runtimeUrl: string) => Promise<T>,
) {
  const target = new URL(
    Bun.env.TEST_DATABASE_URL ?? new URL("/notebook_test", migrationUrl()).href,
  );
  requireLocalFixtureDatabase(target.href, true);
  const setup = new SQL(target.href, { max: 1 });
  const name = `notebook_fixture_${crypto.randomUUID().replaceAll("-", "")}`;
  await setup`CREATE DATABASE ${setup(name)}`.simple();
  target.pathname = `/${name}`;

  const admin = new SQL(target.href, { max: 3 });
  target.username = "notebook_app";
  target.password = appRolePassword(Bun.env);

  const app = new SQL(target.href, { max: 5 });

  try {
    await migrate(admin);
    return await run(admin, app, target.href);
  } finally {
    await app.close();
    await admin.close();
    await setup`DROP DATABASE ${setup(name)}`.simple();
    await setup.close();
  }
}
