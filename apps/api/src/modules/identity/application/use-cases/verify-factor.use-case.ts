import type { Owner } from "../../domain/entities/owner.entity";
import type { Credentials } from "../ports/credentials.port";
import type { IdentityTransaction } from "../ports/identity-unit-of-work.port";
import type { IdentityRepository } from "../ports/repositories/identity.repository";

async function confirmFactor(
  tx: IdentityTransaction,
  credentials: Credentials,
  subject: string,
  owner: Owner,
  code: string,
) {
  const now = await tx.attempts.factorClock(subject);
  if (now === undefined) {
    return false;
  }
  const step = credentials.factorStep(owner, code, now);
  if (step === undefined || step <= owner.lastStep) {
    await tx.attempts.fail(subject);
    await tx.audit("mfa", subject, "denied");
    return false;
  }
  await tx.accounts.confirmStep(owner, step);
  return true;
}

export function createVerifyFactor(store: IdentityRepository, credentials: Credentials) {
  return async function verify(
    token: string,
    code: string,
    ip: string,
    context: string,
    oldSession?: string,
    requireSession = false,
  ) {
    if (
      !(await store.admit(credentials.addressKey(ip), credentials.loginKey("mfa"), false))
    ) {
      return undefined;
    }
    return store.transaction(async (tx) => {
      await tx.accounts.lockCredentials();
      const challenge = credentials.digest(token);
      const owner = await tx.challenges.owner(
        challenge,
        credentials.digest(context),
        "mfa",
      );
      if (!owner) {
        return undefined;
      }
      if (
        requireSession &&
        (!oldSession ||
          !(await tx.sessions.active(owner, credentials.digest(oldSession))))
      ) {
        return undefined;
      }
      const subject = credentials.loginKey(owner.login);
      if (!(await confirmFactor(tx, credentials, subject, owner, code))) {
        return undefined;
      }
      await tx.challenges.consume(challenge);
      await tx.attempts.clear(subject);
      if (oldSession) {
        await tx.sessions.removeOld(owner.id, credentials.digest(oldSession));
      }
      const sessionToken = credentials.token();
      await tx.sessions.issue(owner, credentials.digest(sessionToken));
      await tx.audit("session", subject, "issued");
      return {
        sessionToken,
        ownerId: owner.id,
        csrfToken: credentials.csrf(sessionToken),
      };
    });
  };
}
