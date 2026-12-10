import { randomBytes } from "node:crypto";
import { open } from "node:fs/promises";
import type { SQL } from "bun";
import { readKeyringFile } from "../src/config/identity";
import { previewContext } from "../src/modules/documents/public";
import {
  type Envelope,
  type KeyringConfig,
  type SecretContext,
  ServerKeyring,
} from "../src/modules/identity/public";
import { migrationUrl, withDatabase } from "./connection";

interface StoredKey {
  owner: string;
  id: string;
  revision: number;
  position: string;
  packet: Pick<Envelope, "version" | "keyId" | "wrapped">;
  renderer: number;
  page_index: number;
}
const stores = [
  {
    relation: "identity.owner_security",
    field: "factor_envelope",
    purpose: "totp",
    id: "'authenticator'",
    version: "factor_version",
  },
  {
    relation: "identity.recovery_codes",
    field: "envelope",
    purpose: "recovery",
    id: "id",
    version: "version",
  },
  {
    relation: "documents.revisions",
    field: "envelope",
    purpose: "document",
    id: "document_id",
    version: "revision",
  },
  {
    relation: "assets.pdfs",
    field: "envelope",
    purpose: "asset",
    id: "asset_id",
    version: "1",
  },
  {
    relation: "assets.uploads",
    field: "envelope",
    purpose: "asset",
    id: "asset_id",
    version: "1",
  },
  {
    relation: "documents.previews",
    field: "envelope",
    purpose: "preview",
    id: "j.document_id",
    version: "j.revision",
  },
  {
    relation: "integrations.export_chunks",
    field: "envelope",
    purpose: "asset",
    id: "concat('mcp-export/',j.id,'/',t.chunk_index)",
    version: "j.revision",
  },
  {
    relation: "integrations.oauth_state",
    field: "envelope",
    purpose: "oauth",
    id: "concat(t.model,'/',t.id)",
    version: "1",
  },
] as const;
type Store = (typeof stores)[number];

async function rotateBatch(db: SQL, keys: ServerKeyring, store: Store) {
  // All identifiers and SQL expressions come from the fixed inventory above.
  // Tuple positions remain valid under the row locks held by this transaction.
  const preview = store.purpose === "preview";
  let join = "";
  if (preview) {
    join = "JOIN infra.preview_jobs j USING(job_id)";
  }
  if (store.relation === "integrations.export_chunks") {
    join = "JOIN integrations.exports j ON j.id=t.job_id";
  }
  const page = preview ? "j.page_index,j.renderer" : "0 AS page_index,0 AS renderer";
  const rowOwner = join ? "j.owner_id" : "t.owner_id";
  const owner = store.purpose === "oauth" ? "'oauth'" : rowOwner;

  const select = `SELECT t.ctid::text AS position, ${owner} AS owner, ${store.id}::text AS id,
    ${store.version} AS revision, ${page},
    (t.${store.field} - 'payload') AS packet
    FROM ${store.relation} t ${join} WHERE t.${store.field}->>'keyId' <> $1 LIMIT 16 FOR UPDATE OF t`;
  const update = `UPDATE ${store.relation} SET ${store.field}= ${store.field} || $1::text::jsonb WHERE ctid=$2::tid`;
  return db.begin(async (tx) => {
    const rows = await tx.unsafe<StoredKey[]>(select, [keys.activeKeyId]);
    for (const row of rows) {
      const context: SecretContext =
        store.purpose === "preview"
          ? previewContext(row.owner, row.id, row.revision, row.page_index, row.renderer)
          : {
              ownerId: row.owner,
              objectId: row.id,
              revision: row.revision,
              purpose: store.purpose,
            };

      const wrapped = keys.rewrapKey(row.packet, context);
      await tx.unsafe(update, [JSON.stringify(wrapped), row.position]);
    }
    return rows.length;
  });
}
export async function rewrapDatabase(db: SQL, keys: ServerKeyring) {
  let total = 0;
  for (const store of stores) {
    for (;;) {
      const count = await rotateBatch(db, keys, store);
      total += count;
      if (count === 0) {
        break;
      }
    }
  }
  return total;
}
export async function prepareKeyring(
  config: KeyringConfig,
  name: string,
  output: string,
) {
  new ServerKeyring(config);
  if (!/^[a-zA-Z0-9_-]{1,32}$/.test(name) || Object.hasOwn(config.keys, name)) {
    throw new Error(
      "Choose a new key ID containing letters, numbers, underscores or hyphens.",
    );
  }
  const next = {
    ...config,
    activeKeyId: name,
    keys: { ...config.keys, [name]: randomBytes(32).toString("base64") },
  };

  const file = await open(output, "wx", 0o600);

  try {
    await file.writeFile(JSON.stringify(next));
    await file.sync();
  } finally {
    await file.close();
  }
}
if (import.meta.main) {
  const path = Bun.env.NOTEBOOK_KEYRING_FILE;
  if (!path) {
    throw new Error("Set NOTEBOOK_KEYRING_FILE to the private keyring.");
  }
  const config = await readKeyringFile(path);
  const [command, name, output] = Bun.argv.slice(2);
  if (command === "prepare" && name && output) {
    await prepareKeyring(config, name, output);
  } else if (command === "rewrap") {
    const count = await withDatabase(migrationUrl(), (db) =>
      rewrapDatabase(db, new ServerKeyring(config)),
    );
    console.log(`Rewrapped ${count} data keys.`);
  } else {
    throw new Error("Choose prepare NEW_KEY_ID OUTPUT_FILE or rewrap.");
  }
}
