import type { NotebookDocument } from "@notebook/document-model";

export interface ExportFiles {
  get(ownerId: string, assetId: string): Promise<Uint8Array | null>;
  encode(document: NotebookDocument, originalPdf: Uint8Array | null): Uint8Array;
}
