export interface Envelope {
  nonce: Uint8Array<ArrayBuffer>;
  ciphertext: ArrayBuffer;
}

export async function importAesKey(bytes: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  return crypto.subtle.importKey("raw", bytes, "AES-GCM", false, ["encrypt", "decrypt"]);
}

function algorithm(
  nonce: Uint8Array<ArrayBuffer>,
  context: readonly (string | number)[],
) {
  return {
    name: "AES-GCM",
    iv: nonce,
    tagLength: 128,
    additionalData: new TextEncoder().encode(JSON.stringify(context)),
  };
}

export async function seal(
  key: CryptoKey,
  data: Uint8Array<ArrayBuffer>,
  context: readonly (string | number)[],
): Promise<Envelope> {
  const nonce = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt(algorithm(nonce, context), key, data);
  return { nonce, ciphertext };
}

export async function open(
  key: CryptoKey,
  envelope: Envelope,
  context: readonly (string | number)[],
) {
  return crypto.subtle.decrypt(
    algorithm(envelope.nonce, context),
    key,
    envelope.ciphertext,
  );
}
