import type { NotebookPage } from "@notebook/document-model";
import { useState } from "react";

export function PageOrder({
  pages,
  change,
}: {
  pages: NotebookPage[];
  change: (updated: NotebookPage[]) => void;
}) {
  const [removed, setRemoved] = useState<{ index: number; page: NotebookPage }>();
  function move(index: number, direction: number) {
    const updated = pages.slice();
    const from = updated[index];
    const to = updated[index + direction];
    if (!from || !to) {
      return;
    }
    updated[index] = to;
    updated[index + direction] = from;
    change(updated);
  }
  return (
    <details>
      <summary>Organize pages</summary>
      <ol>
        {pages.map((page, index) => (
          <li key={page.id}>
            <span>{page.title}</span>
            <button
              type="button"
              disabled={index === 0}
              aria-label={`Move ${page.title} earlier`}
              onClick={() => move(index, -1)}
            >
              Earlier
            </button>
            <button
              type="button"
              disabled={index === pages.length - 1}
              aria-label={`Move ${page.title} later`}
              onClick={() => move(index, 1)}
            >
              Later
            </button>
            <button
              type="button"
              disabled={pages.length < 2}
              aria-label={`Remove ${page.title}`}
              onClick={() => {
                setRemoved({ page, index });
                change(pages.filter((value) => value.id !== page.id));
              }}
            >
              Remove
            </button>
          </li>
        ))}
      </ol>
      {removed && !pages.some((value) => value.id === removed.page.id) && (
        <button
          type="button"
          onClick={() => {
            const updated = pages.slice();
            updated.splice(removed.index, 0, removed.page);
            change(updated);
            setRemoved(undefined);
          }}
        >
          Undo page removal
        </button>
      )}
    </details>
  );
}
