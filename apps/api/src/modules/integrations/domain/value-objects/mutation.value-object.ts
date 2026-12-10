import type { GrantScope } from "@caderno/api-contracts/grants";
import type { NotebookDocument } from "@caderno/document-model";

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
