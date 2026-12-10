import { z } from "zod";

export type Environment = Record<string, string | undefined>;

export function setting<T>(name: string, schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (!result.success) {
    throw new Error(`Missing or invalid ${name}.`);
  }
  return result.data;
}

export function runtimeMode(env: Environment) {
  return setting(
    "NODE_ENV",
    z.enum(["development", "test", "production"]).default("development"),
    env.NODE_ENV,
  );
}

export const localPassword = z.string().min(12).max(512);
export function appRolePassword(env: Environment) {
  return encodeURIComponent(
    setting("NOTEBOOK_APP_PASSWORD", localPassword, env.NOTEBOOK_APP_PASSWORD),
  );
}
export const port = z
  .string()
  .regex(/^\d+$/)
  .transform(Number)
  .pipe(z.int().min(0).max(65535));

export function postgresUrl(name: string, value: string, production: boolean) {
  const schema = z.string().refine((entry) => {
    if (!URL.canParse(entry)) {
      return false;
    }
    const url = new URL(entry);
    return (
      ["postgresql:", "postgres:"].includes(url.protocol) &&
      Boolean(url.hostname && url.pathname.length > 1) &&
      !url.hash &&
      (!production || hasProductionCredentials(url))
    );
  });
  return setting(name, schema, value);
}

function hasProductionCredentials(url: URL) {
  if (!url.username) {
    return false;
  }
  if (url.searchParams.get("sslcert") && url.searchParams.get("sslkey")) {
    return true;
  }
  try {
    const password = decodeURIComponent(url.password);
    return password.length > 0 && !password.startsWith("notebook_local_");
  } catch {
    return false;
  }
}

export function databaseUrl(env: Environment, migration = false) {
  const name = migration ? "MIGRATION_DATABASE_URL" : "DATABASE_URL";
  const production = runtimeMode(env) === "production";
  const explicit = env[name];
  if (explicit !== undefined) {
    return postgresUrl(name, explicit, production);
  }
  if (production) {
    throw new Error(`Set ${name} for production.`);
  }

  const host = setting(
    "NOTEBOOK_DB_HOST",
    z.enum(["127.0.0.1", "localhost", "[::1]", "db"]).default("127.0.0.1"),
    env.NOTEBOOK_DB_HOST,
  );

  const dbPort = setting(
    "DB_HOST_PORT",
    port.pipe(z.int().positive()),
    env.DB_HOST_PORT ?? "55432",
  );

  const database = setting(
    "NOTEBOOK_DB_NAME",
    z.enum(["notebook_dev", "notebook_demo"]).default("notebook_dev"),
    env.NOTEBOOK_DB_NAME,
  );

  const url = new URL(`postgres://${host}:${dbPort}/${database}`);
  url.username = migration ? "notebook_admin" : "notebook_app";
  url.password = migration
    ? encodeURIComponent(
        setting(
          "NOTEBOOK_DB_ADMIN_PASSWORD",
          localPassword,
          env.NOTEBOOK_DB_ADMIN_PASSWORD,
        ),
      )
    : appRolePassword(env);
  return url.href;
}
