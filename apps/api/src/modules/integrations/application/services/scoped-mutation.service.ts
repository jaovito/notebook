import type { GrantScope } from "@notebook/api-contracts/grants";
import type { NotebookDocument } from "@notebook/document-model";
import { canWriteNote, matchesReceipt } from "../../domain/policies/mutation.policy";
import type { MutationReceipt } from "../../domain/value-objects/mutation.value-object";
import type { NoteReference } from "../dtos/note-mutation.dto";
import type { GrantSession } from "../ports/grant-session.port";
import type { MutationDigest } from "../ports/mutation-digest.port";
import type { GrantedDocuments } from "../ports/repositories/granted-document.repository";
import type { MutationRepository } from "../ports/repositories/mutation.repository";

export function scopedMutations(
  docs: GrantedDocuments,
  repository: MutationRepository,
  session: GrantSession,
  digest: MutationDigest,
) {
  const { grant } = session;

  async function resolveReceipt(receipt: MutationReceipt, operationId: string) {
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
      requestDigest: digest(scope, input),
    };

    const receipt = await repository.findReceipt(grant.ownerId, operationId);
    if (receipt) {
      return matchesReceipt(grant, mutation, receipt)
        ? resolveReceipt(receipt, operationId)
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

  async function change(
    scope: "notes:append" | "notes:edit",
    input: NoteReference,
    apply: (note: NotebookDocument) => NotebookDocument | null,
  ) {
    const record = await docs.readScoped(
      grant.ownerId,
      input.noteId,
      grant.notebookIds,
      input.baseRevision,
    );

    const proposed = record && apply(record.document);
    return proposed
      ? publish(scope, input.operationId, input.baseRevision, proposed, input)
      : null;
  }

  return { publish, change, resolveReceipt };
}

export type ScopedMutations = ReturnType<typeof scopedMutations>;
