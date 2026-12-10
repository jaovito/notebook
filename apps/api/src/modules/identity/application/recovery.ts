import { normalizeLogin, permittedPassword } from "../domain/policy";
import { parseRecoveryCode } from "../domain/recovery";
import { issueChallenge } from "./challenge";
import type { Credentials } from "./credentials";
import type { IdentityStore } from "./repositories";

export function recoveryUseCases(store: IdentityStore, credentials: Credentials) {
  async function recover(rawLogin: string, display: string, ip: string, context: string) {
    const login = normalizeLogin(rawLogin);
    const subject = credentials.loginKey(login);
    if (!(await store.admit(credentials.addressKey(ip), subject, true))) {
      return undefined;
    }
    const input = parseRecoveryCode(display);
    return store.transaction(async (tx) => {
      await tx.accounts.lockCredentials();
      const owner = await tx.accounts.find(login);
      if (!owner || !input) {
        await tx.audit("recovery", subject, "denied");
        return undefined;
      }
      const stored = await tx.recovery.available(owner, input.id);
      if (!credentials.matchesRecovery(owner, input.id, input.code, stored)) {
        await tx.audit("recovery", subject, "denied");
        return undefined;
      }
      await tx.recovery.consume(input.id);
      await tx.audit("recovery", subject, "consumed");
      return issueChallenge(
        tx.challenges,
        credentials,
        owner,
        credentials.digest(context),
        "reset",
      );
    });
  }

  async function reset(token: string, password: string, ip: string, context: string) {
    if (
      !permittedPassword(password) ||
      !(await store.admit(
        credentials.addressKey(ip),
        credentials.loginKey("reset"),
        false,
      ))
    ) {
      return undefined;
    }
    const challenge = credentials.digest(token);
    const contextDigest = credentials.digest(context);
    if (
      !(await store.pendingReset(challenge, contextDigest)) ||
      !(await credentials.enterHashSlot())
    ) {
      return undefined;
    }
    try {
      const hash = await credentials.hash(password);
      return await store.transaction(async (tx) => {
        await tx.accounts.lockCredentials();
        const owner = await tx.challenges.owner(challenge, contextDigest, "reset");
        if (!owner) {
          return undefined;
        }
        const bundle = credentials.enroll(owner);
        await tx.accounts.replaceCredentials(owner, hash, bundle.factor);
        const subject = credentials.loginKey(owner.login);
        await tx.attempts.clear(subject);
        await tx.recovery.issue(owner.id, bundle);
        await tx.audit("credentials", subject, "reset");
        const current = await tx.accounts.find(owner.login);
        if (!current) {
          throw new Error("Owner unavailable during recovery.");
        }
        return {
          challenge: await issueChallenge(
            tx.challenges,
            credentials,
            current,
            contextDigest,
            "mfa",
          ),
          totpUri: bundle.uri,
          recoveryCodes: bundle.codes.map((row) => row.display),
        };
      });
    } finally {
      credentials.leaveHashSlot();
    }
  }
  return { recover, reset };
}
