import { permittedPassword } from "../../domain/policies/password.policy";
import type { Credentials } from "../ports/credentials.port";
import type { IdentityRepository } from "../ports/repositories/identity.repository";
import { issueChallenge } from "../services/challenge.service";

export function createResetCredentials(
  store: IdentityRepository,
  credentials: Credentials,
) {
  return async function reset(
    token: string,
    password: string,
    ip: string,
    context: string,
  ) {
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
  };
}
