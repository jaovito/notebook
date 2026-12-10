import { queueStatus } from "@notebook/api-contracts/documents";
import { api } from "@shared/transport";
import { useState } from "react";

export function QueueStatus() {
  const [status, setStatus] = useState("");
  async function refresh() {
    try {
      const response = await api("operations/status");
      if (!response.ok) {
        throw new Error("Status unavailable.");
      }
      const row = queueStatus.parse(await response.json());
      const last =
        typeof row.lastSuccessfulRenderAt === "string"
          ? new Date(row.lastSuccessfulRenderAt).toLocaleString()
          : "None yet";

      const age = row.oldestWaitSeconds ?? 0;
      setStatus(
        `Pending: ${row.pending} · Running: ${row.running} · Failed: ${row.dead} · Oldest wait: ${age}s · Last preview: ${last}`,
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
