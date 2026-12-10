import type { Vault } from "@shared/local-data";
import { useState } from "react";
import { LibraryIcon } from "./LibraryIcon";
import { focusTextField } from "./library-view";

import { VaultRecovery } from "./VaultRecovery";
import { VaultTransferForm } from "./VaultTransfer";

interface Props {
  restored: () => void;
  exists: boolean;
  busy: boolean;
  error: string;
  enter: (input: string | Vault, remember?: boolean) => Promise<void>;
  practice: () => void;
}
export function VaultAccess({ exists, busy, error, enter, practice, restored }: Props) {
  const [mode, setMode] = useState<"choose" | "passphrase" | "transfer">("choose");
  return (
    <section className="vault-layout">
      <div className="vault-panel">
        <span className="vault-mark" aria-hidden="true">
          <LibraryIcon name="lock" />
        </span>
        <h2>{exists ? "Your vault is locked" : "Your private notebook"}</h2>
        <p>
          {exists
            ? "Unlock your notes on this device."
            : "Open a vault from another browser or create one for your handwritten pages."}
        </p>
        {mode === "transfer" && (
          <VaultTransferForm opened={enter} cancel={() => setMode("choose")} />
        )}
        {mode === "passphrase" && (
          <VaultPassphraseForm exists={exists} busy={busy} enter={enter} />
        )}
        {mode === "choose" && (
          <button
            type="button"
            className="primary"
            disabled={busy}
            onClick={() => setMode("passphrase")}
          >
            {exists ? "Type passphrase" : "Set up local vault"}
          </button>
        )}
        {mode === "choose" && !exists && (
          <button type="button" disabled={busy} onClick={() => setMode("transfer")}>
            Open existing vault
          </button>
        )}
        {error && <p role="alert">{error}</p>}
        {!busy && mode !== "transfer" && (
          <VaultRecovery exists={exists} onRestore={restored} />
        )}
        <button
          title="Open a temporary page to try the writing tools"
          className="practice-link"
          type="button"
          onClick={practice}
        >
          Open practice page
        </button>
      </div>
    </section>
  );
}

function VaultPassphraseForm({
  exists,
  busy,
  enter,
}: Pick<Props, "exists" | "busy" | "enter">) {
  const [phrase, setPhrase] = useState("");
  const [remember, setRemember] = useState(false);
  const submitLabel = exists ? "Unlock vault" : "Create vault";
  return (
    <form
      onSubmit={async (event) => {
        event.preventDefault();
        if (busy) {
          return;
        }
        await enter(phrase, remember);
        setPhrase("");
      }}
    >
      <label>
        Vault passphrase
        <input
          ref={focusTextField}
          type="password"
          name="passphrase"
          autoComplete={exists ? "current-password" : "new-password"}
          minLength={exists ? 1 : 12}
          required
          value={phrase}
          onChange={(event) => setPhrase(event.target.value)}
        />
      </label>
      {!exists && (
        <small>Use at least 12 characters. Keep a copy of your passphrase.</small>
      )}
      <label>
        <span>
          <input
            type="checkbox"
            checked={remember}
            onChange={(event) => setRemember(event.target.checked)}
          />
          Open automatically on this device
        </span>
      </label>
      {remember && (
        <small>
          Anyone using this device can open your notes. Lock vault turns this off.
        </small>
      )}
      <button type="submit" className="primary" disabled={busy}>
        {busy ? "Opening…" : submitLabel}
      </button>
    </form>
  );
}
