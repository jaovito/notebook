import type { SQL } from "bun";
import type { SessionRepository } from "../../../application/ports/repositories/session.repository";

export function sessionRepository(tx: SQL): SessionRepository {
  return {
    async active(owner, digest) {
      const [row] =
        await tx`SELECT 1 FROM identity.sessions WHERE digest=${digest} AND owner_id=${owner.id} AND auth_epoch=${owner.authEpoch}
        AND last_seen>now()-interval '24 hours' AND expires_at>now() FOR UPDATE`;
      return Boolean(row);
    },

    async issue(owner, digest) {
      await tx`INSERT INTO identity.sessions(digest,owner_id,auth_epoch) VALUES (${digest},${owner.id},${owner.authEpoch})`;
    },

    async removeOld(ownerId, digest) {
      await tx`DELETE FROM identity.sessions WHERE digest=${digest} AND owner_id=${ownerId}`;
    },

    async revoke(digest) {
      const [row] = await tx<
        { owner_id: string }[]
      >`DELETE FROM identity.sessions WHERE digest=${digest} RETURNING owner_id`;
      return row?.owner_id;
    },
  };
}

export async function touchSession(db: SQL, digest: string) {
  const [row] = await db<
    { owner_id: string }[]
  >`UPDATE identity.sessions s SET last_seen=now() FROM identity.accounts a
      WHERE s.digest=${digest} AND s.owner_id=a.id AND a.status='active' AND a.auth_epoch=s.auth_epoch
      AND s.expires_at>now() AND s.last_seen>now()-interval '24 hours' RETURNING s.owner_id`;
  return row?.owner_id;
}

export async function sessionLogin(db: SQL, digest: string) {
  const [row] = await db<
    { login_key: string }[]
  >`SELECT o.login_key FROM identity.sessions s JOIN identity.owner_login o ON o.id=s.owner_id
    WHERE s.digest=${digest} AND o.status='active' AND s.auth_epoch::text=o.auth_epoch AND s.last_seen>now()-interval '24 hours' AND s.expires_at>now()`;
  return row?.login_key;
}
