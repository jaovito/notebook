import type { MutationRepository } from "../ports/repositories/mutation.repository";
import type { ScopedMutations } from "../services/scoped-mutation.service";

export function getMutationStatus(
  repository: Pick<MutationRepository, "findReceipt">,
  ownerId: string,
  { resolveReceipt }: Pick<ScopedMutations, "resolveReceipt">,
) {
  return async (operationId: string) => {
    const receipt = await repository.findReceipt(ownerId, operationId);
    return receipt ? resolveReceipt(receipt, operationId) : null;
  };
}
