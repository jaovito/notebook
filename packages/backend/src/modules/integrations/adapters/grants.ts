import type { SQL } from "bun";

export const grantScopes = [
  "notebooks:read",
  "notes:read",
  "pages:read",
  "notes:create",
  "notes:append",
  "notes:edit",
  "notes:export",
] as const;
export type GrantScope = (typeof grantScopes)[number];

export interface Principal {
  issuer: string;
  clientId: string;
  subject: string;
  authenticatedAt: number;
  scopes: string[];
}
interface Grant {
  id: string;
  ownerId: string;
  notebookIds: string[];
  scopes: string[];
}
export interface ManagementActor {
  ownerId: string;
  sessionDigest: string;
}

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
  return {
    ...row,
    scopes: row.scopes.filter((scope) => principal.scopes.includes(scope)),
  };
}

export async function notebookSamples(db: SQL, ownerId: string, ids?: readonly string[]) {
  const filter = ids ? db`AND notebook_id=ANY(${db.array([...ids], "UUID")})` : db``;
  return db<
    { id: string; documentId: string }[]
  >`SELECT DISTINCT ON (notebook_id) notebook_id AS id,document_id AS "documentId"
    FROM (SELECT DISTINCT ON (document_id) notebook_id,document_id,revision FROM documents.revisions WHERE owner_id=${ownerId} ORDER BY document_id,revision DESC) heads WHERE true ${filter} ORDER BY notebook_id,revision DESC,document_id`;
}

export function grantStore(db: SQL) {
  async function fresh(tx: SQL, actor: ManagementActor) {
    const [row] = await tx<
      { epoch: string }[]
    >`SELECT a.auth_epoch::text AS epoch FROM identity.sessions s JOIN identity.accounts a ON s.owner_id=a.id
      WHERE s.owner_id=${actor.ownerId} AND s.digest=${actor.sessionDigest} AND s.auth_epoch=a.auth_epoch AND a.status='active'
      AND s.verified_at>clock_timestamp()-interval '5 minutes' AND s.expires_at>clock_timestamp() FOR SHARE OF s`;
    return row;
  }
  async function list(ownerId: string) {
    return db`SELECT g.id,g.issuer,g.subject,g.client_id AS "clientId",g.notebook_ids AS "notebookIds",g.scopes,
      g.created_at AS "createdAt",coalesce(g.revoked_at,CASE WHEN g.auth_epoch<>a.auth_epoch THEN g.created_at END) AS "revokedAt"
      FROM integrations.grants g JOIN identity.accounts a ON a.id=g.owner_id WHERE g.owner_id=${ownerId} ORDER BY g.created_at DESC`;
  }
  async function create(
    actor: ManagementActor,
    input: {
      issuer: string;
      clientId: string;
      subject: string;
      notebookIds: string[];
      scopes: GrantScope[];
    },
  ) {
    return db.begin(async (tx) => {
      const session = await fresh(tx, actor);
      if (!session) {
        return { error: "reauth_required" } as const;
      }
      const notebooks = await notebookSamples(tx, actor.ownerId, input.notebookIds);
      if (notebooks.length !== new Set(input.notebookIds).size) {
        return { error: "unknown_notebook" } as const;
      }
      await tx`UPDATE integrations.grants SET revoked_at=clock_timestamp()
        WHERE issuer=${input.issuer} AND subject=${input.subject} AND client_id=${input.clientId} AND owner_id=${actor.ownerId} AND revoked_at IS NULL AND auth_epoch<>${session.epoch}`;
      const [row] = await tx<
        { id: string }[]
      >`INSERT INTO integrations.grants(owner_id,auth_epoch,issuer,client_id,subject,notebook_ids,scopes)
        VALUES (${actor.ownerId},${session.epoch},${input.issuer},${input.clientId},${input.subject},${tx.array(input.notebookIds, "UUID")},${tx.array(input.scopes, "TEXT")})
        ON CONFLICT DO NOTHING RETURNING id`;
      return row ?? ({ error: "existing_grant" } as const);
    });
  }
  async function revoke(actor: ManagementActor, id: string) {
    return db.begin(async (tx) => {
      if (!(await fresh(tx, actor))) {
        return "reauth_required";
      }
      const rows =
        await tx`UPDATE integrations.grants SET revoked_at=coalesce(revoked_at,clock_timestamp()) WHERE owner_id=${actor.ownerId} AND id=${id} RETURNING id`;
      return rows.length ? "revoked" : "unknown_grant";
    });
  }
  return { create, list, revoke };
}
