import type { SQL } from "bun";
import type { IdentityTransaction } from "../../../application/ports/identity-unit-of-work.port";
import type { IdentityRepository } from "../../../application/ports/repositories/identity.repository";
import { accountRepository } from "./account.repository";
import { admit, attemptRepository, audit } from "./attempt.repository";
import { challengeRepository, pendingReset } from "./challenge.repository";
import { recoveryRepository } from "./recovery-code.repository";
import { sessionLogin, sessionRepository, touchSession } from "./session.repository";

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

export function postgresIdentityRepository(database: SQL): IdentityRepository {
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
