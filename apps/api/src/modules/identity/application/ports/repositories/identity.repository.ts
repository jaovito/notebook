import type { Owner } from "../../../domain/entities/owner.entity";
import type { IdentityUnitOfWork } from "../identity-unit-of-work.port";

export interface IdentityRepository extends IdentityUnitOfWork {
  admit(addressKey: string, loginKey: string, recovery: boolean): Promise<boolean>;
  findOwner(login: string): Promise<Owner | undefined>;
  pendingReset(digest: string, context: string): Promise<boolean>;
  touchSession(digest: string): Promise<string | undefined>;
  sessionLogin(digest: string): Promise<string | undefined>;
}
