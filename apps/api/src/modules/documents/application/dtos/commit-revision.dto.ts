import type { NotebookDocument } from "@notebook/document-model";
import type { Revision } from "../../domain/entities/revision.entity";

export interface Operation {
  operationId: string;
  expectedRevision: number;
  document: NotebookDocument;
}

export type PushResult =
  | { outcome: "committed"; revision: number }
  | { outcome: "conflict"; current: Revision | null }
  | {
      outcome: "idempotency_reuse" | "invalid_asset" | "forbidden" | "immutable_notebook";
    };
