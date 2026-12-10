import { importVaultTransfer, type Vault } from "@caderno/local-data";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { LibraryIcon } from "./LibraryIcon";

export function VaultTransferDownload({ transfer }: { transfer: () => Promise<Blob> }) {
  const [busy, setBusy] = useState(false);
  const [file, setFile] = useState<Blob | null>(null);
  const [error, setError] = useState("");
  const link = useRef<HTMLAnchorElement>(null);

  useEffect(() => {
    if (file && link.current) {
      const url = URL.createObjectURL(file);
      link.current.href = url;
      link.current.click();
      return () => URL.revokeObjectURL(url);
    }
  }, [file]);

  async function download() {
    setBusy(true);
    setError("");
    setFile(null);
    try {
      setFile(await transfer());
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : "Could not transfer the vault.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button type="button" onClick={() => void download()} disabled={busy}>
        <LibraryIcon name="import" /> {busy ? "Preparing file…" : "Transfer vault"}
      </button>
      {file && (
        <div role="status">
          <a ref={link} href="#download" download="Notebook.notebook-vault">
            Download transfer file
          </a>
          <p>Save it to Files. In the other app, choose Open existing vault.</p>
        </div>
      )}
      {error && <p role="alert">{error}</p>}
    </>
  );
}

export function VaultTransferForm({
  opened,
  cancel,
}: {
  opened: (vault: Vault) => Promise<void>;
  cancel: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) {
      return;
    }
    const data = new FormData(event.currentTarget);
    const file = data.get("transfer");
    const phrase = data.get("phrase");
    if (!(file instanceof File) || typeof phrase !== "string") {
      return;
    }
    setBusy(true);
    setError("");
    try {
      await opened(await importVaultTransfer(file, phrase));
    } catch (reason) {
      setError(
        reason instanceof Error && reason.name === "Error"
          ? reason.message
          : "Could not open the vault. Check the original passphrase and transfer file.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <form onSubmit={submit}>
      <p>
        In the app where your notes are saved, open Library and choose Transfer vault.
      </p>
      <label>
        Vault transfer file
        <input
          type="file"
          name="transfer"
          accept=".notebook-vault,application/octet-stream"
          required
        />
      </label>
      <label>
        Original vault passphrase
        <input type="password" name="phrase" autoComplete="current-password" required />
      </label>
      {error && <p role="alert">{error}</p>}
      <button type="submit" className="primary" disabled={busy}>
        {busy ? "Opening…" : "Open vault"}
      </button>
      <button type="button" onClick={cancel} disabled={busy}>
        Cancel
      </button>
    </form>
  );
}
