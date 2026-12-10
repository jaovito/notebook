import { documentSchema, type NotebookDocument } from "@caderno/document-model";
import { api, objectValue, stringValue } from "@shared/transport";
import { useState } from "react";

interface HistoryItem {
  revision: number;
  source: string;
  createdAt: string;
}
function parseRow(record: unknown): HistoryItem {
  const row = objectValue(record);
  if (typeof row.revision !== "number" || !Number.isSafeInteger(row.revision)) {
    throw new Error("Invalid revision.");
  }
  return {
    revision: row.revision,
    source: stringValue(row.source),
    createdAt: stringValue(row.createdAt),
  };
}
export function DocumentHistory({
  item,
  save,
}: {
  item: NotebookDocument;
  save: (value: NotebookDocument) => void;
}) {
  const [rows, setRows] = useState<HistoryItem[]>([]);
  const [before, setBefore] = useState<number>();
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const base = `documents/${encodeURIComponent(item.id)}`;
  async function run(work: () => Promise<void>) {
    setBusy(true);
    setMessage("");
    try {
      await work();
    } catch {
      setMessage("Could not reach this document’s server history. Sync and try again.");
    } finally {
      setBusy(false);
    }
  }
  async function load(cursor?: number) {
    const res = await api(`${base}/revisions${cursor ? `?before=${cursor}` : ""}`);
    if (!res.ok) {
      throw new Error("History unavailable.");
    }
    const data = objectValue(await res.json());
    if (!Array.isArray(data.revisions)) {
      throw new Error("Invalid history.");
    }
    const revisions = data.revisions.map(parseRow);
    setRows((current) => (cursor ? [...current, ...revisions] : revisions));
    setBefore(typeof data.nextCursor === "number" ? data.nextCursor : undefined);
    if (!revisions.length && !cursor) {
      setMessage("Sync this document to start its server history.");
    }
  }
  async function restore(revision: number) {
    const res = await api(`${base}?revision=${revision}`);
    if (!res.ok) {
      throw new Error("Revision unavailable.");
    }
    const historical = documentSchema.parse(objectValue(await res.json()).document);
    if (historical.id !== item.id) {
      throw new Error("Unexpected document.");
    }
    save(historical);
    setMessage(
      `Restoring revision ${revision}. Sync after the local save to publish a new revision.`,
    );
  }
  async function preview(revision: number) {
    const page = item.pages[0];
    if (!page) {
      return;
    }
    const res = await api(
      `${base}/pages/${encodeURIComponent(page.id)}/preview?revision=${revision}`,
    );
    await res.body?.cancel();
    if (res.status === 200) {
      setMessage(`First-page preview ready for revision ${revision}.`);
    } else if (res.status === 202) {
      setMessage(`Revision ${revision} is synced. Its preview is pending.`);
    } else if (res.status === 404) {
      setMessage("The current first page does not exist in this revision.");
    } else {
      setMessage("Preview unavailable. Your server revision is preserved.");
    }
  }
  return (
    <details
      onToggle={(e) => {
        if (e.currentTarget.open) {
          void run(() => load());
        }
      }}
    >
      <summary>Server history</summary>
      <ul>
        {rows.map((row) => (
          <li key={row.revision}>
            <span>
              Revision {row.revision} · {row.source} ·{" "}
              {new Date(row.createdAt).toLocaleString()}
            </span>
            <button
              type="button"
              disabled={busy}
              onClick={() => void run(() => preview(row.revision))}
            >
              Check preview
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void run(() => restore(row.revision))}
            >
              Restore revision {row.revision}
            </button>
          </li>
        ))}
      </ul>
      {before && (
        <button
          type="button"
          disabled={busy}
          onClick={() => void run(() => load(before))}
        >
          Earlier revisions
        </button>
      )}
      {message && <p aria-live="polite">{message}</p>}
    </details>
  );
}
