import type { SQL } from "bun";
import type { AccountRepository } from "../../../application/ports/repositories/account.repository";
import type { Owner } from "../../../domain/entities/owner.entity";

export function ownerColumns(tx: SQL) {
  return tx`o.id, o.login_key AS "login", o.password_phc AS "passwordHash",
    o.credential_version AS "credentialVersion", o.auth_epoch AS "authEpoch",
    o.factor_version AS "factorVersion", o.factor_envelope AS "factorEnvelope",
    o.last_step AS "lastStep"`;
}

export function accountRepository(tx: SQL): AccountRepository {
  return {
    async find(login) {
      const [owner] = await tx<
        Owner[]
      >`SELECT ${ownerColumns(tx)} FROM identity.owner_login o
        WHERE o.login_key=${login} AND o.status='active'`;
      return owner;
    },

    async lockCredentials() {
      // The single owner's credential row serializes factor rotation and session creation.
      await tx`SELECT owner_id FROM identity.owner_security FOR UPDATE`;
    },

    async confirmStep(owner, step) {
      await tx`UPDATE identity.owner_security SET confirmed_at=coalesce(confirmed_at,now()),last_step=${step} WHERE owner_id=${owner.id}`;
      if (owner.pendingPasswordHash) {
        await tx`SELECT identity.set_owner_password(${owner.id},${owner.pendingPasswordHash})`;
      }
    },

    async replaceCredentials(owner, passwordHash, factor) {
      await tx`SELECT identity.set_owner_password(${owner.id},${passwordHash})`;
      await tx`UPDATE identity.accounts SET auth_epoch=auth_epoch+1,credential_version=credential_version+1 WHERE id=${owner.id}`;
      await tx`UPDATE identity.owner_security SET factor_envelope=${JSON.stringify(factor)}::text::jsonb,factor_version=${owner.factorVersion + 1},confirmed_at=NULL,last_step=-1 WHERE owner_id=${owner.id}`;
      await tx`DELETE FROM identity.sessions WHERE owner_id=${owner.id}`;
      await tx`DELETE FROM identity.challenges WHERE owner_id=${owner.id}`;
      await tx`DELETE FROM identity.recovery_codes WHERE owner_id=${owner.id}`;
    },
  };
}
