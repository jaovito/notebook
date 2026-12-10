import type { SQL } from "bun";
import type { IdentityService } from "./application/ports/identity.port";
import { createAuthenticateSession } from "./application/use-cases/authenticate-session.use-case";
import { createReauthenticateSession } from "./application/use-cases/reauthenticate-session.use-case";
import { createRecoverAccount } from "./application/use-cases/recover-account.use-case";
import { createResetCredentials } from "./application/use-cases/reset-credentials.use-case";
import { createRevokeSession } from "./application/use-cases/revoke-session.use-case";
import { createSignIn } from "./application/use-cases/sign-in.use-case";
import { createVerifyFactor } from "./application/use-cases/verify-factor.use-case";
import { identityCredentials } from "./infrastructure/crypto/credentials.adapter";
import type { ServerKeyring } from "./infrastructure/crypto/keyring.adapter";
import { postgresIdentityRepository } from "./infrastructure/repositories/postgres/identity.repository";

export async function createIdentity(
  database: SQL,
  keys: ServerKeyring,
): Promise<IdentityService> {
  const store = postgresIdentityRepository(database);
  const credentials = await identityCredentials(keys);
  const login = createSignIn(store, credentials);
  const verify = createVerifyFactor(store, credentials);
  return {
    login,
    verify,
    session: createAuthenticateSession(store, credentials),
    reauthenticate: createReauthenticateSession(store, credentials, login, verify),
    logout: createRevokeSession(store, credentials),
    recover: createRecoverAccount(store, credentials),
    reset: createResetCredentials(store, credentials),
  };
}
