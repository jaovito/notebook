import type { AccountRepository } from "./repositories/account.repository";
import type { AttemptRepository } from "./repositories/attempt.repository";
import type { ChallengeRepository } from "./repositories/challenge.repository";
import type { RecoveryRepository } from "./repositories/recovery-code.repository";
import type { SessionRepository } from "./repositories/session.repository";

export interface IdentityTransaction {
  accounts: AccountRepository;
  challenges: ChallengeRepository;
  sessions: SessionRepository;
  attempts: AttemptRepository;
  recovery: RecoveryRepository;
  audit(action: string, subject: string, outcome: string): Promise<void>;
}

export interface IdentityUnitOfWork {
  transaction<T>(work: (repositories: IdentityTransaction) => Promise<T>): Promise<T>;
}
