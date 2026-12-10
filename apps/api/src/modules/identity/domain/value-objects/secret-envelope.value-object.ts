export interface SecretContext {
  ownerId: string;
  objectId: string;
  revision: number;
  purpose: "totp" | "recovery" | "document" | "asset" | "oauth";
}

export interface Packet {
  iv: string;
  data: string;
}

export interface Envelope {
  version: 1;
  keyId: string;
  wrapped: Packet;
  payload: Packet;
}
