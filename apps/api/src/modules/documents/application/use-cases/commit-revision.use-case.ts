import { documentSchema } from "@notebook/document-model";
import type { RevisionSource } from "../../domain/entities/revision.entity";
import { movedNotebook, validPdfReferences } from "../../domain/policies/revision.policy";
import type { Operation, PushResult } from "../dtos/commit-revision.dto";
import type {
  RevisionWriteOptions,
  RevisionWriteRepository,
  RevisionWriteTransaction,
} from "../ports/repositories/revision-write.repository";

export async function commitRevision<Connection>(
  repository: RevisionWriteRepository<Connection>,
  ownerId: string,
  operation: Operation,
  source: RevisionSource,
  options: RevisionWriteOptions<Connection>,
): Promise<PushResult> {
  const document = documentSchema.parse(operation.document);
  if (source === "mcp" && !options.guard) {
    return { outcome: "forbidden" };
  }
  const validated = { ...operation, document };
  return repository.write(ownerId, validated, source, options, (tx, digest) =>
    applyRevision(tx, validated, source, digest),
  );
}

export async function applyRevision(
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
