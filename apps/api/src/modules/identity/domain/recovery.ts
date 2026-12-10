import type { Envelope } from "./secrets";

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

export function parseRecoveryCode(display: string) {
  const match =
    /^([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\.([A-Z2-7]{32})$/i.exec(
      display,
    );
  return match?.[1] && match[2]
    ? { id: match[1], code: match[2].toUpperCase() }
    : undefined;
}
