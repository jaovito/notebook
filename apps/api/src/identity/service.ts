import {
  type Envelope,
  normalizeLogin,
  permittedPassword,
  type ServerKeyring,
  sameSecret,
} from "@caderno/backend/identity";
import type { SQL } from "bun";
import { admit, audit, recordFailure, reserveLogin } from "./admission";
import {
  acceptedStep,
  digest,
  enrollment,
  hashOptions,
  insertCodes,
  opaqueToken,
} from "./factors";

import { HashSlots } from "./hash-slots";

interface Owner {
  pending_phc?: string;
  id: string;
  login_key: string;
  status: string;
  credential_version: string;
  auth_epoch: string;
  factor_version: number;
  factor_envelope: Envelope;
  password_phc: string;
  last_step: number;
}

export interface Authenticated {
  ownerId: string;
  csrfToken: string;
}

async function findOwner(tx: SQL, login: string) {
  const [owner] = await tx<
    Owner[]
  >`SELECT * FROM identity.owner_login WHERE login_key=${login} AND status='active'`;
  return owner;
}

async function challenge(
  tx: SQL,
  owner: Owner,
  contextDigest: string,
  purpose: "mfa" | "reset",
  upgradedPhc?: string,
) {
  const token = opaqueToken();
  await tx`INSERT INTO identity.challenges(digest,owner_id,credential_version,auth_epoch,context_digest,purpose,pending_phc)
    VALUES (${digest(token)},${owner.id},${owner.credential_version},${owner.auth_epoch},${contextDigest},${purpose},${upgradedPhc ?? null})`;
  return token;
}

async function challengeOwner(
  tx: SQL,
  token: string,
  contextDigest: string,
  purpose: "mfa" | "reset",
) {
  // Serialize all factor changes and session creation for this single-owner application.
  await tx`SELECT owner_id FROM identity.owner_security FOR UPDATE`;
  const [owner] = await tx<
    Owner[]
  >`SELECT o.*,c.pending_phc FROM identity.challenges c JOIN identity.owner_login o ON o.id=c.owner_id
    WHERE c.digest=${digest(token)} AND c.purpose=${purpose} AND c.context_digest=${contextDigest}
    AND o.status='active' AND c.credential_version::text=o.credential_version AND c.auth_epoch::text=o.auth_epoch AND c.expires_at>clock_timestamp()`;
  return owner;
}

function needsPasswordUpgrade(phc: string) {
  const parameters = /^\$argon2id\$v=19\$m=(\d+),t=(\d+),p=(\d+)\$/.exec(phc);
  return (
    !parameters ||
    Number(parameters[1]) < hashOptions.memoryCost ||
    Number(parameters[2]) < hashOptions.timeCost
  );
}

async function consumeFactor(
  tx: SQL,
  keys: ServerKeyring,
  owner: Owner,
  code: string,
  subject: string,
) {
  await tx`INSERT INTO identity.login_guards(subject) VALUES (${subject}) ON CONFLICT DO NOTHING`;
  const [guard] = await tx<{ allowed: boolean; clock: number }[]>`
        SELECT (locked_until IS NULL OR locked_until<=now()) AS allowed,extract(epoch FROM clock_timestamp())::double precision*1000 AS clock FROM identity.login_guards WHERE subject=${subject} FOR UPDATE`;
  if (!guard?.allowed) {
    return false;
  }
  const step = acceptedStep(
    keys,
    owner.id,
    owner.factor_version,
    owner.factor_envelope,
    code,
    guard.clock,
  );
  if (step === undefined || step <= owner.last_step) {
    await recordFailure(tx, subject);
    await audit(tx, "mfa", subject, "denied");
    return false;
  }

  await tx`UPDATE identity.owner_security SET confirmed_at=coalesce(confirmed_at,now()),last_step=${step} WHERE owner_id=${owner.id}`;
  if (owner.pending_phc) {
    await tx`SELECT identity.set_owner_password(${owner.id},${owner.pending_phc})`;
  }
  return true;
}

async function activeSession(tx: SQL, owner: Owner, token?: string) {
  if (!token) {
    return false;
  }
  const [session] =
    await tx`SELECT 1 FROM identity.sessions WHERE digest=${digest(token)} AND owner_id=${owner.id} AND auth_epoch=${owner.auth_epoch} AND last_seen>now()-interval '24 hours' AND expires_at>now() FOR UPDATE`;
  return Boolean(session);
}

