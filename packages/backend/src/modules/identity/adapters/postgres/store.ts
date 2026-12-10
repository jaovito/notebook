import type { SQL } from "bun";
import type { IdentityStore, IdentityTransaction } from "../../application/repositories";
import { accountRepository } from "./accounts";
import { admit, attemptRepository, audit } from "./admission";
import { challengeRepository, pendingReset } from "./challenges";
import { recoveryRepository } from "./recovery-codes";
import { sessionLogin, sessionRepository, touchSession } from "./sessions";

function repositories(tx: SQL): IdentityTransaction {
  return {
    accounts: accountRepository(tx),
    challenges: challengeRepository(tx),
    recovery: recoveryRepository(tx),
    attempts: attemptRepository(tx),
    sessions: sessionRepository(tx),
    audit: (action, subject, outcome) => audit(tx, action, subject, outcome),
  };
}

export function identityStore(database: SQL): IdentityStore {
  const accounts = accountRepository(database);
  return {
    transaction: (work) => database.begin((tx) => work(repositories(tx))),
    admit: (address, login, recovery) => admit(database, address, login, recovery),
    findOwner: accounts.find,
    pendingReset: (digest, context) => pendingReset(database, digest, context),
    touchSession: (digest) => touchSession(database, digest),
    sessionLogin: (digest) => sessionLogin(database, digest),
  };
}

export async function expireAuthenticationData(database: SQL) {
  await database`SELECT identity.expire_authentication_data()`;
}
