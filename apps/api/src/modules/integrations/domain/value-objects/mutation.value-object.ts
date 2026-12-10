import type { GrantScope } from "@notebook/api-contracts/grants";
import type { NotebookDocument } from "@notebook/document-model";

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
