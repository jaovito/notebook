import { documentSchema, type NotebookDocument } from "@caderno/document-model";
import { open, seal } from "./crypto";
import { reconcile } from "./merge";
import { db, type PendingRow, type RecordRow } from "./tables";

export interface RemoteVersion {
  document: NotebookDocument;
  revision: number;
}
export const changedHistoryMessage =
  "Sync paused because the server history changed. Keep this vault. Lock it, download its encrypted archive, and restore the archive in an empty browser profile to recover independent copies. For large vaults, use Details to export each editable copy.";

export interface SyncTransport {
  connect: () => Promise<string>;
  base: (documentId: string, revision: number) => Promise<RemoteVersion | null>;
  write: (
    id: string,
    expected: number,
    document: NotebookDocument,
  ) => Promise<{ revision: number } | { conflict: RemoteVersion }>;
  read: (
    cursor: string,
  ) => Promise<{ cursor: string; changes: RemoteVersion[]; hasMore?: boolean }>;
  upload: (id: string, bytes: Uint8Array<ArrayBuffer>) => Promise<void>;
  download: (id: string) => Promise<Uint8Array<ArrayBuffer>>;
}
interface SyncObserver {
  // A new edit can supersede an in-flight pull before it enters the local transaction.
  edits: AbortSignal;
  applied: (rows: RemoteVersion[]) => void;
}
function encode(value: NotebookDocument) {
  return new TextEncoder().encode(JSON.stringify(value));
}
export class VaultSync {
  constructor(
    private key: CryptoKey,
    private vaultId: string,
  ) {}

  private async readRow(row: RecordRow, purpose: string) {
    const bytes = await open(this.key, row.envelope, [
      purpose,
      1,
      this.vaultId,
      row.id,
      row.revision,
    ]);
    return documentSchema.parse(JSON.parse(new TextDecoder().decode(bytes)));
  }

  private async row(
    document: NotebookDocument,
    revision: number,
    purpose: string,
  ): Promise<RecordRow> {
    const envelope = await seal(this.key, encode(document), [
      purpose,
      1,
      this.vaultId,
      document.id,
      revision,
    ]);
    return { id: document.id, revision, envelope };
  }

  private async bindTimeline(ownerId: string, transport: SyncTransport) {
    const header = await db.header.get("local");
    if (!header || (header.ownerId && header.ownerId !== ownerId)) {
      throw new Error("This vault belongs to another account.");
    }
    const current = await transport.connect();
    if (header.timeline) {
      if (header.timeline !== current) {
        throw new Error(changedHistoryMessage);
      }
      return;
    }
    // A pre-timeline vault must establish that each acknowledged snapshot exists on this history.
    const ids = await db.remotes.toCollection().primaryKeys();
    if (header.cursor && header.cursor !== "0" && !ids.length) {
      throw new Error(changedHistoryMessage);
    }
    for (const id of ids) {
      const row = await db.remotes.get(id);
      if (!row) {
        throw new Error(changedHistoryMessage);
      }
      const known = await this.readRow(row, "server-base");
      const remote = await transport.base(id, row.revision);
      if (
        !remote ||
        remote.revision !== row.revision ||
        JSON.stringify(known) !== JSON.stringify(remote.document)
      ) {
        throw new Error(changedHistoryMessage);
      }
    }
    // A legacy cursor may describe a different allocation order even when shared bases match.
    await db.header.update("local", { ownerId, timeline: current, cursor: "0" });
  }

  private async claim() {
    return db.transaction("rw", db.pending, db.remotes, async () => {
      const pending = await db.pending.toArray();
      const existing = pending.find((row) => row.expectedRevision !== undefined);
      if (existing) {
        return existing;
      }
      const first = pending[0];
      if (!first) {
        return undefined;
      }
      // Preserve older unacknowledged snapshots until the server confirms each write.
      const same = pending
        .filter((row) => row.documentId === first.documentId)
        .sort((a, b) => a.revision - b.revision);

      const oldest = same[0] ?? first;
      const expectedRevision = (await db.remotes.get(first.documentId))?.revision ?? 0;
      await db.pending.update(oldest.id, { expectedRevision });
      return { ...oldest, expectedRevision };
    });
  }

  private async uploadAsset(id: string, transport: SyncTransport) {
    const asset = await db.assets.get(id);
    if (!asset) {
      throw new Error("The PDF original is missing.");
    }
    if (asset.uploaded) {
      return;
    }
    const bytes = await open(this.key, asset.payload, ["pdf", 1, this.vaultId, id]);
    await transport.upload(id, new Uint8Array(bytes));
    await db.assets.update(id, { uploaded: true });
  }

  private async downloadAsset(id: string, transport: SyncTransport) {
    if (await db.assets.get(id)) {
      return;
    }
    const bytes = await transport.download(id);
    const payload = await seal(this.key, bytes, ["pdf", 1, this.vaultId, id]);
    await db.assets.put({ id, payload, uploaded: true });
  }

