import type { NotebookPage } from "@notebook/document-model";

export interface PreviewRenderer {
  version: number;
  render(page: NotebookPage, pdf: Uint8Array<ArrayBuffer> | null): Promise<Uint8Array>;
}
