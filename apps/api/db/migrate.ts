import { join } from "node:path";
import type { SQL } from "bun";
import { migrationUrl, withDatabase } from "./connection";

const directory = join(import.meta.dir, "migrations");

interface MigrationRecord {
  version: string;
  checksum: string;
}

export function verifyMigrationHistory(
  available: readonly MigrationRecord[],
  applied: readonly MigrationRecord[],
): void {
  for (const [index, previous] of applied.entries()) {
    const current = available[index];

    if (current?.version !== previous.version || current.checksum !== previous.checksum) {
      throw new Error(
        `Migration history differs at previously applied version ${previous.version}.`,
      );
    }
  }
}

export async function migrate(database: SQL): Promise<void> {
  const files = [...new Bun.Glob("*.sql").scanSync(directory)].sort();

  const migrations = await Promise.all(
    files.map(async (version) => {
      const source = await Bun.file(join(directory, version)).text();
      const checksum = new Bun.CryptoHasher("sha256").update(source).digest("hex");

      return { version, checksum, source };
    }),
  );

  await database.begin(async (transaction) => {
    // Serialize schema and ledger changes across concurrent bootstrap processes.
    await transaction`SELECT pg_advisory_xact_lock(106759, 1)`;
    await transaction`
      CREATE TABLE IF NOT EXISTS public.schema_migrations (
        position bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        version text NOT NULL UNIQUE,
        checksum text NOT NULL,
        applied_at timestamptz NOT NULL DEFAULT now()
      )
    `;

    const applied = await transaction<MigrationRecord[]>`
      SELECT version, checksum FROM public.schema_migrations ORDER BY position
    `;
    verifyMigrationHistory(migrations, applied);

    for (const { version, checksum, source } of migrations.slice(applied.length)) {
      // Only version-controlled migration files supply executable SQL.
      await transaction.unsafe(source);
      await transaction`
        INSERT INTO public.schema_migrations (version, checksum) VALUES (${version}, ${checksum})
      `;
    }
  });
}

if (import.meta.main) {
  await withDatabase(migrationUrl(), migrate);
}
