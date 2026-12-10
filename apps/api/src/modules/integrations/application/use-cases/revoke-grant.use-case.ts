import type { ManagementActor } from "../dtos/grant-management.dto";
import type { GrantRepository } from "../ports/repositories/grant.repository";

export function revokeGrant(repository: GrantRepository) {
  return (actor: ManagementActor, id: string) =>
    repository.transaction(async (tx) => {
      if ((await tx.sessionEpoch(actor)) === undefined) {
        return "reauth_required" as const;
      }
      return (await tx.revoke(actor.ownerId, id))
        ? ("revoked" as const)
        : ("unknown_grant" as const);
    });
}
