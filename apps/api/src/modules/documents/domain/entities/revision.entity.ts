import type { NotebookDocument } from "@notebook/document-model";

export type RevisionSource = "owner" | "mcp";

export interface Revision {
  document: NotebookDocument;
  revision: number;
}
