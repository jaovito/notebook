import { createHash } from "node:crypto";
import type { SQL } from "bun";
import { type AdapterFactory, type AdapterPayload, errors } from "oidc-provider";
import type { Envelope, SecretContext, ServerKeyring } from "../../../../identity/public";

interface StoredState {
  id: string;
  envelope: Envelope;
  consumed: number | null;
}

const grantMembers = new Set([
  "AccessToken",
  "AuthorizationCode",
  "RefreshToken",
  "DeviceCode",
  "BackchannelAuthenticationRequest",
  "PreAuthorizedCode",
]);

function digest(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

function optionalDigest(value: string | undefined) {
  return value ? digest(value) : null;
}

function stateContext(model: string, id: string): SecretContext {
  return { ownerId: "oauth", objectId: `${model}/${id}`, revision: 1, purpose: "oauth" };
}

export function postgresOAuthState(db: SQL, keys: ServerKeyring): AdapterFactory {
  return (model) => {
    function decode(row: StoredState | undefined): AdapterPayload | undefined {
      if (!row) {
        return;
      }

      const plaintext = keys.decrypt(row.envelope, stateContext(model, row.id));
      const payload: AdapterPayload = JSON.parse(Buffer.from(plaintext).toString("utf8"));
      return row.consumed === null ? payload : { ...payload, consumed: row.consumed };
    }

    return {
      async upsert(id, payload, expiresIn) {
        const hashed = digest(id);
        const context = stateContext(model, hashed);
        const envelope = keys.encrypt(Buffer.from(JSON.stringify(payload)), context);
        const grantId = grantMembers.has(model) ? optionalDigest(payload.grantId) : null;

        await db`INSERT INTO integrations.oauth_state(model,id,envelope,expires_at,grant_id,uid,user_code)
          VALUES (${model},${hashed},${JSON.stringify(envelope)}::text::jsonb,
            clock_timestamp()+make_interval(secs=>${expiresIn ?? null}::float8),${grantId},
            ${optionalDigest(payload.uid)},${optionalDigest(payload.userCode)})
          ON CONFLICT(model,id) DO UPDATE SET envelope=excluded.envelope,
            expires_at=excluded.expires_at,grant_id=excluded.grant_id,uid=excluded.uid,user_code=excluded.user_code`;
      },
      async find(id) {
        const [row] = await db<StoredState[]>`SELECT id,envelope,
          floor(extract(epoch FROM consumed_at))::float8 AS consumed FROM integrations.oauth_state
          WHERE model=${model} AND id=${digest(id)} AND (expires_at IS NULL OR expires_at>clock_timestamp())`;

        return decode(row);
      },
      async findByUid(uid) {
        const [row] = await db<StoredState[]>`SELECT id,envelope,
          floor(extract(epoch FROM consumed_at))::float8 AS consumed FROM integrations.oauth_state
          WHERE model=${model} AND uid=${digest(uid)} AND (expires_at IS NULL OR expires_at>clock_timestamp())
          ORDER BY expires_at DESC LIMIT 1`;

        return decode(row);
      },
      async findByUserCode(code) {
        const [row] = await db<StoredState[]>`SELECT id,envelope,
          floor(extract(epoch FROM consumed_at))::float8 AS consumed FROM integrations.oauth_state
          WHERE model=${model} AND user_code=${digest(code)} AND (expires_at IS NULL OR expires_at>clock_timestamp())
          ORDER BY expires_at DESC LIMIT 1`;

        return decode(row);
      },
      async consume(id) {
        const [row] =
          await db`UPDATE integrations.oauth_state SET consumed_at=clock_timestamp()
          WHERE model=${model} AND id=${digest(id)} AND (expires_at IS NULL OR expires_at>clock_timestamp())
            AND consumed_at IS NULL RETURNING id`;

        if (!row) {
          throw new errors.InvalidGrant("The grant is no longer available.");
        }
      },
      async destroy(id) {
        await db`DELETE FROM integrations.oauth_state WHERE model=${model} AND id=${digest(id)}`;
      },
      async revokeByGrantId(grantId) {
        await db`DELETE FROM integrations.oauth_state WHERE model=${model} AND grant_id=${digest(grantId)}`;
      },
    };
  };
}

export async function collectOAuthState(db: SQL) {
  await db`DELETE FROM integrations.oauth_state WHERE (model,id) IN (
    SELECT model,id FROM integrations.oauth_state WHERE expires_at<=clock_timestamp()
    ORDER BY expires_at LIMIT 256 FOR UPDATE SKIP LOCKED
  )`;
}

export async function checkOAuthState(db: SQL) {
  await db`SELECT id FROM integrations.oauth_state LIMIT 0`;
}
