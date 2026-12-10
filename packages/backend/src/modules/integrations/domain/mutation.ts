import type { NotebookDocument } from "@caderno/document-model";
import type { Grant, GrantScope } from "./grant";

export interface MutationReceipt {
  grantId: string;
  requestDigest: string;
  revision: number;
  documentId: string;
  scope: string | null;
}

export interface Mutation {
  operationId: string;
  expectedRevision: number;
  document: NotebookDocument;
  scope: GrantScope;
  requestDigest: string;
}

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
