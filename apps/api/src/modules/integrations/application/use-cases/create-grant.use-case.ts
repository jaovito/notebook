import type { GrantInput, ManagementActor } from "../dtos/grant-management.dto";
import type { GrantRepository } from "../ports/repositories/grant.repository";

export function createGrant(repository: GrantRepository) {
  return (actor: ManagementActor, input: GrantInput) =>
    repository.transaction(async (tx) => {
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
}
