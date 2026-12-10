import { isIP } from "node:net";
import { type KeyringConfig, ServerKeyring } from "../modules/identity/public";

export async function readKeyringFile(path: string): Promise<KeyringConfig> {
  try {
    return await Bun.file(path).json();
  } catch {
    throw new Error(
      "Invalid NOTEBOOK_KEYRING_FILE. Provide a readable, valid server keyring.",
    );
  }
}

export async function loadKeyring(env: Record<string, string | undefined>) {
  const path = env.NOTEBOOK_KEYRING_FILE;
  return path === undefined ? undefined : new ServerKeyring(await readKeyringFile(path));
}

export function webOrigin(env: Record<string, string | undefined>): string | undefined {
  if (!env.NOTEBOOK_WEB_ORIGIN) {
    return undefined;
  }
  if (!URL.canParse(env.NOTEBOOK_WEB_ORIGIN)) {
    throw new Error("Set NOTEBOOK_WEB_ORIGIN to a valid origin.");
  }
  const url = new URL(env.NOTEBOOK_WEB_ORIGIN);
  const local = ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
  if (
    url.origin !== env.NOTEBOOK_WEB_ORIGIN ||
    (url.protocol !== "https:" &&
      !(env.NODE_ENV !== "production" && local && url.protocol === "http:"))
  ) {
    throw new Error(
      "Set NOTEBOOK_WEB_ORIGIN to the exact HTTPS origin, or a development loopback origin.",
    );
  }
  return url.origin;
}

export function clientAddress(
  peer: string | undefined,
  trusted: string | undefined,
  request: Request,
) {
  const real = request.headers.get("X-Real-IP");
  if (peer && trusted === peer && real && isIP(real)) {
    return real;
  }
  return peer ?? "unknown-peer";
}

export function requirePrivateSettings(
  environment: string | undefined,
  keys: ServerKeyring | undefined,
  origin: string | undefined,
) {
  if (environment === "production" && (!keys || !origin)) {
    throw new Error("Production requires NOTEBOOK_KEYRING_FILE and NOTEBOOK_WEB_ORIGIN.");
  }
}
