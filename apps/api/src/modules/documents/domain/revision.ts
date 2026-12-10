import type { NotebookDocument } from "@caderno/document-model";

export type RevisionSource = "owner" | "mcp";

export interface Operation {
  operationId: string;
  expectedRevision: number;
  document: NotebookDocument;
}

export interface Revision {
  document: NotebookDocument;
  revision: number;
}

export type PushResult =
  | { outcome: "committed"; revision: number }
  | { outcome: "conflict"; current: Revision | null }
  | {
      outcome: "idempotency_reuse" | "invalid_asset" | "forbidden" | "immutable_notebook";
    };

export function movedNotebook(previous: NotebookDocument, proposed: NotebookDocument) {
  return (previous.notebookId ?? previous.id) !== (proposed.notebookId ?? proposed.id);
}

export function validPdfReferences(document: NotebookDocument, pageCount: number | null) {
  if (document.pdfAssetId && pageCount === null) {
    return false;
  }
  return document.pages.every(
    (page) =>
      page.pdfPageIndex === undefined ||
      (pageCount !== null && page.pdfPageIndex < pageCount),
  );
}
