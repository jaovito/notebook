export async function isServiceReady(signal: AbortSignal): Promise<boolean> {
  const response = await fetch("/api/ready", { signal, cache: "no-store" });

  if (!response.ok) {
    return false;
  }

  const payload: unknown = await response.json();

  return (
    typeof payload === "object" &&
    payload !== null &&
    "status" in payload &&
    payload.status === "ready"
  );
}
