import {
  type AccountSession,
  accountSession,
  authRequest,
  stringValue,
} from "@shared/transport";
import { type FormEvent, useId, useLayoutEffect, useRef, useState } from "react";

type Stage = "login" | "verify" | "recover" | "reset";

const titles: Record<Stage, string> = {
  login: "Sign in to sync",
  verify: "Verify your authenticator",
  recover: "Recover your account",
  reset: "Set a new password",
};

function field(form: FormData, key: string) {
  return String(form.get(key) ?? "");
}

interface Props {
  onDismiss: () => void;
  onSignIn: (session: AccountSession) => void;
}

export function SignInDialog({ onDismiss, onSignIn }: Props) {
  const headingId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const [stage, setStage] = useState<Stage>("login");
  const [challenge, setChallenge] = useState("");
  const [grant, setGrant] = useState("");
  const [recovery, setRecovery] = useState<string[]>([]);
  const [totpUri, setTotpUri] = useState("");
  const [message, setMessage] = useState("");
  const [working, setWorking] = useState(false);

  useLayoutEffect(() => {
    const element = dialog.current;
    if (!element) {
      return;
    }
    if (!element.open) {
      element.showModal();
    }
    if (stage === "login") {
      element.querySelector("button")?.focus({ preventScroll: true });
    } else {
      element.querySelector("h2")?.focus({ preventScroll: true });
    }
  }, [stage]);

  async function advance(data: FormData, csrf: string) {
    switch (stage) {
      case "login": {
        const result = await authRequest(
          "login",
          { login: field(data, "login"), password: field(data, "password") },
          csrf,
        );
        setChallenge(stringValue(result.challenge));
        setStage("verify");
        break;
      }
      case "verify": {
        const result = await authRequest(
          "verify",
          { challenge, code: field(data, "code") },
          csrf,
        );
        if (dialog.current?.open) {
          onSignIn(accountSession(result));
        }
        break;
      }
      case "recover": {
        const result = await authRequest(
          "recovery/verify",
          { login: field(data, "login"), code: field(data, "code") },
          csrf,
        );
        setGrant(stringValue(result.resetGrant));
        setStage("reset");
        break;
      }
      case "reset": {
        const result = await authRequest(
          "recovery/reset",
          { resetGrant: grant, password: field(data, "password") },
          csrf,
        );
        setChallenge(stringValue(result.challenge));
        setTotpUri(stringValue(result.totpUri));
        if (Array.isArray(result.recoveryCodes)) {
          setRecovery(result.recoveryCodes.map(stringValue));
        }

        setGrant("");
        setStage("verify");
      }
    }
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (working) {
      return;
    }
    const data = new FormData(event.currentTarget);
    setWorking(true);
    setMessage("");
    try {
      const context = await authRequest("context");
      const csrf = stringValue(context.csrfToken);
      if (dialog.current?.open) {
        await advance(data, csrf);
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Sign-in failed.");
    } finally {
      setWorking(false);
    }
  }
  return (
    <dialog
      ref={dialog}
      className="sign-in-dialog"
      aria-labelledby={headingId}
      onClose={onDismiss}
      onCancel={(event) => {
        if (working) {
          event.preventDefault();
        }
      }}
    >
      <header>
        <h2 id={headingId} tabIndex={-1}>
          {titles[stage]}
        </h2>
        <button
          type="button"
          className="dialog-close"
          aria-label="Close"
          disabled={working}
          onClick={() => dialog.current?.close()}
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path
              d="m6 6 12 12M18 6 6 18"
              stroke="currentColor"
              strokeWidth="1.75"
              strokeLinecap="round"
            />
          </svg>
        </button>
      </header>
      <form key={stage} onSubmit={submit} aria-busy={working}>
        <div className="sign-in-fields">
          {(stage === "login" || stage === "recover") && (
            <label>
              Account email
              <input type="email" name="login" required autoComplete="username" />
            </label>
          )}
          {(stage === "login" || stage === "reset") && (
            <label>
              {stage === "reset" ? "New password" : "Password"}
              <input
                type="password"
                name="password"
                required
                autoComplete={stage === "login" ? "current-password" : "new-password"}
              />
            </label>
          )}
          {stage === "verify" && (
            <label>
              Authenticator code
              <input
                name="code"
                inputMode="numeric"
                pattern="[0-9]{6}"
                required
                autoComplete="one-time-code"
              />
            </label>
          )}
          {stage === "recover" && (
            <label>
              Recovery code
              <input name="code" required autoComplete="off" />
            </label>
          )}
          {totpUri && (
            <div>
              <p>
                Enroll your authenticator before verifying. Store the new recovery codes
                privately.
              </p>
              <code>{totpUri}</code>
              <pre>{recovery.join("\n")}</pre>
            </div>
          )}
          {message && <p role="alert">{message}</p>}
        </div>
        <footer>
          {stage === "login" && (
            <button
              disabled={working}
              type="button"
              onClick={() => {
                setMessage("");
                setStage("recover");
              }}
            >
              Use a recovery code
            </button>
          )}
          <button className="primary" type="submit" disabled={working}>
            {working ? "Please wait…" : "Continue"}
          </button>
        </footer>
      </form>
    </dialog>
  );
}
