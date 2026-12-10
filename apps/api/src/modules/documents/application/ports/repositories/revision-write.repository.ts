import type { NotebookDocument } from "@notebook/document-model";
import type { Revision, RevisionSource } from "../../../domain/entities/revision.entity";
import type { Operation, PushResult } from "../../dtos/commit-revision.dto";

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

export type RevisionWriteGuard<Connection> = (
  connection: Connection,
  previous: NotebookDocument | null,
  proposed: NotebookDocument,
) => Promise<boolean>;

export interface RevisionWriteOptions<Connection> {
  guard?: RevisionWriteGuard<Connection> | undefined;
  onAppend?: ((connection: Connection, revision: number) => Promise<void>) | undefined;
  timeline?: string | undefined;
}

export interface RevisionWriteRepository<Connection> {
  write(
    ownerId: string,
    operation: Operation,
    source: RevisionSource,
    options: RevisionWriteOptions<Connection>,
    commit: (
      transaction: RevisionWriteTransaction,
      digest: string,
    ) => Promise<PushResult>,
  ): Promise<PushResult>;
}
