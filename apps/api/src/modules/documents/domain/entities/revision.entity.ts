import type { NotebookDocument } from "@caderno/document-model";

export type RevisionSource = "owner" | "mcp";

export interface Revision {
  document: NotebookDocument;
  revision: number;
}