  private async push(item: PendingRow, transport: SyncTransport, observer: SyncObserver) {
    const bytes = await open(this.key, item.envelope, [
      "pending-snapshot",
      1,
      this.vaultId,
      item.documentId,
      item.revision,
      item.id,
    ]);

    const document = documentSchema.parse(JSON.parse(new TextDecoder().decode(bytes)));
    if (document.pdfAssetId) {
      await this.uploadAsset(document.pdfAssetId, transport);
    }
    const result = await transport.write(item.id, item.expectedRevision ?? 0, document);
    if ("conflict" in result) {
      await this.accept(result.conflict, transport, observer);
      return;
    }
    const row = await this.row(document, result.revision, "server-base");

    await db.transaction("rw", db.remotes, db.pending, async () => {
      await db.remotes.put(row);
      await db.pending.delete(item.id);
    });
  }

  private async makePending(
    document: NotebookDocument,
    revision: number,
  ): Promise<PendingRow> {
    const id = crypto.randomUUID();
    const envelope = await seal(this.key, encode(document), [
      "pending-snapshot",
      1,
      this.vaultId,
      document.id,
      revision,
      id,
    ]);
    return { id, revision, documentId: document.id, envelope };
  }

  private async accept(
    incoming: RemoteVersion,
    transport: SyncTransport,
    observer: SyncObserver,
  ) {
    observer.edits.throwIfAborted();
    const base = await db.remotes.get(incoming.document.id);
    if (base && base.revision >= incoming.revision) {
      return;
    }
    const remote = documentSchema.parse(incoming.document);
    if (remote.pdfAssetId) {
      await this.downloadAsset(remote.pdfAssetId, transport);
    }
    const current = await db.documents.get(remote.id);
    const revision = (current?.revision ?? 0) + 1;
    const local = current ? await this.readRow(current, "document") : remote;
    const ancestor = base ? await this.readRow(base, "server-base") : undefined;
    const merged = reconcile(ancestor, local, remote);
    const next = merged ?? remote;
    const copy = merged
      ? undefined
      : {
          ...local,
          id: crypto.randomUUID(),
          trashed: false,
          title: `${local.title.slice(0, 160)} (recovered copy)`,
        };

    const currentRow = await this.row(next, revision, "document");
    const baseRow = await this.row(remote, incoming.revision, "server-base");
    const copyRow = copy ? await this.row(copy, 1, "document") : undefined;
    const scheduled =
      JSON.stringify(next) === JSON.stringify(remote)
        ? undefined
        : await this.makePending(next, revision);

    const recovery = copy ? await this.makePending(copy, 1) : undefined;
    const rows = [{ document: next, revision }];
    if (copy) {
      rows.push({ document: copy, revision: 1 });
    }
    await db.transaction(
      "rw",
      db.documents,
      db.remotes,
      db.pending,
      async (transaction) => {
        observer.edits.throwIfAborted();
        const cancel = () => transaction.abort();
        observer.edits.addEventListener("abort", cancel, { once: true });
        transaction.on("complete", () => {
          observer.edits.removeEventListener("abort", cancel);
          observer.applied(rows);
        });
        transaction.on("abort", () =>
          observer.edits.removeEventListener("abort", cancel),
        );
        if ((await db.documents.get(remote.id))?.revision !== current?.revision) {
          throw new Error("New local edits arrived. Sync again.");
        }
        await db.documents.put(currentRow);
        await db.remotes.put(baseRow);
        await db.pending.where("documentId").equals(remote.id).delete();
        if (scheduled) {
          await db.pending.add(scheduled);
        }
        if (copyRow && recovery) {
          await db.documents.add(copyRow);
          await db.pending.add(recovery);
        }
      },
    );
  }

  async run(
    ownerId: string,
    transport: SyncTransport,
    observer: SyncObserver = { edits: new AbortController().signal, applied: () => {} },
  ) {
    const run = async () => {
      await this.bindTimeline(ownerId, transport);
      for (;;) {
        observer.edits.throwIfAborted();
        const item = await this.claim();
        if (!item) {
          break;
        }
        await this.push(item, transport, observer);
      }
      let cursor = (await db.header.get("local"))?.cursor ?? "0";
      for (;;) {
        observer.edits.throwIfAborted();
        const batch = await transport.read(cursor);
        for (const remote of batch.changes) {
          await this.accept(remote, transport, observer);
        }
        await db.header.update("local", { cursor: batch.cursor });
        if (
          batch.hasMore === false ||
          batch.cursor === cursor ||
          batch.changes.length === 0
        ) {
          break;
        }
        cursor = batch.cursor;
      }
      return db.pending.count();
    };
    return navigator.locks.request(`notebook-sync-${this.vaultId}`, run);
  }
}
