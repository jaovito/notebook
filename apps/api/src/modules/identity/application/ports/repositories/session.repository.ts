import type { Owner } from "../../../domain/entities/owner.entity";

export interface SessionRepository {
  active(owner: Owner, digest: string): Promise<boolean>;
  issue(owner: Owner, digest: string): Promise<void>;
  removeOld(ownerId: string, digest: string): Promise<void>;
  revoke(digest: string): Promise<string | undefined>;
}
