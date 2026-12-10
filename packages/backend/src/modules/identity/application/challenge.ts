import type { Owner } from "../domain/owner";
import type { Credentials } from "./credentials";
import type { ChallengeRepository, Purpose } from "./repositories";

export async function issueChallenge(
  challenges: ChallengeRepository,
  credentials: Credentials,
  owner: Owner,
  contextDigest: string,
  purpose: Purpose,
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
