import { documentSchema, type NotebookDocument } from "@notebook/document-model";
import { type Envelope, open, seal } from "./crypto";
import { type ArchivedRow, readArchive } from "./recovery-format";
import { prepareSnapshot } from "./snapshot";
import { db, type PendingRow, type RecordRow } from "./tables";
import { newVaultKeys, openVaultKey } from "./vault-keys";

export { exportRecoveryArchive } from "./recovery-format";

function recoveredId(ids: Map<string, string>, old: string) {
  let id = ids.get(old);
  if (!id) {
    id = crypto.randomUUID();
    ids.set(old, id);
  }
  return id;
}

async function readSnapshot(record: ArchivedRow, key: CryptoKey, vaultId: string) {
  if (!record.revision) {
    throw new Error("An archived document is missing its revision.");
  }
  const documentId = record.table === "pending" ? record.documentId : record.id;
  if (!documentId) {
    throw new Error("An archived operation is missing its document identity.");
  }
  const purpose = {
    documents: "document",
    remotes: "server-base",
    pending: "pending-snapshot",
    key: "",
    assets: "",
  }[record.table];

  const aad: (string | number)[] = [purpose, 1, vaultId, documentId, record.revision];
  if (record.table === "pending") {
    aad.push(record.id);
  }
  const bytes = new Uint8Array(await open(key, await record.read(), aad));

  try {
    const value: unknown = JSON.parse(new TextDecoder().decode(bytes));
    const document = documentSchema.parse(value);
    if (document.id !== documentId) {
      throw new Error("An archived document has an invalid identity.");
    }
    return document;
  } finally {
    bytes.fill(0);
  }
}

async function ensureEmpty() {
  for (const table of db.tables) {
    if (await table.count()) {
      throw new Error("Restore requires an empty local vault.");
    }
  }
}

function copyDocument(
  document: NotebookDocument,
  notebooks: Map<string, string>,
  assets: Map<string, string>,
): NotebookDocument {
  const copy = {
    ...document,
    id: crypto.randomUUID(),
    title: `${document.title.slice(0, 160)} (recovered copy)`,
    notebookId: recoveredId(notebooks, document.notebookId ?? document.notebook),
  };
  if (document.pdfAssetId) {
    const id = assets.get(document.pdfAssetId);
    if (!id) {
      throw new Error("An archived document is missing its original PDF.");
    }
    copy.pdfAssetId = id;
  }
  return copy;
}

export async function restoreRecoveryArchive(file: Blob, phrase: string) {
  await ensureEmpty();
  const source = await readArchive(file);
  const sourceKey = await openVaultKey(phrase, source.header);
  const target = await newVaultKeys(phrase);
  const assets = new Map(
    source.records
      .filter((r) => r.table === "assets")
      .map((r) => [r.id, crypto.randomUUID()]),
  );

  const notebooks = new Map<string, string>();
  const documents: RecordRow[] = [];
  const pending: PendingRow[] = [];
  const restoredAssets: { id: string; payload: Envelope }[] = [];
  for (const record of source.records) {
    if (record.table === "assets") {
      const bytes = new Uint8Array(
        await open(sourceKey, await record.read(), [
          "pdf",
          1,
          source.header.vaultId,
          record.id,
        ]),
      );

      try {
        if (!bytes.length || bytes.length > 50 * 1024 * 1024) {
          throw new Error("An archived PDF has an invalid size.");
        }
        const id = recoveredId(assets, record.id);
        restoredAssets.push({
          id,
          payload: await seal(target.key, bytes, ["pdf", 1, target.header.vaultId, id]),
        });
      } finally {
        bytes.fill(0);
      }
      continue;
    }
    const original = await readSnapshot(record, sourceKey, source.header.vaultId);
    if (record.table === "documents") {
      const copy = copyDocument(original, notebooks, assets);
      const saved = await prepareSnapshot(target.key, target.header.vaultId, copy, 1);
      documents.push(saved.row);
      pending.push(saved.pending);
    }
  }
  await db.transaction("rw", db.tables, async () => {
    await ensureEmpty();
    await db.header.add(target.header);
    await db.assets.bulkAdd(restoredAssets);
    await db.documents.bulkAdd(documents);
    await db.pending.bulkAdd(pending);
  });
  return documents.length;
}
