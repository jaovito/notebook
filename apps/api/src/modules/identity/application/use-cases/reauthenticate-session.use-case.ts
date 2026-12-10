import type { Credentials } from "../ports/credentials.port";
import type { IdentityService } from "../ports/identity.port";
import type { IdentityRepository } from "../ports/repositories/identity.repository";

export function createReauthenticateSession(
  store: IdentityRepository,
  credentials: Credentials,
  login: IdentityService["login"],
  verify: IdentityService["verify"],
) {
  return async function reauthenticate(
    sessionToken: string,
    password: string,
    code: string,
    ip: string,
  ) {
    const ownerLogin = await store.sessionLogin(credentials.digest(sessionToken));
    if (!ownerLogin) {
      return undefined;
    }
    const context = credentials.token();
    const challenge = await login(ownerLogin, password, ip, context);
    return challenge
      ? verify(challenge, code, ip, context, sessionToken, true)
      : undefined;
  };
}
