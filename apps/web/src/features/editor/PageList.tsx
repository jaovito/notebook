import { pagePaper } from "@notebook/document-model";
import type { NotebookPage } from "@shared/notebook";
import { useEffect, useState } from "react";

export function usePanel(minimumWidth: number) {
  const query = `(min-width: ${minimumWidth}px)`;
  const [open, setOpen] = useState(() => window.matchMedia(query).matches);

  useEffect(() => {
    const media = window.matchMedia(query);
    const resize = () => setOpen(media.matches);
    media.addEventListener("change", resize);
    return () => media.removeEventListener("change", resize);
  }, [query]);
  return [open, setOpen] as const;
}

interface PageListProps {
  pages: readonly NotebookPage[];
  selected: string;
  open: boolean;
  onSelectPage: (id: string) => void;
  onClose: () => void;
}

export function PageList({
  pages,
  selected,
  open,
  onSelectPage,
  onClose,
}: PageListProps) {
  return (
    <aside id="nb-pages" aria-label="Document pages" className="nb-pages" hidden={!open}>
      <h2>Pages</h2>
      <nav aria-label="Select page" className="nb-page-list">
        {pages.map((entry, index) => (
          <button
            key={entry.id}
            type="button"
            aria-current={entry.id === selected ? "page" : undefined}
            onClick={() => {
              onSelectPage(entry.id);
              if (window.matchMedia("(max-width: 960px)").matches) {
                onClose();
              }
            }}
          >
            <span
              className="nb-page-preview note-card__thumb-paper"
              data-paper={pagePaper(entry)}
              aria-hidden="true"
            >
              {entry.pdfPageIndex === undefined ? entry.texts[0]?.text : "PDF"}
            </span>
            <span>
              {index + 1} · {entry.title}
            </span>
          </button>
        ))}
      </nav>
    </aside>
  );
}
