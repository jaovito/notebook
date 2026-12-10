import type { NotebookDocument } from "@notebook/document-model";

export interface NoteRevision {
  revision: number;
  document: NotebookDocument;
}

export interface GrantedDocuments {
  readScoped(
    ownerId: string,
    id: string,
    notebookIds: readonly string[],
    revision?: number,
  ): Promise<NoteRevision | null>;
  list(
    ownerId: string,
    notebookIds?: readonly string[],
    afterId?: string,
  ): Promise<{ documents: NoteRevision[]; nextCursor: string | null }>;
}

interface RevisionSummary {
  revision: number;
  source: "owner" | "mcp";
  createdAt: Date;
}

export interface GrantedDocumentQueries extends GrantedDocuments {
  history(
    ownerId: string,
    noteId: string,
    before?: number,
  ): Promise<{ revisions: RevisionSummary[]; nextCursor: number | null }>;
  pagePreviewScoped(
    ownerId: string,
    id: string,
    books: readonly string[],
    revision: number,
    pageId: string,
  ): Promise<
    { status: "missing" | "failed" | "pending" } | { status: "ready"; bytes: Uint8Array }
  >;
}
export type NotebookSamples = (
  ownerId: string,
  ids?: readonly string[],
) => Promise<{ id: string; documentId: string }[]>;
