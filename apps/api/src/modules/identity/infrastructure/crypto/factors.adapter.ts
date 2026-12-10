import { createHash, randomBytes } from "node:crypto";
import { Secret, TOTP } from "otpauth";
import type { Envelope } from "../../domain/value-objects/secret-envelope.value-object";
import type { ServerKeyring } from "./keyring.adapter";

export function opaqueToken(): string {
  return randomBytes(32).toString("base64url");
}

export function digest(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function otp(secret: Secret, login: string) {
  return new TOTP({
    issuer: "Notebook",
    label: login,
    period: 30,
    digits: 6,
    algorithm: "SHA1",
    secret,
  });
}

export function enrollment(
  keys: ServerKeyring,
  ownerId: string,
  login: string,
  version: number,
) {
  const secret = new Secret({ size: 20 });
  const factor = keys.encrypt(Buffer.from(secret.base32), {
    ownerId,
    objectId: "authenticator",
    revision: version,
    purpose: "totp",
  });

  const setId = crypto.randomUUID();

  const codes = Array.from({ length: 8 }, () => {
    const id = crypto.randomUUID();
    const text = new Secret({ size: 20 }).base32;
    const envelope = keys.encrypt(Buffer.from(text), {
      ownerId,
      objectId: id,
      revision: version,
      purpose: "recovery",
    });

    const verifier = keys.mac("recovery", [ownerId, setId, id, text]);
    return {
      id,
      setId,
      version,
      envelope,
      verifier,
      keyId: keys.activeKeyId,
      display: `${id}.${text}`,
    };
  });

  return { factor, codes, uri: otp(secret, login).toString() };
}

export function acceptedStep(
  keys: ServerKeyring,
  ownerId: string,
  version: number,
  envelope: Envelope,
  code: string,
  now: number,
): number | undefined {
  const plaintext = keys.decrypt(envelope, {
    ownerId,
    objectId: "authenticator",
    revision: version,
    purpose: "totp",
  });

  const totp = otp(Secret.fromBase32(Buffer.from(plaintext).toString()), "Owner");
  const delta = totp.validate({ token: code, window: 1, timestamp: now });
  if (delta === null || delta > 0) {
    return undefined;
  }

  return Math.floor(now / 30_000) + delta;
}
