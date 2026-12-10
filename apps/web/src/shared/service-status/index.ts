import { readiness } from "@notebook/api-contracts/health";

export async function isServiceReady(signal: AbortSignal): Promise<boolean> {
  const response = await fetch(`/api${readiness.path}`, { signal, cache: "no-store" });

  if (!response.ok) {
    return false;
  }

  return readiness.ready.safeParse(await response.json()).success;
}
