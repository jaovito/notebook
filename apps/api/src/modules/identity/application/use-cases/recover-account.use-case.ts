import { normalizeLogin } from "../../domain/value-objects/login-name.value-object";
import { parseRecoveryCode } from "../../domain/value-objects/recovery-code.value-object";
import type { Credentials } from "../ports/credentials.port";
import type { IdentityRepository } from "../ports/repositories/identity.repository";
import { issueChallenge } from "../services/challenge.service";

export function createRecoverAccount(
  store: IdentityRepository,
  credentials: Credentials,
) {
  return async function recover(
    rawLogin: string,
    display: string,
    ip: string,
    context: string,
  ) {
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
  };
}
