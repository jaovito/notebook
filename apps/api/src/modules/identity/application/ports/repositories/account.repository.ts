import type { Owner } from "../../../domain/entities/owner.entity";
import type { Envelope } from "../../../domain/value-objects/secret-envelope.value-object";

export interface AccountRepository {
  find(login: string): Promise<Owner | undefined>;
  lockCredentials(): Promise<void>;
  confirmStep(owner: Owner, step: number): Promise<void>;
  replaceCredentials(owner: Owner, passwordHash: string, factor: Envelope): Promise<void>;
}
