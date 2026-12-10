import type { GrantInput, ManagementActor } from "../domain/grant";
import type { NoteRevision } from "./notebook-ports";
import type { NotebookSamples } from "./notebook-queries";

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

export function grantCommands(repository: GrantRepository) {
  return {
    list: repository.list,
    create(actor: ManagementActor, input: GrantInput) {
      return repository.transaction(async (tx) => {
        const epoch = await tx.sessionEpoch(actor);
        if (epoch === undefined) {
          return { error: "reauth_required" } as const;
        }
        if (
          (await tx.notebookCount(actor.ownerId, input.notebookIds)) !==
          new Set(input.notebookIds).size
        ) {
          return { error: "unknown_notebook" } as const;
        }
        return (
          (await tx.insert(actor.ownerId, epoch, input)) ??
          ({ error: "existing_grant" } as const)
        );
      });
    },
    revoke(actor: ManagementActor, id: string) {
      return repository.transaction(async (tx) => {
        if ((await tx.sessionEpoch(actor)) === undefined) {
          return "reauth_required" as const;
        }
        return (await tx.revoke(actor.ownerId, id))
          ? ("revoked" as const)
          : ("unknown_grant" as const);
      });
    },
  };
}

export function manageGrants(
  repository: ReturnType<typeof grantCommands>,
  samples: NotebookSamples,
  docs: { read(ownerId: string, id: string): Promise<NoteRevision | null> },
) {
  return {
    create: repository.create,
    revoke: repository.revoke,
    async list(ownerId: string) {
      const notebooks = [];
      for (const sample of await samples(ownerId)) {
        const record = await docs.read(ownerId, sample.documentId);
        if (record) {
          notebooks.push({ id: sample.id, name: record.document.notebook });
        }
      }
      return { notebooks, grants: await repository.list(ownerId) };
    },
  };
}

export type GrantManagement = ReturnType<typeof manageGrants>;
