import type { NotebookDocument } from "@caderno/document-model";
import {
  movedNotebook,
  type Operation,
  type PushResult,
  type Revision,
  type RevisionSource,
  validPdfReferences,
} from "../domain/revision";

/** All operations run under the same owner lock and database transaction. */
export interface RevisionWriteTransaction {
  head(): Promise<Revision | null>;
  authorize(
    previous: NotebookDocument | null,
    proposed: NotebookDocument,
  ): Promise<boolean>;
  receipt(): Promise<{ digest: string; revision: number } | undefined>;
  assetPageCount(id: string): Promise<number | null>;
  append(): Promise<void>;
}

export async function commitRevision(
  transaction: RevisionWriteTransaction,
  operation: Operation,
  source: RevisionSource,
  digest: string,
): Promise<PushResult> {
  const previous = await transaction.head();
  const { document, expectedRevision } = operation;

  if (!(await transaction.authorize(previous?.document ?? null, document))) {
    return { outcome: "forbidden" };
  }
  if (source === "mcp" && previous && movedNotebook(previous.document, document)) {
    return { outcome: "immutable_notebook" };
  }
  const receipt = await transaction.receipt();
  if (receipt) {
    return receipt.digest === digest
      ? { outcome: "committed", revision: receipt.revision }
      : { outcome: "idempotency_reuse" };
  }
  if ((previous?.revision ?? 0) !== expectedRevision) {
    return { outcome: "conflict", current: previous };
  }
  const pageCount = document.pdfAssetId
    ? await transaction.assetPageCount(document.pdfAssetId)
    : null;
  if (!validPdfReferences(document, pageCount)) {
    return { outcome: "invalid_asset" };
  }

  await transaction.append();
  return { outcome: "committed", revision: expectedRevision + 1 };
}
