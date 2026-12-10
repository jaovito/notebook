import "./account.css";
import { type AccountSession, authRequest } from "@shared/transport";
import { useLayoutEffect, useRef, useState } from "react";
import { GrantPanel } from "./GrantPanel";
import { QueueStatus } from "./QueueStatus";
import { SignInDialog } from "./SignInDialog";

const syncTones: Readonly<Record<string, string>> = {
  "Only on this device": "warning",
  "Pending sync": "warning",
  "Syncing…": "note",
  "Data synced": "success",
};

interface Props {
  session: AccountSession | null;
  connected: (value: AccountSession | null) => void;
  sync: () => Promise<void>;
  syncStatus: string;
}

export function AccountPanel({ session, connected, sync, syncStatus }: Props) {
  const [signingIn, setSigningIn] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const syncButton = useRef<HTMLButtonElement>(null);
  const [message, setMessage] = useState("");
  const [working, setWorking] = useState(false);

  useLayoutEffect(() => {
    if (session && signingIn) {
      setSigningIn(false);
      syncButton.current?.focus({ preventScroll: true });
    }
  }, [session, signingIn]);

  async function signOut() {
    if (!session) {
      return;
    }
    try {
      await authRequest("logout", {}, session.csrfToken);
      connected(null);
    } catch {
      setMessage("Could not sign out on the server. Try again.");
    }
  }
  return (
    <section className="account-panel" aria-label="Account and sync">
      {session ? (
        <>
          <span
            className="sync-status"
            data-tone={syncTones[syncStatus] ?? "danger"}
            aria-live="polite"
          >
            {syncStatus}
          </span>
          <GrantPanel session={session} connected={connected} />
          <QueueStatus />
          <button
            type="button"
            ref={syncButton}
            disabled={working}
            onClick={async () => {
              setWorking(true);
              try {
                await sync();
              } finally {
                setWorking(false);
              }
            }}
          >
            Sync now
          </button>
          <button type="button" onClick={() => void signOut()}>
            Sign out
          </button>
        </>
      ) : (
        <>
          <button
            type="button"
            ref={trigger}
            aria-haspopup="dialog"
            onClick={() => {
              setMessage("");
              setSigningIn(true);
            }}
          >
            Sign in to sync
          </button>
          {signingIn && (
            <SignInDialog
              onSignIn={connected}
              onDismiss={() => {
                setSigningIn(false);
                trigger.current?.focus({ preventScroll: true });
              }}
            />
          )}
        </>
      )}
      {message && <p role="alert">{message}</p>}
    </section>
  );
}
