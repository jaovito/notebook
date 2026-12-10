import type { SQL } from "bun";
import type { Enrollment } from "../../../application/dtos/factor-enrollment.dto";
import type {
  RecoveryRepository,
  StoredRecoveryCode,
} from "../../../application/ports/repositories/recovery-code.repository";

export async function insertCodes(tx: SQL, ownerId: string, bundle: Enrollment) {
  for (const row of bundle.codes) {
    await tx`INSERT INTO identity.recovery_codes(id,owner_id,set_id,version,envelope,verifier,key_id)
      VALUES (${row.id},${ownerId},${row.setId},${row.version},${JSON.stringify(row.envelope)}::text::jsonb,${row.verifier},${row.keyId})`;
  }
}

export function recoveryRepository(tx: SQL): RecoveryRepository {
  return {
    issue: (ownerId, bundle) => insertCodes(tx, ownerId, bundle),

    async available(owner, id) {
      const [row] = await tx<
        StoredRecoveryCode[]
      >`SELECT set_id AS "setId",key_id AS "keyId",verifier FROM identity.recovery_codes
        WHERE id=${id} AND owner_id=${owner.id} AND version=${owner.factorVersion} AND used_at IS NULL FOR UPDATE`;
      return row;
    },

    async consume(id) {
      await tx`UPDATE identity.recovery_codes SET used_at=now() WHERE id=${id}`;
    },
  };
}
