import { z } from "zod";
import { open, seal } from "./crypto";
import {
  type ArchivedRow,
  archiveLimit,
  captureVaultArchive,
  readArchive,
} from "./recovery-format";
import {
  type AssetRow,
  db,
  type Header,
  type PendingRow,
  type RecordRow,
} from "./tables";
import { openVaultKey } from "./vault-keys";

const magic = new TextEncoder().encode("NOTEBOOK-TRANSFER-1\n");
const prefixLength = magic.length + 4 + 12;
const metadataLimit = 2 * 1024 * 1024;
const metadataSchema = z.strictObject({
  digest: z.string().regex(/^[a-f\d]{64}$/),
  ownerId: z.uuid().optional(),
  timeline: z.uuid().optional(),
  cursor: z.string().regex(/^\d+$/).optional(),
  uploaded: z.array(z.uuid()).max(20000),
});

async function digest(file: Blob) {
  const hash = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return Array.from(new Uint8Array(hash), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

export async function exportVaultTransfer(key: CryptoKey, vaultId: string) {
  const { archive, header, uploaded } = await captureVaultArchive();
  if (header.vaultId !== vaultId) {
    throw new Error("The open vault changed. Unlock it again to transfer.");
  }
  const { ownerId, cursor, timeline } = header;
  const metadata = metadataSchema.parse({
    digest: await digest(archive),
    ownerId,
    cursor,
    timeline,
    uploaded,
  });

  const proof = await seal(key, new TextEncoder().encode(JSON.stringify(metadata)), [
    "vault-transfer",
    1,
    vaultId,
  ]);

  const prefix = new Uint8Array(prefixLength);
  prefix.set(magic);
  new DataView(prefix.buffer).setUint32(magic.length, proof.ciphertext.byteLength);
  prefix.set(proof.nonce, magic.length + 4);

  return new Blob([prefix, proof.ciphertext, archive], {
    type: "application/octet-stream",
  });
}

async function requireEmptyStorage() {
  for (const table of db.tables) {
    if (await table.count()) {
      throw new Error("This app already has a vault. Open it to access its notes.");
    }
  }
}

async function authenticateTransfer(file: Blob, phrase: string) {
  const prefix = new Uint8Array(await file.slice(0, prefixLength).arrayBuffer());
  if (
    prefix.length !== prefixLength ||
    !magic.every((byte, index) => prefix[index] === byte) ||
    file.size > archiveLimit + metadataLimit + prefixLength
  ) {
    throw new Error("Choose the .notebook-vault file saved with Transfer vault.");
  }
  const length = new DataView(prefix.buffer).getUint32(magic.length);
  if (length < 16 || length > metadataLimit || prefixLength + length >= file.size) {
    throw new Error("The vault transfer file is incomplete.");
  }
  const archive = file.slice(prefixLength + length);
  const { header, records } = await readArchive(archive);
  const key = await openVaultKey(phrase, header);
  const bytes = await open(
    key,
    {
      nonce: prefix.slice(magic.length + 4),
      ciphertext: await file.slice(prefixLength, prefixLength + length).arrayBuffer(),
    },
    ["vault-transfer", 1, header.vaultId],
  );

  const {
    digest: expected,
    uploaded,
    ...sync
  } = metadataSchema.parse(JSON.parse(new TextDecoder().decode(bytes)));
  if (expected !== (await digest(archive))) {
    throw new Error("The vault transfer file could not be verified.");
  }
  const transferred: Header = { ...header };
  if (sync.ownerId !== undefined) {
    transferred.ownerId = sync.ownerId;
  }
  if (sync.timeline !== undefined) {
    transferred.timeline = sync.timeline;
  }
  if (sync.cursor !== undefined) {
    transferred.cursor = sync.cursor;
  }
  return { header: transferred, key, records, uploadedIds: new Set(uploaded) };
}

function pendingEdit(record: ArchivedRow, row: RecordRow): PendingRow {
  if (!record.documentId) {
    throw new Error("A transferred edit is missing its document.");
  }
  const edit: PendingRow = { ...row, documentId: record.documentId };
  if (record.expectedRevision !== undefined) {
    edit.expectedRevision = record.expectedRevision;
  }
  return edit;
}

export async function restoreVaultTransfer(file: Blob, phrase: string) {
  await requireEmptyStorage();
  const { header, key, records, uploadedIds } = await authenticateTransfer(file, phrase);
  const assets: AssetRow[] = [];
  const documents: RecordRow[] = [];
  const remotes: RecordRow[] = [];
  const pending: PendingRow[] = [];
  for (const record of records) {
    const envelope = await record.read();
    if (record.table === "assets") {
      assets.push({
        id: record.id,
        payload: envelope,
        uploaded: uploadedIds.has(record.id),
      });
      continue;
    }
    if (!record.revision) {
      throw new Error("A transferred document is missing its revision.");
    }
    const row = { id: record.id, revision: record.revision, envelope };
    if (record.table === "pending") {
      pending.push(pendingEdit(record, row));
    } else if (record.table === "remotes") {
      remotes.push(row);
    } else {
      documents.push(row);
    }
  }
  await db.transaction("rw", db.tables, async () => {
    await requireEmptyStorage();
    await db.header.add(header);
    await db.documents.bulkAdd(documents);
    await db.assets.bulkAdd(assets);
    await db.pending.bulkAdd(pending);
    await db.remotes.bulkAdd(remotes);
  });
  return { key, vaultId: header.vaultId };
}
