import type { Owner } from "../../domain/entities/owner.entity";
import type { Credentials } from "../ports/credentials.port";
import type {
  ChallengePurpose,
  ChallengeRepository,
} from "../ports/repositories/challenge.repository";

export async function issueChallenge(
  challenges: ChallengeRepository,
  credentials: Credentials,
  owner: Owner,
  contextDigest: string,
  purpose: ChallengePurpose,
  upgrade?: string,
) {
  const token = credentials.token();
  await challenges.issue(
    owner,
    credentials.digest(token),
    contextDigest,
    purpose,
    upgrade,
  );
  return token;
}
