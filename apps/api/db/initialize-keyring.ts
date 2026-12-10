import { randomBytes } from "node:crypto";
import { link, mkdir, open, unlink } from "node:fs/promises";
import { dirname } from "node:path";
import type { SQL } from "bun";
import { readKeyringFile } from "../src/config/identity";
import { ServerKeyring } from "../src/modules/identity/public";

import { migrationUrl, withDatabase } from "./connection";

export async function initializeLocalKeyring(db: SQL, path: string) {
  const existing = Bun.file(path);
  if (await existing.exists()) {
    new ServerKeyring(await readKeyringFile(path));
    return;
  }
  const [state] = await db<{ populated: boolean }[]>`
    SELECT EXISTS (SELECT 1 FROM identity.owner_security)
      OR EXISTS (SELECT 1 FROM documents.revisions)
      OR EXISTS (SELECT 1 FROM assets.pdfs)
      OR EXISTS (SELECT 1 FROM assets.uploads WHERE envelope IS NOT NULL) AS populated
  `;
  if (state?.populated !== false) {
    throw new Error("Restore the original keyring before opening this database.");
  }
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const temporary = `${path}.${crypto.randomUUID()}`;
  const handle = await open(temporary, "wx", 0o600);

  try {
    const key = randomBytes(32).toString("base64");
    await handle.writeFile(
      JSON.stringify({ activeKeyId: "v1", indexKeyId: "v1", keys: { v1: key } }),
    );
    await handle.sync();
    await handle.close();
    try {
      await link(temporary, path);
    } catch (error) {
      if (!(error instanceof Error && "code" in error && error.code === "EEXIST")) {
        throw error;
      }
      new ServerKeyring(await readKeyringFile(path));
    }
  } finally {
    await handle.close();
    await unlink(temporary);
  }
}

if (import.meta.main) {
  const path = Bun.env.NOTEBOOK_KEYRING_FILE;
  if (!path) {
    throw new Error("Set NOTEBOOK_KEYRING_FILE to the private keyring path.");
  }
  await withDatabase(migrationUrl(), (db) => initializeLocalKeyring(db, path));
}
