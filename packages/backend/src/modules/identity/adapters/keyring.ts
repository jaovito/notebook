import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  hkdfSync,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";

export interface SecretContext {
  ownerId: string;
  objectId: string;
  revision: number;
  purpose: "totp" | "recovery" | "document" | "asset";
}

interface Packet {
  iv: string;
  data: string;
}

export interface Envelope {
  version: 1;
  keyId: string;
  wrapped: Packet;
  payload: Packet;
}

export interface KeyringConfig {
  activeKeyId: string;
  keys: Record<string, string>;
  indexKeyId?: string;
}

function seal(key: Uint8Array, plaintext: Uint8Array, aad: string): Packet {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv, { authTagLength: 16 });
  cipher.setAAD(Buffer.from(aad));
  const data = Buffer.concat([
    cipher.update(plaintext),
    cipher.final(),
    cipher.getAuthTag(),
  ]);
  return { iv: iv.toString("base64url"), data: data.toString("base64url") };
}

function open(key: Uint8Array, packet: Packet, aad: string): Buffer {
  const iv = Buffer.from(packet.iv, "base64url");
  const data = Buffer.from(packet.data, "base64url");
  if (iv.length !== 12 || data.length < 16) {
    throw new Error("Invalid encrypted envelope.");
  }

  const decipher = createDecipheriv("aes-256-gcm", key, iv, { authTagLength: 16 });
  decipher.setAAD(Buffer.from(aad));
  decipher.setAuthTag(data.subarray(-16));
  return Buffer.concat([decipher.update(data.subarray(0, -16)), decipher.final()]);
}

function contextLabel(context: SecretContext, scope: string) {
  return JSON.stringify([
    "notebook",
    1,
    scope,
    context.purpose,
    context.ownerId,
    context.objectId,
    context.revision,
  ]);
}

export class ServerKeyring {
  readonly activeKeyId: string;
  readonly indexKeyId: string;
  readonly #masters = new Map<string, Buffer>();

  constructor(config: KeyringConfig) {
    if (!config || typeof config.keys !== "object" || !config.keys) {
      throw new Error("Invalid keyring configuration.");
    }
    for (const [id, encoded] of Object.entries(config.keys)) {
      if (
        !/^[a-zA-Z0-9_-]{1,32}$/.test(id) ||
        typeof encoded !== "string" ||
        !/^[A-Za-z0-9+/]{43}=$/.test(encoded)
      ) {
        throw new Error("A keyring entry must contain a named 256-bit key.");
      }
      this.#masters.set(id, Buffer.from(encoded, "base64"));
    }
    this.activeKeyId = config.activeKeyId;
    this.indexKeyId = config.indexKeyId ?? "v1";
    if (!this.#masters.has(this.activeKeyId) || !this.#masters.has(this.indexKeyId)) {
      throw new Error("The active and index keys must exist in the keyring.");
    }
  }

  #derive(id: string, purpose: string): Buffer {
    const key = this.#masters.get(id);
    if (!key) {
      throw new Error("The envelope key is unavailable.");
    }
    return Buffer.from(hkdfSync("sha256", key, "notebook/server/v1", purpose, 32));
  }

  mac(
    purpose: "recovery" | "guard" | "csrf",
    fields: string[],
    keyId = this.activeKeyId,
  ): string {
    return createHmac("sha256", this.#derive(keyId, `hmac/${purpose}`))
      .update(JSON.stringify(fields))
      .digest("hex");
  }

  encrypt(plaintext: Uint8Array, context: SecretContext): Envelope {
    const dek = randomBytes(32);
    const kek = this.#derive(this.activeKeyId, `kek/${context.purpose}`);
    return {
      version: 1,
      keyId: this.activeKeyId,
      wrapped: seal(kek, dek, contextLabel(context, "dek")),
      payload: seal(dek, plaintext, contextLabel(context, "data")),
    };
  }

  #unwrap(
    envelope: Pick<Envelope, "version" | "keyId" | "wrapped">,
    context: SecretContext,
  ) {
    if (envelope.version !== 1) {
      throw new Error("Unsupported envelope version.");
    }
    return open(
      this.#derive(envelope.keyId, `kek/${context.purpose}`),
      envelope.wrapped,
      contextLabel(context, "dek"),
    );
  }

  decrypt(envelope: Envelope, context: SecretContext): Uint8Array {
    return open(
      this.#unwrap(envelope, context),
      envelope.payload,
      contextLabel(context, "data"),
    );
  }

  rewrapKey(
    envelope: Pick<Envelope, "version" | "keyId" | "wrapped">,
    context: SecretContext,
  ): Pick<Envelope, "keyId" | "wrapped"> {
    const dek = this.#unwrap(envelope, context);

    try {
      return {
        keyId: this.activeKeyId,
        wrapped: seal(
          this.#derive(this.activeKeyId, `kek/${context.purpose}`),
          dek,
          contextLabel(context, "dek"),
        ),
      };
    } finally {
      dek.fill(0);
    }
  }
  rewrap(envelope: Envelope, context: SecretContext): Envelope {
    return { ...envelope, ...this.rewrapKey(envelope, context) };
  }
}

export function sameSecret(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}
