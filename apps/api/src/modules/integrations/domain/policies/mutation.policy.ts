import type { NotebookDocument } from "@notebook/document-model";
import type { Grant } from "../entities/grant.entity";
import type { Mutation, MutationReceipt } from "../value-objects/mutation.value-object";

export function canWriteNote(grant: Grant, note: NotebookDocument) {
  return !note.trashed && grant.notebookIds.includes(note.notebookId ?? note.id);
}

export function matchesReceipt(
  grant: Grant,
  mutation: Mutation,
  receipt: MutationReceipt,
) {
  return (
    receipt.grantId === grant.id &&
    receipt.scope === mutation.scope &&
    receipt.requestDigest === mutation.requestDigest
  );
}
