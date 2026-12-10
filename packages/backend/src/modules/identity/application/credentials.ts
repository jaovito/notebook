import type { Owner } from "../domain/owner";
import type { Enrollment } from "../domain/recovery";
import type { StoredRecoveryCode } from "./repositories";

export interface Credentials {
  addressKey(address: string): string;
  loginKey(login: string): string;
  token(): string;
  digest(token: string): string;
  csrf(token: string): string;
  matches(password: string, storedHash: string | undefined): Promise<boolean>;
  hash(password: string): Promise<string>;
  enterHashSlot(): Promise<boolean>;
  leaveHashSlot(): void;
  factorStep(owner: Owner, code: string, now: number): number | undefined;
  enroll(owner: Owner): Enrollment;
  matchesRecovery(
    owner: Owner,
    id: string,
    code: string,
    stored: StoredRecoveryCode | undefined,
  ): boolean;
}
