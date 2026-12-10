import { exportRecoveryArchive, restoreRecoveryArchive } from "@caderno/local-data";
import { type FormEvent, useState } from "react";

interface Props {
  exists: boolean;
  onRestore: () => void;
}
export function VaultRecovery({ exists, onRestore }: Props) {
  const [busy, setBusy] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [message, setMessage] = useState("");
  async function download() {
    setBusy(true);
    setMessage("");
    try {
      const blob = await exportRecoveryArchive();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "notebook-recovery.vault";
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 30000);
    } catch (reason) {
      setMessage(
        reason instanceof Error
          ? reason.message
          : "Could not download the encrypted archive.",
      );
    } finally {
      setBusy(false);
    }
  }
  async function restore(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) {
      return;
    }
    const form = event.currentTarget;
    const data = new FormData(form);
    const file = data.get("archive");
    const phrase = data.get("passphrase");
    if (!(file instanceof File) || typeof phrase !== "string") {
      return;
    }
    setBusy(true);
    setMessage("");
    try {
      const count = await restoreRecoveryArchive(file, phrase);
      form.reset();
      onRestore();
      setMessage(
        `${count} recovered ${count === 1 ? "document" : "documents"}. Unlock with your original passphrase.`,
      );
    } catch (reason) {
      const diagnostic =
        reason instanceof Error && reason.name === "Error"
          ? reason.message
          : "Could not authenticate the archive. Check the original passphrase and file.";
      setMessage(diagnostic);
    } finally {
      setBusy(false);
    }
  }
  return (
    <details
      className="vault-recovery"
      onToggle={(event) => setExpanded(event.currentTarget.open)}
    >
      <summary>Encrypted vault recovery</summary>
      {expanded && exists && (
        <>
          <p>
            Download the local encrypted snapshot, including pending edits and PDF
            originals. Keep your vault passphrase to recover it on an empty device.
          </p>
          <button type="button" disabled={busy} onClick={() => void download()}>
            Download encrypted archive
          </button>
        </>
      )}
      {expanded && !exists && (
        <form className="doc-form" onSubmit={restore}>
          <p>
            Restore the latest saved documents as new copies. Archives up to 128 MiB can
            be restored on an empty device.
          </p>
          <label>
            Encrypted archive
            <input
              type="file"
              name="archive"
              accept=".vault,application/octet-stream"
              required
            />
          </label>
          <label>
            Original vault passphrase
            <input type="password" name="passphrase" autoComplete="off" required />
          </label>
          <button type="submit" disabled={busy}>
            {busy ? "Restoring…" : "Restore encrypted archive"}
          </button>
        </form>
      )}
      {message && <p role="status">{message}</p>}
    </details>
  );
}
