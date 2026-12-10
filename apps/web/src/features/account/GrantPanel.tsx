import {
  type GrantRequest,
  grantCreated,
  grantOverview,
  grantReauthRequired,
  grantRequest,
} from "@notebook/api-contracts/grants";
import { type AccountSession, api, auth } from "@shared/transport";
import { type FormEvent, useState } from "react";

async function overview() {
  const res = await api("integrations/grants");
  if (!res.ok) {
    throw new Error("Could not load integration access.");
  }
  const result = grantOverview.safeParse(await res.json());
  if (!result.success) {
    throw new Error("Invalid grant information.");
  }
  return result.data;
}

export function GrantPanel({
  session,
  connected,
}: {
  session: AccountSession;
  connected: (updated: AccountSession) => void;
}) {
  const [data, setData] = useState<Awaited<ReturnType<typeof overview>>>();
  const [message, setMessage] = useState("");
  const [needsAuth, setNeedsAuth] = useState(false);
  const [busy, setBusy] = useState(false);

  async function act(work: () => Promise<void>) {
    setBusy(true);
    setMessage("");
    try {
      await work();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not update access.");
    } finally {
      setBusy(false);
    }
  }
  async function update(suffix: string, body?: GrantRequest) {
    const res = await api(`integrations/grants${suffix}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": session.csrfToken },
      body: JSON.stringify(body ?? {}),
    });
    if (res.status === 403 && grantReauthRequired.safeParse(await res.json()).success) {
      setNeedsAuth(true);
      throw new Error("Verify your identity, then repeat the requested change.");
    }
    if (!res.ok) {
      throw new Error(
        "Access could not be changed. Check the account and selected permissions.",
      );
    }
    if (body && !grantCreated.safeParse(await res.json()).success) {
      throw new Error("Invalid grant information.");
    }
    setData(await overview());
  }
  function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const notebookIds = fields.getAll("notebook");
    const scopes = fields.getAll("scope");
    if (!notebookIds.length || !scopes.length) {
      setMessage("Select at least one notebook and permission.");
      return;
    }
    const request = grantRequest.safeParse({
      subject: data?.subject ?? fields.get("subject"),
      notebookIds,
      scopes,
    });
    if (!request.success) {
      setMessage("Check the account and selected permissions.");
      return;
    }
    void act(async () => {
      await update("", request.data);
      if (data?.subject) {
        setMessage(
          "Access granted. Sign out of sync and sign in again before approving the ChatGPT connection.",
        );
      }
    });
  }
  function reauthenticate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    void act(async () => {
      const response = await auth.reauthenticate(
        {
          password: String(fields.get("password") ?? ""),
          code: String(fields.get("code") ?? ""),
        },
        session.csrfToken,
      );
      connected(response);
      setNeedsAuth(false);
      setMessage("Identity verified.");
    });
  }
  return (
    <details
      onToggle={(e) => {
        if (e.currentTarget.open) {
          void act(async () => setData(await overview()));
        }
      }}
    >
      <summary>Integration access</summary>
      {data && (
        <>
          {!data.available && (
            <p>Connect an OAuth provider on the server to grant access to ChatGPT.</p>
          )}
          {data.available && (
            <form className="doc-form" onSubmit={create}>
              {data.subject ? (
                <p>
                  Choose the notebooks and permissions to grant before connecting Notebook
                  in ChatGPT.
                </p>
              ) : (
                <>
                  <p>
                    Issuer {String(data.issuer)} · Client {String(data.clientId)}
                  </p>
                  <label>
                    OAuth subject
                    <input name="subject" required maxLength={255} autoComplete="off" />
                  </label>
                </>
              )}
              <fieldset>
                <legend>Notebooks</legend>
                {!data.notebooks.length && (
                  <p>Sync a document in the notebook you want to share.</p>
                )}
                {data.notebooks.map((n) => (
                  <label key={n.id}>
                    <input type="checkbox" name="notebook" value={n.id} />
                    {n.name}
                  </label>
                ))}
              </fieldset>
              <fieldset>
                <legend>Permissions</legend>
                {data.scopes.map((scope) => (
                  <label key={scope}>
                    <input type="checkbox" name="scope" value={scope} />
                    {scope}
                  </label>
                ))}
              </fieldset>
              <button
                type="submit"
                disabled={busy || needsAuth || !data.notebooks.length}
              >
                Grant access
              </button>
            </form>
          )}
          {data.grants.map((grant) => (
            <div key={grant.id}>
              <strong>{grant.subject}</strong>
              <p>
                {grant.scopes.join(", ")} ·{" "}
                {grant.notebookIds
                  .map((id) => data.notebooks.find((n) => n.id === id)?.name ?? id)
                  .join(", ")}
              </p>
              {grant.revokedAt ? (
                <span>Revoked</span>
              ) : (
                <button
                  type="button"
                  disabled={busy || needsAuth}
                  onClick={() =>
                    void act(() => update(`/${encodeURIComponent(grant.id)}/revoke`))
                  }
                >
                  Revoke access
                </button>
              )}
            </div>
          ))}
        </>
      )}
      {needsAuth && (
        <form className="doc-form" onSubmit={reauthenticate}>
          <label>
            Password
            <input
              type="password"
              name="password"
              autoComplete="current-password"
              required
            />
          </label>
          <label>
            New authenticator code
            <input
              name="code"
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9]{6}"
              required
            />
          </label>
          <button type="submit" disabled={busy}>
            Verify identity
          </button>
        </form>
      )}
      {message && <p aria-live="polite">{message}</p>}
    </details>
  );
}
