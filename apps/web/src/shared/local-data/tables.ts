import { Dexie, type Table } from "dexie";
import type { Envelope } from "./crypto";

export interface Header {
  id: "local";
  version: 1;
  vaultId: string;
  salt: Uint8Array<ArrayBuffer>;
  wrapped: Envelope;
  rememberedKey?: CryptoKey;
  ownerId?: string;
  cursor?: string;
  timeline?: string;
}
export interface RecordRow {
  id: string;
  revision: number;
  envelope: Envelope;
}
export interface PendingRow extends RecordRow {
  documentId: string;
  expectedRevision?: number;
}
export interface AssetRow {
  id: string;
  payload: Envelope;
  uploaded?: boolean;
}
class NotebookDatabase extends Dexie {
  header!: Table<Header, string>;
  documents!: Table<RecordRow, string>;
  pending!: Table<PendingRow, string>;
  remotes!: Table<RecordRow, string>;
  assets!: Table<AssetRow, string>;
  constructor() {
    super("notebook-local-v1");
    this.version(1).stores({ header: "id", documents: "id", pending: "id,documentId" });
    this.version(2).stores({ remotes: "id", assets: "id" });
  }
}
export const db = new NotebookDatabase();
