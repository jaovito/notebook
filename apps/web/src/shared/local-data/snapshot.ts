import type { InkStroke, NotebookDocument, NotebookPage } from "@notebook/document-model";
import { seal } from "./crypto";
import type { PendingRow, RecordRow } from "./tables";

type PackedPage = Omit<NotebookPage, "strokes"> & { strokes: Array<InkStroke | number> };
type PackedDocument = Omit<NotebookDocument, "pages"> & {
  pages: Array<PackedPage | number>;
};

// Indices refer to immutable objects in the previous message on this worker's channel.
export function packSnapshot(
  document: NotebookDocument,
  previous?: NotebookDocument,
): PackedDocument {
  if (document.id !== previous?.id) {
    return document;
  }
  const pages = document.pages.map((page, index) => {
    const old = previous.pages[index];
    if (page === old) {
      return index;
    }
    if (page.id !== old?.id) {
      return page;
    }
    return {
      ...page,
      strokes: page.strokes.map((stroke, i) => (stroke === old.strokes[i] ? i : stroke)),
    };
  });
  return { ...document, pages };
}

function referenced<T>(items: T[] | undefined, index: number): T {
  const value = items?.[index];
  if (!value) {
    throw new Error("The previous save snapshot is unavailable.");
  }
  return value;
}

export function unpackSnapshot(
  input: PackedDocument,
  previous?: NotebookDocument,
): NotebookDocument {
  const pages = input.pages.map((page, i) => {
    if (typeof page === "number") {
      return referenced(previous?.pages, page);
    }
    return {
      ...page,
      strokes: page.strokes.map((stroke) =>
        typeof stroke === "number"
          ? referenced(previous?.pages[i]?.strokes, stroke)
          : stroke,
      ),
    };
  });
  return { ...input, pages };
}

export interface SnapshotJob {
  id: number;
  key: CryptoKey;
  vaultId: string;
  revision: number;
  input: PackedDocument;
}
export type PreparedSnapshot = { row: RecordRow; pending: PendingRow };
export type SnapshotReply =
  | { id: number; snapshot: PreparedSnapshot }
  | { id: number; error: string };

export async function prepareSnapshot(
  key: CryptoKey,
  vaultId: string,
  document: NotebookDocument,
  revision: number,
) {
  const opId = crypto.randomUUID();
  const bytes = new TextEncoder().encode(JSON.stringify(document));

  try {
    const envelope = await seal(key, bytes, [
      "document",
      1,
      vaultId,
      document.id,
      revision,
    ]);

    const operation = await seal(key, bytes, [
      "pending-snapshot",
      1,
      vaultId,
      document.id,
      revision,
      opId,
    ]);

    const row: RecordRow = { id: document.id, revision, envelope };
    const pending: PendingRow = {
      id: opId,
      documentId: document.id,
      revision,
      envelope: operation,
    };
    return { row, pending };
  } finally {
    bytes.fill(0);
  }
}
