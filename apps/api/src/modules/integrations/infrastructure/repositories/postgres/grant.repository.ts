import type { SQL } from "bun";
import type { ManagementActor } from "../../../application/dtos/grant-management.dto";
import type {
  GrantRepository,
  GrantSummary,
  GrantTransaction,
} from "../../../application/ports/repositories/grant.repository";
import type { Grant } from "../../../domain/entities/grant.entity";
import { scopeGrant } from "../../../domain/policies/grant-scope.policy";
import type { Principal } from "../../../domain/value-objects/principal.value-object";

export async function currentGrant(tx: SQL, principal: Principal, lock = false) {
  const locking = lock ? tx`FOR SHARE OF g, a` : tx``;
  const [row] = await tx<
    Grant[]
  >`SELECT g.id,g.owner_id AS "ownerId",g.notebook_ids AS "notebookIds",g.scopes
    FROM integrations.grants g JOIN identity.accounts a ON g.owner_id=a.id
    WHERE g.issuer=${principal.issuer} AND g.client_id=${principal.clientId} AND g.subject=${principal.subject}
      AND g.revoked_at IS NULL AND a.status='active' AND g.auth_epoch=a.auth_epoch
      AND ${principal.authenticatedAt}::bigint>floor(extract(epoch FROM g.created_at)) ${locking}`;
  if (!row) {
    return undefined;
  }
  return scopeGrant(row, principal);
}

export async function notebookSamples(db: SQL, ownerId: string, ids?: readonly string[]) {
  const filter = ids ? db`AND notebook_id=ANY(${db.array([...ids], "UUID")})` : db``;
  return db<
    { id: string; documentId: string }[]
  >`SELECT DISTINCT ON (notebook_id) notebook_id AS id,document_id AS "documentId"
    FROM (SELECT DISTINCT ON (document_id) notebook_id,document_id,revision FROM documents.revisions WHERE owner_id=${ownerId} ORDER BY document_id,revision DESC) heads WHERE true ${filter} ORDER BY notebook_id,revision DESC,document_id`;
}

function transaction(tx: SQL): GrantTransaction {
  return {
    async sessionEpoch(actor) {
      const [row] = await tx<
        { epoch: string }[]
      >`SELECT a.auth_epoch::text AS epoch FROM identity.sessions s JOIN identity.accounts a ON s.owner_id=a.id
      WHERE s.owner_id=${actor.ownerId} AND s.digest=${actor.sessionDigest} AND s.auth_epoch=a.auth_epoch AND a.status='active'
      AND s.verified_at>clock_timestamp()-interval '5 minutes' AND s.expires_at>clock_timestamp() FOR SHARE OF s`;
      return row?.epoch;
    },
    async notebookCount(ownerId, ids) {
      return (await notebookSamples(tx, ownerId, ids)).length;
    },
    async insert(ownerId, epoch, input) {
      await tx`UPDATE integrations.grants SET revoked_at=clock_timestamp()
        WHERE issuer=${input.issuer} AND subject=${input.subject} AND client_id=${input.clientId} AND owner_id=${ownerId} AND revoked_at IS NULL AND auth_epoch<>${epoch}`;
      const [row] = await tx<
        { id: string }[]
      >`INSERT INTO integrations.grants(owner_id,auth_epoch,issuer,client_id,subject,notebook_ids,scopes)
        VALUES (${ownerId},${epoch},${input.issuer},${input.clientId},${input.subject},${tx.array(input.notebookIds, "UUID")},${tx.array(input.scopes, "TEXT")})
        ON CONFLICT DO NOTHING RETURNING id`;
      return row;
    },
    async revoke(ownerId, id) {
      const rows =
        await tx`UPDATE integrations.grants SET revoked_at=coalesce(revoked_at,clock_timestamp()) WHERE owner_id=${ownerId} AND id=${id} RETURNING id`;
      return rows.length > 0;
    },
  };
}

export function postgresGrants(db: SQL): GrantRepository {
  async function list(ownerId: string) {
    return db<
      GrantSummary[]
    >`SELECT g.id,g.issuer,g.subject,g.client_id AS "clientId",g.notebook_ids AS "notebookIds",g.scopes,
      g.created_at AS "createdAt",coalesce(g.revoked_at,CASE WHEN g.auth_epoch<>a.auth_epoch THEN g.created_at END) AS "revokedAt"
      FROM integrations.grants g JOIN identity.accounts a ON a.id=g.owner_id WHERE g.owner_id=${ownerId} ORDER BY g.created_at DESC`;
  }
  return { list, transaction: (work) => db.begin((tx) => work(transaction(tx))) };
}

export function grantAccess(db: SQL) {
  return {
    current: (principal: Principal) => currentGrant(db, principal),
    samples: (ownerId: string, ids?: readonly string[]) =>
      notebookSamples(db, ownerId, ids),
    audit: (grantId: string, scope: string) =>
      db`INSERT INTO identity.audit_events(action,subject,outcome) VALUES('mcp-access',${grantId},${scope})`,
  };
}

export async function oauthAuthenticationTime(db: SQL, actor: ManagementActor) {
  const [session] = await db<
    { verifiedAt: number }[]
  >`SELECT floor(extract(epoch FROM s.verified_at))::double precision AS "verifiedAt"
    FROM identity.sessions s JOIN identity.accounts a ON s.owner_id=a.id
    WHERE s.owner_id=${actor.ownerId} AND s.digest=${actor.sessionDigest}
      AND s.auth_epoch=a.auth_epoch AND a.status='active'
      AND s.expires_at>now() AND s.last_seen>now()-interval '24 hours'`;
  return session?.verifiedAt;
}
