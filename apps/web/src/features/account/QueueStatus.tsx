import { api, objectValue } from "@shared/transport";
import { useState } from "react";

function count(value: unknown) {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    throw new Error("Invalid queue count.");
  }
  return value;
}
export function QueueStatus() {
  const [status, setStatus] = useState("");
  async function refresh() {
    try {
      const response = await api("operations/status");
      if (!response.ok) {
        throw new Error("Status unavailable.");
      }
      const row = objectValue(await response.json());
      const last =
        typeof row.lastSuccessfulRenderAt === "string"
          ? new Date(row.lastSuccessfulRenderAt).toLocaleString()
          : "None yet";

      const age = row.oldestWaitSeconds === null ? 0 : count(row.oldestWaitSeconds);
      setStatus(
        `Pending: ${count(row.pending)} · Running: ${count(row.running)} · Failed: ${count(row.dead)} · Oldest wait: ${age}s · Last preview: ${last}`,
      );
    } catch {
      setStatus("Preview status unavailable.");
    }
  }
  return (
    <details
      onToggle={(e) => {
        if (e.currentTarget.open) {
          void refresh();
        }
      }}
    >
      <summary>Preview queue</summary>
      <p aria-live="polite">{status}</p>
      <button type="button" onClick={() => void refresh()}>
        Refresh queue status
      </button>
    </details>
  );
}
