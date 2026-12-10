import type { Owner } from "../../../domain/entities/owner.entity";
import type { Enrollment } from "../../dtos/factor-enrollment.dto";

export interface StoredRecoveryCode {
  setId: string;
  keyId: string;
  verifier: string;
}

export interface RecoveryRepository {
  issue(ownerId: string, bundle: Enrollment): Promise<void>;
  available(owner: Owner, id: string): Promise<StoredRecoveryCode | undefined>;
  consume(id: string): Promise<void>;
}
