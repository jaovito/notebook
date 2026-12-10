import type { SQL } from "bun";
import { identityCredentials } from "./adapters/credentials";
import type { ServerKeyring } from "./adapters/keyring";
import { identityStore } from "./adapters/postgres/store";
import type { IdentityService } from "./application/identity";
import { recoveryUseCases } from "./application/recovery";
import { sessionUseCases } from "./application/sessions";
import { createPasswordLogin } from "./application/sign-in";

export async function createIdentity(
  database: SQL,
  keys: ServerKeyring,
): Promise<IdentityService> {
  const store = identityStore(database);
  const credentials = await identityCredentials(keys);
  const login = createPasswordLogin(store, credentials);
  return {
    login,
    ...sessionUseCases(store, credentials, login),
    ...recoveryUseCases(store, credentials),
  };
}
