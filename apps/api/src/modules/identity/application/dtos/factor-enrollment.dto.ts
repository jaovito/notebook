import type { Envelope } from "../../domain/value-objects/secret-envelope.value-object";

export interface Enrollment {
  factor: Envelope;
  uri: string;
  codes: {
    id: string;
    setId: string;
    version: number;
    envelope: Envelope;
    verifier: string;
    keyId: string;
    display: string;
  }[];
}
