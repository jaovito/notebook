import type {
  Mutation,
  MutationReceipt,
} from "../../../domain/value-objects/mutation.value-object";
import type { GrantSession } from "../grant-session.port";
import type { NoteRevision } from "./granted-document.repository";

export interface MutationRepository {
  findReceipt(ownerId: string, operationId: string): Promise<MutationReceipt | undefined>;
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
