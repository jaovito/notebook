import type { NotebookDocument } from "@caderno/document-model";
import type { Grant, Principal } from "../domain/grant";
import type { Mutation, MutationReceipt } from "../domain/mutation";

export interface NoteRevision {
  revision: number;
  document: NotebookDocument;
}

export interface GrantedDocuments {
  readScoped(
    ownerId: string,
    id: string,
    notebookIds: readonly string[],
    revision?: number,
  ): Promise<NoteRevision | null>;
  list(
    ownerId: string,
    notebookIds?: readonly string[],
    afterId?: string,
  ): Promise<{ documents: NoteRevision[]; nextCursor: string | null }>;
}

export interface GrantSession {
  grant: Grant;
  principal: Principal;
  refresh(scope: string): Promise<Grant>;
  confirmToken(scope: string): Promise<void>;
}

export interface MutationRepository {
  findReceipt(ownerId: string, operationId: string): Promise<MutationReceipt | undefined>;
  digest(scope: string, input: unknown): string;
  commit(
    session: GrantSession,
    mutation: Mutation,
  ): Promise<
    | { outcome: "committed"; revision: number }
    | { outcome: "conflict"; current: NoteRevision | null }
    | {
        outcome:
          | "idempotency_reuse"
          | "invalid_asset"
          | "forbidden"
          | "immutable_notebook";
      }
  >;
}
