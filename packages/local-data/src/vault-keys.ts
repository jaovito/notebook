import { importAesKey, open, seal } from "./crypto";
import type { Header } from "./tables";

function deriveKey(phrase: string, salt: Uint8Array<ArrayBuffer>) {
  const worker = new Worker(new URL("./derive.worker.ts", import.meta.url), {
    type: "module",
  });
  return new Promise<Uint8Array<ArrayBuffer>>((resolve, reject) => {
    worker.onmessage = (event: MessageEvent<unknown>) => {
      worker.terminate();
      if (event.data instanceof Uint8Array && event.data.byteLength === 32) {
        resolve(new Uint8Array(event.data));
      } else {
        reject(new Error("Could not derive the vault key."));
      }
    };
    worker.onerror = () => {
      worker.terminate();
      reject(new Error("The vault key worker could not start."));
    };

    worker.postMessage({ phrase, salt });
  });
}

async function wrappingKey(phrase: string, salt: Uint8Array<ArrayBuffer>) {
  const raw = await deriveKey(phrase, salt);

  try {
    return await importAesKey(raw);
  } finally {
    raw.fill(0);
  }
}
export async function newVaultKeys(phrase: string) {
  if (phrase.length < 12) {
    throw new Error("Use at least 12 characters for your vault passphrase.");
  }
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const raw = crypto.getRandomValues(new Uint8Array(32));
  const vaultId = crypto.randomUUID();

  try {
    const kek = await wrappingKey(phrase, salt);
    const wrapped = await seal(kek, raw, ["vault-key", 1, vaultId]);
    const key = await importAesKey(raw);
    const header: Header = { id: "local", version: 1, vaultId, salt, wrapped };
    return { key, header };
  } finally {
    raw.fill(0);
  }
}
export async function openVaultKey(phrase: string, header: Header | undefined) {
  if (header?.version !== 1) {
    throw new Error("Unsupported or missing vault.");
  }
  const kek = await wrappingKey(phrase, header.salt);
  const bytes = new Uint8Array(
    await open(kek, header.wrapped, ["vault-key", 1, header.vaultId]),
  );

  try {
    return await importAesKey(bytes);
  } finally {
    bytes.fill(0);
  }
}
