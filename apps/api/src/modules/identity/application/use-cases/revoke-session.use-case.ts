import type { Credentials } from "../ports/credentials.port";
import type { IdentityRepository } from "../ports/repositories/identity.repository";

export function createRevokeSession(store: IdentityRepository, credentials: Credentials) {
  return async function logout(token: string) {
    await store.transaction(async (tx) => {
      const owner = await tx.sessions.revoke(credentials.digest(token));
      if (owner) {
        await tx.audit("session", owner, "revoked");
      }
    });
  };
}
