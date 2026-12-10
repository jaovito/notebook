import type { NotebookDocument } from "@caderno/document-model";
import type { GrantScope } from "../domain/grant";
import { canWriteNote, type MutationReceipt, matchesReceipt } from "../domain/mutation";
import type {
  GrantedDocuments,
  GrantSession,
  MutationRepository,
} from "./notebook-ports";

export function scopedMutations(
  docs: GrantedDocuments,
  repository: MutationRepository,
  session: GrantSession,
) {
  const { grant } = session;

  async function lookup(receipt: MutationReceipt, operationId: string) {
    if (
      receipt.grantId !== grant.id ||
      !receipt.scope ||
      !grant.scopes.includes(receipt.scope) ||
      !(await docs.readScoped(
        grant.ownerId,
        receipt.documentId,
        grant.notebookIds,
        receipt.revision,
      ))
    ) {
      return null;
    }
    await session.refresh(receipt.scope);
    return {
      outcome: "committed" as const,
      noteId: receipt.documentId,
      revision: receipt.revision,
      operationId,
    };
  }

  async function publish(
    scope: GrantScope,
    operationId: string,
    expectedRevision: number,
    document: NotebookDocument,
    input: unknown,
  ) {
    if (!grant.scopes.includes(scope) || !canWriteNote(grant, document)) {
      return null;
    }
    const mutation = {
      scope,
      operationId,
      expectedRevision,
      document,
      requestDigest: repository.digest(scope, input),
    };

    const receipt = await repository.findReceipt(grant.ownerId, operationId);
    if (receipt) {
      return matchesReceipt(grant, mutation, receipt)
        ? lookup(receipt, operationId)
        : null;
    }
    await session.refresh(scope);
    const wrote = await repository.commit(session, mutation);
    await session.refresh(scope);

    if (wrote.outcome === "conflict") {
      return {
        outcome: "conflict" as const,
        currentRevision: wrote.current?.revision ?? 0,
      };
    }
    return wrote.outcome === "committed"
      ? {
          outcome: "committed" as const,
          noteId: document.id,
          revision: wrote.revision,
          operationId,
        }
      : null;
  }

  async function status(operationId: string) {
    const receipt = await repository.findReceipt(grant.ownerId, operationId);
    return receipt ? lookup(receipt, operationId) : null;
  }
  return { publish, status };
}
