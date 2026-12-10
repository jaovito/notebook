import type { Envelope } from "../value-objects/secret-envelope.value-object";

export interface Owner {
  id: string;
  login: string;
  passwordHash: string;
  credentialVersion: string;
  authEpoch: string;
  factorVersion: number;
  factorEnvelope: Envelope;
  lastStep: number;
  pendingPasswordHash?: string | null;
}

type CredentialGeneration = Pick<Owner, "authEpoch" | "credentialVersion">;

export function sameCredentials(
  previous: CredentialGeneration,
  current: CredentialGeneration,
) {
  return (
    previous.credentialVersion === current.credentialVersion &&
    previous.authEpoch === current.authEpoch
  );
}
