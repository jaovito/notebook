import {
  documentHistory,
  documentRevision,
  type DocumentHistory as HistoryResponse,
  previewPending,
} from "@notebook/api-contracts/documents";
import type { NotebookDocument } from "@notebook/document-model";
import { api } from "@shared/transport";
import { useState } from "react";

export function DocumentHistory({
  item,
  save,
}: {
  item: NotebookDocument;
  save: (value: NotebookDocument) => void;
}) {
  const [rows, setRows] = useState<HistoryResponse["revisions"]>([]);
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
    const { revisions, nextCursor } = documentHistory.parse(await res.json());
    setRows((current) => (cursor ? [...current, ...revisions] : revisions));
    setBefore(nextCursor ?? undefined);
    if (!revisions.length && !cursor) {
      setMessage("Sync this document to start its server history.");
    }
  }
  async function restore(revision: number) {
    const res = await api(`${base}?revision=${revision}`);
    if (!res.ok) {
      throw new Error("Revision unavailable.");
    }
    const historical = documentRevision.parse(await res.json()).document;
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
    if (res.status === 202) {
      previewPending.parse(await res.json());
      setMessage(`Revision ${revision} is synced. Its preview is pending.`);
      return;
    }
    await res.body?.cancel();
    if (res.status === 200) {
      setMessage(`First-page preview ready for revision ${revision}.`);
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
