import type { NotebookDocument } from "@notebook/document-model";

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
