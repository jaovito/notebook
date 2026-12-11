import { EditorPage } from "@features/editor";
import { DocumentHistory } from "@features/library";
import {
  alignStudyText,
  createNextPage,
  maximumNotebookPages,
  type NotebookDocument,
  type NotebookPage,
} from "@notebook/document-model";
import { pageTextFont } from "@notebook/document-model/render";
import type { Vault } from "@shared/local-data";
import { useEffect, useMemo, useState } from "react";
import { exportDocumentPdf } from "./document-files";
import { studyPages } from "./study-pages";

interface Props {
  item: NotebookDocument;
  page: NotebookPage;
  vault: Vault;
  onClose: () => void;
  saveStatus: string;
  syncStatus: string;
  signedIn: boolean;
  onSelectPage: (pageId: string) => void;
  saveDocument: (item: NotebookDocument) => void;
}
interface Background {
  url: string;
  size: { width: number; height: number };
  dispose: () => void;
}
export function DocumentEditor({
  item,
  page,
  vault,
  onClose,
  saveStatus,
  syncStatus,
  signedIn,
  onSelectPage,
  saveDocument,
}: Props) {
  const [background, setBackground] = useState<Background | null>(null);
  const [error, setError] = useState("");
  const [continuation, setContinuation] = useState<string>();
  const [fontReady, setFontReady] = useState(() => document.fonts.check(pageTextFont));

  const pages = useMemo(() => {
    const aligned = item.pages.map(alignStudyText);
    return fontReady ? studyPages(aligned) : aligned;
  }, [item.pages, fontReady]);

  const visibleId = continuation ?? page.id;
  const visible = pages.find((entry) => entry.id === visibleId) ?? alignStudyText(page);
  const id = item.pdfAssetId;
  const index = page.pdfPageIndex;

  useEffect(() => {
    if (!fontReady) {
      void document.fonts.load(pageTextFont).then(
        () => setFontReady(true),
        () => setFontReady(true),
      );
    }
  }, [fontReady]);

  useEffect(() => {
    const controller = new AbortController();

    let release: (() => void) | undefined;
    async function render() {
      if (!id || index === undefined) {
        return;
      }
      const { loadPdf } = await import("@features/pdf");
      const pdf = await loadPdf(await vault.readAsset(id), controller.signal);

      try {
        const ready = await pdf.renderPage(index, controller.signal);
        if (controller.signal.aborted) {
          ready.dispose();
          await pdf.destroy();
          return;
        }
        setBackground(ready);
        release = () => {
          ready.dispose();
          void pdf.destroy();
        };
      } catch (reason) {
        await pdf.destroy();
        throw reason;
      }
    }
    void render().catch((reason: unknown) => {
      if (!controller.signal.aborted) {
        setError(
          reason instanceof Error ? reason.message : "Could not load the PDF page.",
        );
      }
    });
    return () => {
      controller.abort();
      release?.();
    };
  }, [id, index, vault]);
  if (id && index !== undefined && !background) {
    return (
      <main className="vault-panel">
        <p>{error || "Opening PDF…"}</p>
        <button type="button" onClick={onClose}>
          Back to library
        </button>
      </main>
    );
  }

  function replacePage(change: NotebookPage) {
    return pages.map((entry) => (entry.id === change.id ? change : entry));
  }

  function addPage(current: NotebookPage) {
    if (pages.length >= maximumNotebookPages) {
      return;
    }

    const added = createNextPage(pages);
    saveDocument({ ...item, pages: [...replacePage(current), added] });
    onSelectPage(added.id);
  }

  function removePage(pageId: string, current: NotebookPage) {
    const position = pages.findIndex((entry) => entry.id === pageId);
    if (position < 0 || pages.length < 2) {
      return;
    }

    const remaining = replacePage(current).filter((entry) => entry.id !== pageId);
    saveDocument({ ...item, pages: remaining });
    if (pageId === current.id || pageId === page.id) {
      const next =
        pageId === current.id ? (remaining[position] ?? remaining.at(-1)) : current;
      setContinuation(undefined);
      if (next) {
        onSelectPage(next.id);
      }
    }
  }

  return (
    <EditorPage
      page={visible}
      documentTitle={item.title}
      pages={pages}
      onAddPage={addPage}
      onRemovePage={removePage}
      onSelectPage={(pageId) => {
        if (item.pages.some((entry) => entry.id === pageId)) {
          setContinuation(undefined);
          onSelectPage(pageId);
        } else {
          setContinuation(pageId);
        }
      }}
      inspector={
        <>
          <section className="nb-inspector-card">
            <h3>Cloud sync</h3>
            <p>{syncStatus}</p>
          </section>
          <section className="nb-inspector-card">
            {signedIn ? (
              <DocumentHistory item={item} save={saveDocument} />
            ) : (
              <p>Sign in to view server revisions and check their AI previews.</p>
            )}
          </section>
        </>
      }
      onChange={(change) =>
        saveDocument({
          ...item,
          pages: replacePage(change),
        })
      }
      onClose={onClose}
      saveStatus={saveStatus}
      error={error}
      {...(background
        ? { backgroundImageUrl: background.url, pageSize: background.size }
        : {})}
      onExportPdf={() => {
        void exportDocumentPdf({ ...item, pages }, vault).catch((reason: unknown) =>
          setError(reason instanceof Error ? reason.message : "PDF export failed."),
        );
      }}
    />
  );
}
