import type { NotebookDocument, NotebookPage } from "@caderno/document-model";
import type { Vault } from "@caderno/local-data";
import { EditorPage } from "@features/editor";
import { DocumentHistory } from "@features/library";
import { useEffect, useState } from "react";
import { exportDocumentPdf } from "./document-files";

interface Props {
  item: NotebookDocument;
  page: NotebookPage;
  vault: Vault;
  onClose: () => void;
  onChange: (page: NotebookPage) => void;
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
  onChange,
  saveStatus,
  syncStatus,
  signedIn,
  onSelectPage,
  saveDocument,
}: Props) {
  const [background, setBackground] = useState<Background | null>(null);
  const [error, setError] = useState("");
  const id = item.pdfAssetId;
  const index = page.pdfPageIndex;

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
  return (
    <EditorPage
      page={page}
      documentTitle={item.title}
      pages={item.pages}
      onSelectPage={onSelectPage}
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
      onChange={onChange}
      onClose={onClose}
      saveStatus={saveStatus}
      error={error}
      {...(background
        ? { backgroundImageUrl: background.url, pageSize: background.size }
        : {})}
      onExportPdf={() => {
        void exportDocumentPdf(item, vault).catch((reason: unknown) =>
          setError(reason instanceof Error ? reason.message : "PDF export failed."),
        );
      }}
    />
  );
}
