import type { Owner } from "../../../domain/entities/owner.entity";

export type ChallengePurpose = "mfa" | "reset";

export interface ChallengeRepository {
  issue(
    owner: Owner,
    digest: string,
    context: string,
    purpose: ChallengePurpose,
    upgrade?: string,
  ): Promise<void>;
  owner(
    digest: string,
    context: string,
    purpose: ChallengePurpose,
  ): Promise<Owner | undefined>;
  consume(digest: string): Promise<void>;
}
