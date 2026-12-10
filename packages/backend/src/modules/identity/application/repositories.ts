import type { Owner } from "../domain/owner";
import type { Enrollment } from "../domain/recovery";
import type { Envelope } from "../domain/secrets";

export type Purpose = "mfa" | "reset";

export interface StoredRecoveryCode {
  setId: string;
  keyId: string;
  verifier: string;
}

export interface AccountRepository {
  find(login: string): Promise<Owner | undefined>;
  lockCredentials(): Promise<void>;
  confirmStep(owner: Owner, step: number): Promise<void>;
  replaceCredentials(owner: Owner, passwordHash: string, factor: Envelope): Promise<void>;
}

export interface ChallengeRepository {
  issue(
    owner: Owner,
    digest: string,
    context: string,
    purpose: Purpose,
    upgrade?: string,
  ): Promise<void>;
  owner(digest: string, context: string, purpose: Purpose): Promise<Owner | undefined>;
  consume(digest: string): Promise<void>;
}

export interface SessionRepository {
  active(owner: Owner, digest: string): Promise<boolean>;
  issue(owner: Owner, digest: string): Promise<void>;
  removeOld(ownerId: string, digest: string): Promise<void>;
  revoke(digest: string): Promise<string | undefined>;
}

export interface AttemptRepository {
  reserve(subject: string): Promise<string | undefined>;
  release(subject: string, lease: string): Promise<boolean>;
  factorClock(subject: string): Promise<number | undefined>;
  fail(subject: string): Promise<void>;
  clear(subject: string): Promise<void>;
}

export interface RecoveryRepository {
  issue(ownerId: string, bundle: Enrollment): Promise<void>;
  available(owner: Owner, id: string): Promise<StoredRecoveryCode | undefined>;
  consume(id: string): Promise<void>;
}

export interface IdentityTransaction {
  accounts: AccountRepository;
  challenges: ChallengeRepository;
  sessions: SessionRepository;
  attempts: AttemptRepository;
  recovery: RecoveryRepository;
  audit(action: string, subject: string, outcome: string): Promise<void>;
}

export interface IdentityStore {
  transaction<T>(work: (repositories: IdentityTransaction) => Promise<T>): Promise<T>;
  admit(addressKey: string, loginKey: string, recovery: boolean): Promise<boolean>;
  findOwner(login: string): Promise<Owner | undefined>;
  pendingReset(digest: string, context: string): Promise<boolean>;
  touchSession(digest: string): Promise<string | undefined>;
  sessionLogin(digest: string): Promise<string | undefined>;
}
