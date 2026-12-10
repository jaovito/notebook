import type { Revision, RevisionSource } from "../../../domain/entities/revision.entity";

export interface RevisionRepository {
  read(ownerId: string, id: string, at?: number): Promise<Revision | null>;
  readScoped(
    ownerId: string,
    id: string,
    notebookIds: readonly string[],
    at?: number,
  ): Promise<Revision | null>;
  changes(
    ownerId: string,
    cursor: string,
  ): Promise<{ cursor: string; changes: Revision[]; hasMore: boolean }>;
  list(
    ownerId: string,
    notebookIds?: readonly string[],
    afterId?: string,
  ): Promise<{ documents: Revision[]; nextCursor: string | null }>;
  history(
    ownerId: string,
    documentId: string,
    before?: number,
  ): Promise<{
    revisions: { revision: number; source: RevisionSource; createdAt: Date }[];
    nextCursor: number | null;
  }>;
}
