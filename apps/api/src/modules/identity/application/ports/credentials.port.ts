import type { Owner } from "../../domain/entities/owner.entity";
import type { Enrollment } from "../dtos/factor-enrollment.dto";
import type { StoredRecoveryCode } from "./repositories/recovery-code.repository";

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
