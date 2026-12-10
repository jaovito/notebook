import { useState } from "react";

export function DeviceStorage({ saveTimes }: { saveTimes: readonly number[] }) {
  const [message, setMessage] = useState("");
  const [supported, setSupported] = useState(false);
  const [busy, setBusy] = useState(false);
  async function refresh(request: boolean) {
    setBusy(true);
    try {
      const storage = navigator.storage;
      const mayPersist = typeof storage?.persist === "function";
      const persistent =
        request && mayPersist ? await storage.persist() : await storage?.persisted?.();
      setSupported(mayPersist && !persistent);
      const registration = await navigator.serviceWorker?.getRegistration();
      const shell = registration?.active
        ? "Offline app ready."
        : "Open online to finish installing the offline app.";

      const state = persistent
        ? "Persistent storage granted."
        : "The browser manages storage availability.";

      const update = registration?.waiting
        ? " An update is ready. Lock the vault and close all Notebook tabs to apply it."
        : "";
      setMessage(`${shell} ${state}${update}`);
    } catch {
      setMessage("Could not check device storage.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <details
      onToggle={(event) => {
        if (event.currentTarget.open) {
          void refresh(false);
        }
      }}
    >
      <summary>Device storage</summary>
      {saveTimes.length > 0 && (
        <p>
          Local save, 95th percentile:{" "}
          {Math.round(
            [...saveTimes].sort((a, b) => a - b)[
              Math.ceil(saveTimes.length * 0.95) - 1
            ] ?? 0,
          )}{" "}
          ms across {saveTimes.length} recent saves.
        </p>
      )}
      <p aria-live="polite">{message}</p>
      {supported && (
        <button type="button" disabled={busy} onClick={() => void refresh(true)}>
          Request persistent storage
        </button>
      )}
    </details>
  );
}
