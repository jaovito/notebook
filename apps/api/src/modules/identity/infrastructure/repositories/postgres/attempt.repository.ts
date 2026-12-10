import type { SQL } from "bun";
import type { AttemptRepository } from "../../../application/ports/repositories/attempt.repository";

async function consume(tx: SQL, bucket: string, seconds: number, limit: number) {
  const rows = await tx`INSERT INTO identity.admission AS a(bucket,expires_at,requests)
    VALUES (${bucket},now()+${seconds} * interval '1 second',1)
    ON CONFLICT(bucket) DO UPDATE SET
      requests=CASE WHEN a.expires_at<=now() THEN 1 ELSE a.requests+1 END,
      expires_at=CASE WHEN a.expires_at<=now() THEN excluded.expires_at ELSE a.expires_at END
    WHERE a.expires_at<=now() OR a.requests<${limit} RETURNING requests`;
  return rows.length > 0;
}

export async function admit(db: SQL, source: string, subject: string, recovery: boolean) {
  return db.begin(async (tx) => {
    if (!(await consume(tx, "global", 60, 60))) {
      return false;
    }
    if (!(await consume(tx, `ip.${source}`, 300, 20))) {
      return false;
    }
    if (
      recovery &&
      (!(await consume(tx, `recovery.ip.${source}`, 3600, 5)) ||
        !(await consume(tx, `recovery.owner.${subject}`, 3600, 5)))
    ) {
      return false;
    }
    return true;
  });
}

async function reserveLogin(tx: SQL, subject: string) {
  await tx`INSERT INTO identity.login_guards(subject) VALUES (${subject}) ON CONFLICT DO NOTHING`;
  const lease = crypto.randomUUID();
  const rows =
    await tx`UPDATE identity.login_guards SET lease=${lease},lease_until=clock_timestamp()+interval '30 seconds'
    WHERE subject=${subject} AND (locked_until IS NULL OR locked_until<=clock_timestamp())
      AND (lease_until IS NULL OR lease_until<=clock_timestamp()) RETURNING subject`;
  return rows.length ? lease : undefined;
}

async function recordFailure(tx: SQL, subject: string) {
  const [row] = await tx<{ failures: number; level: number }[]>`
    UPDATE identity.login_guards SET
      level=CASE WHEN last_failure<now()-interval '24 hours' THEN 0 ELSE level END,
      failures=CASE WHEN window_start<now()-interval '15 minutes' THEN 1 ELSE failures+1 END,
      window_start=CASE WHEN window_start<now()-interval '15 minutes' THEN now() ELSE window_start END,
      last_failure=now()
    WHERE subject=${subject} AND (locked_until IS NULL OR locked_until<=now()) RETURNING failures,level`;

  if (row && row.failures >= 5) {
    const minutes = [1, 5, 15][Math.min(row.level, 2)] ?? 15;
    await tx`UPDATE identity.login_guards SET failures=0,level=least(level+1,3),locked_until=now()+${minutes}*interval '1 minute',window_start=now()
      WHERE subject=${subject}`;
  }
}

export async function audit(tx: SQL, action: string, subject: string, outcome: string) {
  await tx`INSERT INTO identity.audit_events(action,subject,outcome) VALUES (${action},${subject},${outcome})`;
}

export function attemptRepository(tx: SQL): AttemptRepository {
  return {
    reserve: (subject) => reserveLogin(tx, subject),
    async release(subject, lease) {
      const rows =
        await tx`UPDATE identity.login_guards SET lease=NULL,lease_until=NULL WHERE subject=${subject}
        AND lease=${lease} AND lease_until>clock_timestamp() AND (locked_until IS NULL OR locked_until<=now()) RETURNING subject`;
      return rows.length > 0;
    },

    async factorClock(subject) {
      await tx`INSERT INTO identity.login_guards(subject) VALUES (${subject}) ON CONFLICT DO NOTHING`;
      const [guard] = await tx<{ allowed: boolean; clock: number }[]>`
        SELECT (locked_until IS NULL OR locked_until<=now()) AS allowed,extract(epoch FROM clock_timestamp())::double precision*1000 AS clock
        FROM identity.login_guards WHERE subject=${subject} FOR UPDATE`;
      return guard?.allowed ? guard.clock : undefined;
    },
    fail: (subject) => recordFailure(tx, subject),
    async clear(subject) {
      await tx`DELETE FROM identity.login_guards WHERE subject=${subject}`;
    },
  };
}
