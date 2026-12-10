import { sameCredentials } from "../../domain/entities/owner.entity";
import { needsPasswordUpgrade } from "../../domain/policies/password-hash.policy";
import { normalizeLogin } from "../../domain/value-objects/login-name.value-object";
import type { Credentials } from "../ports/credentials.port";
import type { IdentityRepository } from "../ports/repositories/identity.repository";
import { issueChallenge } from "../services/challenge.service";

export function createSignIn(store: IdentityRepository, credentials: Credentials) {
  return async function login(
    rawLogin: string,
    password: string,
    ip: string,
    context: string,
  ) {
    const login = normalizeLogin(rawLogin);
    const subject = credentials.loginKey(login);
    const admitted = await store.admit(credentials.addressKey(ip), subject, false);
    if (!admitted || !(await credentials.enterHashSlot())) {
      return undefined;
    }
    try {
      const lease = await store.transaction((tx) => tx.attempts.reserve(subject));
      if (!lease) {
        return undefined;
      }
      const owner = await store.findOwner(login);
      const matches = await credentials.matches(password, owner?.passwordHash);
      const upgrade =
        matches && owner && needsPasswordUpgrade(owner.passwordHash)
          ? await credentials.hash(password)
          : undefined;

      return await store.transaction(async (tx) => {
        if (!(await tx.attempts.release(subject, lease))) {
          return undefined;
        }
        const current = await tx.accounts.find(login);
        if (!matches || !owner || !current || !sameCredentials(owner, current)) {
          await tx.attempts.fail(subject);
          await tx.audit("password", subject, "denied");
          return undefined;
        }
        await tx.audit("password", subject, "mfa-required");
        return issueChallenge(
          tx.challenges,
          credentials,
          current,
          credentials.digest(context),
          "mfa",
          upgrade,
        );
      });
    } finally {
      credentials.leaveHashSlot();
    }
  };
}
