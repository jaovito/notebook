import {
  type AccountSession,
  accountSession,
  api,
  authRequest,
  objectValue,
  stringValue,
} from "@shared/transport";
import { type FormEvent, useState } from "react";

function strings(value: unknown) {
  if (!Array.isArray(value)) {
    throw new Error("Invalid permission list.");
  }
  return value.map(stringValue);
}
function rows(value: unknown) {
  if (!Array.isArray(value)) {
    throw new Error("Invalid grant information.");
  }
  return value.map(objectValue);
}
async function overview() {
  const res = await api("integrations/grants");
  if (!res.ok) {
    throw new Error("Could not load integration access.");
  }
  const data = objectValue(await res.json());
  return {
    available: data.available === true,
    issuer: data.issuer,
    clientId: data.clientId,
    scopes: strings(data.scopes),
    notebooks: rows(data.notebooks).map((row) => ({
      id: stringValue(row.id),
      name: stringValue(row.name),
    })),
    grants: rows(data.grants).map((row) => ({
      id: stringValue(row.id),
      subject: stringValue(row.subject),
      scopes: strings(row.scopes),
      notebookIds: strings(row.notebookIds),
      revoked: !!row.revokedAt,
    })),
  };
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
  async function update(suffix: string, body: unknown) {
    const res = await api(`integrations/grants${suffix}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": session.csrfToken },
      body: JSON.stringify(body),
    });
    if (res.status === 403 && objectValue(await res.json()).error === "reauth_required") {
      setNeedsAuth(true);
      throw new Error("Verify your identity, then repeat the requested change.");
    }
    if (!res.ok) {
      throw new Error(
        "Access could not be changed. Check the account and selected permissions.",
      );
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
    void act(() => update("", { subject: fields.get("subject"), notebookIds, scopes }));
  }
  function reauthenticate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    void act(async () => {
      const response = await authRequest(
        "reauth",
        { password: fields.get("password"), code: fields.get("code") },
        session.csrfToken,
      );
      connected(accountSession(response));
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
              <p>
                Issuer {String(data.issuer)} · Client {String(data.clientId)}
              </p>
              <label>
                OAuth subject
                <input name="subject" required maxLength={255} autoComplete="off" />
              </label>
              <fieldset>
                <legend>Notebooks</legend>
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
              <button type="submit" disabled={busy || needsAuth}>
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
              {grant.revoked ? (
                <span>Revoked</span>
              ) : (
                <button
                  type="button"
                  disabled={busy || needsAuth}
                  onClick={() =>
                    void act(() => update(`/${encodeURIComponent(grant.id)}/revoke`, {}))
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
