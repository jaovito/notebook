import { documentSchema, type NotebookDocument } from "@notebook/document-model";
import { open, seal } from "./crypto";
import { SnapshotWriter } from "./snapshot-writer";
import { VaultSync } from "./sync";
import { db } from "./tables";
import { exportVaultTransfer, restoreVaultTransfer } from "./transfer";
import { newVaultKeys, openVaultKey } from "./vault-keys";

export interface LocalDocument {
  document: NotebookDocument;
  revision: number;
}
export async function hasVault() {
  return (await db.header.get("local")) !== undefined;
}

export async function importVaultTransfer(file: Blob, phrase: string) {
  const { key, vaultId } = await restoreVaultTransfer(file, phrase);
  return new Vault(key, vaultId);
}

export async function createVault(phrase: string) {
  const { header, key } = await newVaultKeys(phrase);
  await db.header.add(header);
  return new Vault(key, header.vaultId);
}

export async function unlockVault(phrase: string) {
  const header = await db.header.get("local");
  if (!header) {
    throw new Error("Missing vault.");
  }
  return new Vault(await openVaultKey(phrase, header), header.vaultId);
}

export async function openRememberedVault() {
  const header = await db.header.get("local");
  if (!header?.rememberedKey) {
    return;
  }
  return new Vault(header.rememberedKey, header.vaultId, true);
}

export class Vault {
  readonly sync: VaultSync;
  private readonly writer: SnapshotWriter;
  constructor(
    private readonly key: CryptoKey,
    private readonly vaultId: string,
    public remembered = false,
  ) {
    this.sync = new VaultSync(key, vaultId);
    this.writer = new SnapshotWriter(key, vaultId);
  }

  async setRemembered(remember: boolean) {
    await db.transaction("rw", db.header, async () => {
      const header = await db.header.get("local");
      if (header?.vaultId !== this.vaultId) {
        throw new Error("The local vault changed.");
      }
      if (remember) {
        header.rememberedKey = this.key;
      } else {
        delete header.rememberedKey;
      }
      await db.header.put(header);
    });
    this.remembered = remember;
  }

  close() {
    this.writer.close();
  }

  async exportTransfer() {
    return exportVaultTransfer(this.key, this.vaultId);
  }

  async putAsset(id: string, bytes: Uint8Array<ArrayBuffer>) {
    if (bytes.byteLength > 50 * 1024 * 1024) {
      throw new Error("PDF exceeds the 50 MiB limit.");
    }
    const payload = await seal(this.key, bytes, ["pdf", 1, this.vaultId, id]);
    await db.assets.add({ id, payload });
  }

  async readAsset(id: string) {
    const asset = await db.assets.get(id);
    if (!asset) {
      throw new Error("This PDF is not available on this device.");
    }
    return new Uint8Array(
      await open(this.key, asset.payload, ["pdf", 1, this.vaultId, id]),
    );
  }

  async list(knownRevisions?: ReadonlyMap<string, number>): Promise<LocalDocument[]> {
    const all = await db.documents.toArray();
    const rows = all.filter((row) => knownRevisions?.get(row.id) !== row.revision);
    return Promise.all(
      rows.map(async (row) => {
        const plaintext = await open(this.key, row.envelope, [
          "document",
          1,
          this.vaultId,
          row.id,
          row.revision,
        ]);

        const document = documentSchema.parse(
          JSON.parse(new TextDecoder().decode(plaintext)),
        );
        if (document.id !== row.id) {
          throw new Error("Document identity mismatch.");
        }
        return { document, revision: row.revision };
      }),
    );
  }

  async save(document: NotebookDocument, expected: number): Promise<number> {
    const revision = expected + 1;
    const { row, pending } = await this.writer.prepare(document, revision);

    await db.transaction("rw", db.documents, db.pending, async () => {
      const previous = await db.documents.get(document.id);
      if ((previous?.revision ?? 0) !== expected) {
        throw new Error(
          "This document changed in another tab. Export your edits before reopening it.",
        );
      }
      await db.documents.put(row);
      await db.pending
        .where("documentId")
        .equals(document.id)
        .filter((row) => row.expectedRevision === undefined)
        .delete();
      await db.pending.add(pending);
    });
    return revision;
  }
}
