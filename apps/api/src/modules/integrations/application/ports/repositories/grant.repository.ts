import type { GrantInput, ManagementActor } from "../../dtos/grant-management.dto";

export interface GrantSummary extends GrantInput {
  id: string;
  createdAt: Date;
  revokedAt: Date | null;
}

export interface GrantTransaction {
  sessionEpoch(actor: ManagementActor): Promise<string | undefined>;
  notebookCount(ownerId: string, ids: readonly string[]): Promise<number>;
  insert(
    ownerId: string,
    epoch: string,
    input: GrantInput,
  ): Promise<{ id: string } | undefined>;
  revoke(ownerId: string, id: string): Promise<boolean>;
}

export interface GrantRepository {
  list(ownerId: string): Promise<GrantSummary[]>;
  transaction<T>(work: (tx: GrantTransaction) => Promise<T>): Promise<T>;
}
