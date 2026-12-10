import type { SQL } from "bun";
import type { Documents } from "../../documents/public";
import type { MutationRepository } from "../application/notebook-ports";
import { canWriteNote, type MutationReceipt } from "../domain/mutation";
import { currentGrant } from "./grants";

export function postgresMutations(
  db: SQL,
  docs: Pick<Documents, "push">,
): MutationRepository {
  return {
    digest(scope, input) {
      return new Bun.CryptoHasher("sha256")
        .update(JSON.stringify([scope, input]))
        .digest("hex");
    },
    async findReceipt(ownerId, operationId) {
      const [receipt] = await db<MutationReceipt[]>`
        SELECT grant_id AS "grantId",request_digest AS "requestDigest",revision,document_id AS "documentId",required_scope AS scope
        FROM integrations.mutations WHERE owner_id=${ownerId} AND operation_id=${operationId}`;
      return receipt;
    },
    commit({ grant, principal, confirmToken }, mutation) {
      const { scope, operationId, expectedRevision, document, requestDigest } = mutation;
      return docs.push(
        grant.ownerId,
        { operationId, expectedRevision, document },
        "mcp",
        async (tx, previous, proposed) => {
          const live = await currentGrant(tx, principal, true);
          const [mismatch] =
            await tx`SELECT 1 FROM integrations.mutations WHERE owner_id=${grant.ownerId} AND operation_id=${operationId} AND (grant_id<>${grant.id} OR request_digest<>${requestDigest} OR required_scope IS DISTINCT FROM ${scope})`;
          return Boolean(
            !mismatch &&
              live?.id === grant.id &&
              live.scopes.includes(scope) &&
              canWriteNote(grant, proposed) &&
              (!previous || canWriteNote(grant, previous)),
          );
        },
        async (tx, revision) => {
          await confirmToken(scope);
          await tx`INSERT INTO integrations.mutations(owner_id,operation_id,grant_id,request_digest,document_id,revision,required_scope)
          VALUES (${grant.ownerId},${operationId},${grant.id},${requestDigest},${document.id},${revision},${scope})`;
        },
      );
    },
  };
}