export async function createIdentity(database: SQL, keys: ServerKeyring) {
  const dummyHash = await Bun.password.hash(opaqueToken(), hashOptions);
  const hashSlots = new HashSlots();

  function sessionCsrf(token: string) {
    return keys.mac("csrf", ["session", token], keys.indexKeyId);
  }

  async function login(rawLogin: string, password: string, ip: string, context: string) {
    const loginKey = normalizeLogin(rawLogin);
    const subject = await admit(database, keys, ip, loginKey, false);
    if (!subject || !(await hashSlots.enter())) {
      return undefined;
    }
    try {
      const lease = await database.begin((tx) => reserveLogin(tx, subject));
      if (!lease) {
        return undefined;
      }
      const owner = await findOwner(database, loginKey);
      const matches = await Bun.password.verify(
        password,
        owner?.password_phc ?? dummyHash,
      );

      const upgradedPhc =
        matches && owner && needsPasswordUpgrade(owner.password_phc)
          ? await Bun.password.hash(password, hashOptions)
          : undefined;
      return await database.begin(async (tx) => {
        const acquired =
          await tx`UPDATE identity.login_guards SET lease=NULL,lease_until=NULL WHERE subject=${subject}
          AND lease=${lease} AND lease_until>clock_timestamp() AND (locked_until IS NULL OR locked_until<=now()) RETURNING subject`;
        if (!acquired.length) {
          return undefined;
        }
        const current = await findOwner(tx, loginKey);
        if (
          !matches ||
          !owner ||
          !current ||
          owner.credential_version !== current.credential_version ||
          owner.auth_epoch !== current.auth_epoch
        ) {
          await recordFailure(tx, subject);
          await audit(tx, "password", subject, "denied");
          return undefined;
        }

        await audit(tx, "password", subject, "mfa-required");
        return challenge(tx, current, digest(context), "mfa", upgradedPhc);
      });
    } finally {
      hashSlots.leave();
    }
  }

  async function verify(
    token: string,
    code: string,
    ip: string,
    context: string,
    oldSession?: string,
    requireSession = false,
  ) {
    if (!(await admit(database, keys, ip, "mfa", false))) {
      return undefined;
    }
    return database.begin(async (tx) => {
      const owner = await challengeOwner(tx, token, digest(context), "mfa");
      if (!owner) {
        return undefined;
      }
      if (requireSession && !(await activeSession(tx, owner, oldSession))) {
        return undefined;
      }
      const subject = keys.mac("guard", ["login", owner.login_key], keys.indexKeyId);
      if (!(await consumeFactor(tx, keys, owner, code, subject))) {
        return undefined;
      }
      await tx`DELETE FROM identity.challenges WHERE digest=${digest(token)}`;
      await tx`DELETE FROM identity.login_guards WHERE subject=${subject}`;
      if (oldSession) {
        await tx`DELETE FROM identity.sessions WHERE digest=${digest(oldSession)} AND owner_id=${owner.id}`;
      }
      const sessionToken = opaqueToken();
      await tx`INSERT INTO identity.sessions(digest,owner_id,auth_epoch) VALUES (${digest(sessionToken)},${owner.id},${owner.auth_epoch})`;
      await audit(tx, "session", subject, "issued");
      return { sessionToken, ownerId: owner.id, csrfToken: sessionCsrf(sessionToken) };
    });
  }

  async function session(token: string): Promise<Authenticated | undefined> {
    const [row] = await database<
      { owner_id: string }[]
    >`UPDATE identity.sessions s SET last_seen=now() FROM identity.accounts a
      WHERE s.digest=${digest(token)} AND s.owner_id=a.id AND a.status='active' AND a.auth_epoch=s.auth_epoch
      AND s.expires_at>now() AND s.last_seen>now()-interval '24 hours' RETURNING s.owner_id`;
    return row && { ownerId: row.owner_id, csrfToken: sessionCsrf(token) };
  }

  async function reauthenticate(
    sessionToken: string,
    password: string,
    code: string,
    ip: string,
  ) {
    const [owner] = await database<
      { login_key: string }[]
    >`SELECT o.login_key FROM identity.sessions s JOIN identity.owner_login o ON o.id=s.owner_id
      WHERE s.digest=${digest(sessionToken)} AND o.status='active' AND s.auth_epoch::text=o.auth_epoch AND s.last_seen>now()-interval '24 hours' AND s.expires_at>now()`;
    if (!owner) {
      return undefined;
    }
    const context = opaqueToken();
    const pending = await login(owner.login_key, password, ip, context);
    return pending ? verify(pending, code, ip, context, sessionToken, true) : undefined;
  }

  async function logout(token: string) {
    await database.begin(async (tx) => {
      const sessions = await tx<
        { owner_id: string }[]
      >`DELETE FROM identity.sessions WHERE digest=${digest(token)} RETURNING owner_id`;
      if (sessions[0]) {
        await audit(tx, "session", sessions[0].owner_id, "revoked");
      }
    });
  }

  async function recover(rawLogin: string, display: string, ip: string, context: string) {
    const loginKey = normalizeLogin(rawLogin);
    const subject = await admit(database, keys, ip, loginKey, true);
    if (!subject) {
      return undefined;
    }
    const match =
      /^([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\.([A-Z2-7]{32})$/i.exec(
        display,
      );
    return database.begin(async (tx) => {
      await tx`SELECT owner_id FROM identity.owner_security FOR UPDATE`;
      const owner = await findOwner(tx, loginKey);
      if (!owner || !match) {
        await audit(tx, "recovery", subject, "denied");
        return undefined;
      }
      const id = match[1] ?? "";
      const [row] = await tx<
        { set_id: string; key_id: string; verifier: string }[]
      >`SELECT set_id,key_id,verifier FROM identity.recovery_codes
        WHERE id=${id} AND owner_id=${owner.id} AND version=${owner.factor_version} AND used_at IS NULL FOR UPDATE`;

      const verifier = keys.mac(
        "recovery",
        [owner.id, row?.set_id ?? "", id, (match[2] ?? "").toUpperCase()],
        row?.key_id,
      );
      if (!row || !sameSecret(row.verifier, verifier)) {
        await audit(tx, "recovery", subject, "denied");
        return undefined;
      }

      await tx`UPDATE identity.recovery_codes SET used_at=now() WHERE id=${id}`;
      await audit(tx, "recovery", subject, "consumed");
      return challenge(tx, owner, digest(context), "reset");
    });
  }

  async function reset(token: string, password: string, ip: string, context: string) {
    if (
      !permittedPassword(password) ||
      !(await admit(database, keys, ip, "reset", false))
    ) {
      return undefined;
    }
    const contextDigest = digest(context);
    const [pending] =
      await database`SELECT 1 FROM identity.challenges WHERE digest=${digest(token)} AND context_digest=${contextDigest} AND purpose='reset' AND expires_at>now()`;
    if (!pending || !(await hashSlots.enter())) {
      return undefined;
    }
    try {
      const phc = await Bun.password.hash(password, hashOptions);
      return await database.begin(async (tx) => {
        const owner = await challengeOwner(tx, token, contextDigest, "reset");
        if (!owner) {
          return undefined;
        }
        const version = owner.factor_version + 1;
        const bundle = enrollment(keys, owner.id, owner.login_key, version);
        await tx`SELECT identity.set_owner_password(${owner.id},${phc})`;
        await tx`UPDATE identity.accounts SET auth_epoch=auth_epoch+1,credential_version=credential_version+1 WHERE id=${owner.id}`;
        await tx`UPDATE identity.owner_security SET factor_envelope=${JSON.stringify(bundle.factor)}::text::jsonb,factor_version=${version},confirmed_at=NULL,last_step=-1 WHERE owner_id=${owner.id}`;
        await tx`DELETE FROM identity.sessions WHERE owner_id=${owner.id}`;
        await tx`DELETE FROM identity.challenges WHERE owner_id=${owner.id}`;
        await tx`DELETE FROM identity.recovery_codes WHERE owner_id=${owner.id}`;
        const subject = keys.mac("guard", ["login", owner.login_key], keys.indexKeyId);
        await tx`DELETE FROM identity.login_guards WHERE subject=${subject}`;
        await insertCodes(tx, owner.id, bundle);
        await audit(tx, "credentials", subject, "reset");
        const current = await findOwner(tx, owner.login_key);
        if (!current) {
          throw new Error("Owner unavailable during recovery.");
        }
        return {
          challenge: await challenge(tx, current, contextDigest, "mfa"),
          totpUri: bundle.uri,
          recoveryCodes: bundle.codes.map((row) => row.display),
        };
      });
    } finally {
      hashSlots.leave();
    }
  }

  return { login, verify, session, logout, recover, reset, reauthenticate };
}

export type IdentityService = Awaited<ReturnType<typeof createIdentity>>;
