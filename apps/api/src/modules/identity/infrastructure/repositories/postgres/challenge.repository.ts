import type { SQL } from "bun";
import type { ChallengeRepository } from "../../../application/ports/repositories/challenge.repository";
import type { Owner } from "../../../domain/entities/owner.entity";
import { ownerColumns } from "./account.repository";

export function challengeRepository(tx: SQL): ChallengeRepository {
  return {
    async issue(owner, digest, context, purpose, upgrade) {
      await tx`INSERT INTO identity.challenges(digest,owner_id,credential_version,auth_epoch,context_digest,purpose,pending_phc)
        VALUES (${digest},${owner.id},${owner.credentialVersion},${owner.authEpoch},${context},${purpose},${upgrade ?? null})`;
    },

    async owner(digest, context, purpose) {
      const [row] = await tx<
        Owner[]
      >`SELECT ${ownerColumns(tx)}, c.pending_phc AS "pendingPasswordHash"
        FROM identity.challenges c JOIN identity.owner_login o ON o.id=c.owner_id
        WHERE c.digest=${digest} AND c.purpose=${purpose} AND c.context_digest=${context}
        AND o.status='active' AND c.credential_version::text=o.credential_version AND c.auth_epoch::text=o.auth_epoch AND c.expires_at>clock_timestamp()`;
      return row;
    },

    async consume(digest) {
      await tx`DELETE FROM identity.challenges WHERE digest=${digest}`;
    },
  };
}

export async function pendingReset(db: SQL, digest: string, context: string) {
  const [row] =
    await db`SELECT 1 FROM identity.challenges WHERE digest=${digest} AND context_digest=${context} AND purpose='reset' AND expires_at>now()`;
  return Boolean(row);
}
