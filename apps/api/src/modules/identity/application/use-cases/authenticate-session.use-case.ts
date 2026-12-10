import type { Authenticated } from "../dtos/session.dto";
import type { Credentials } from "../ports/credentials.port";
import type { IdentityRepository } from "../ports/repositories/identity.repository";

export function createAuthenticateSession(
  store: IdentityRepository,
  credentials: Credentials,
) {
  return async function session(token: string): Promise<Authenticated | undefined> {
    const ownerId = await store.touchSession(credentials.digest(token));
    return ownerId ? { ownerId, csrfToken: credentials.csrf(token) } : undefined;
  };
}
