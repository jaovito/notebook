import { AccountPanel } from "@features/account";
import { EditorPage } from "@features/editor";
import { LibraryPage, VaultAccess } from "@features/library";
import { createPage, type NotebookPage } from "@notebook/document-model";
import { isServiceReady } from "@shared/service-status";
import { useQuery } from "@tanstack/react-query";
import { useMatch, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useAppearance } from "./appearance";
import { DocumentEditor } from "./DocumentEditor";
import { exportEditable, importFile } from "./document-files";
import { useLibrary } from "./use-library";

export function App() {
  const library = useLibrary();
  const { preference, choose } = useAppearance();
  const [practice, setPractice] = useState<NotebookPage | null>(null);
  const selection = useMatch({
    from: "/documents/$id/pages/$pageId",
    shouldThrow: false,
  })?.params;

  const navigate = useNavigate();
  function setSelection(next: { id: string; pageId: string } | null) {
    if (next) {
      void navigate({ to: "/documents/$id/pages/$pageId", params: next });
    } else {
      void navigate({ to: "/" });
    }
  }
  const health = useQuery({
    queryKey: ["readiness"],
    queryFn: ({ signal }) => isServiceReady(signal),
    retry: false,
    networkMode: "always",
    refetchOnReconnect: "always",
  });

  const refresh = health.refetch;

  useEffect(() => {
    const changed = () => {
      void refresh();
    };
    window.addEventListener("offline", changed);
    return () => window.removeEventListener("offline", changed);
  }, [refresh]);

  let connection = "Service unavailable";
  if (health.isPending) {
    connection = "Checking connection…";
  } else if (health.data && !health.isError) {
    connection = "Service ready";
  }
  const synchronize = library.synchronize;

  useEffect(() => {
    if (!library.opened || !library.account) {
      return;
    }
    const sync = () => {
      if (navigator.onLine) {
        void synchronize();
      }
    };

    const timer = window.setInterval(sync, 30000);
    window.addEventListener("online", sync);

    return () => {
      window.clearInterval(timer);
      window.removeEventListener("online", sync);
    };
  }, [library.opened, library.account, synchronize]);

  const vault = library.session;
  if (practice) {
    return (
      <EditorPage
        page={practice}
        onChange={setPractice}
        onClose={() => setPractice(null)}
        saveStatus="Temporary practice page"
      />
    );
  }
  const item = library.documents.find((doc) => doc.id === selection?.id);
  const page = item?.pages.find((entry) => entry.id === selection?.pageId);
  if (page && item && !item.trashed && vault) {
    return (
      <DocumentEditor
        key={JSON.stringify([item.id, page.id, item.pdfAssetId, page.pdfPageIndex])}
        vault={vault}
        item={item}
        page={page}
        onChange={(change) =>
          library.save({
            ...item,
            pages: item.pages.map((entry) => (entry.id === change.id ? change : entry)),
          })
        }
        onClose={() => setSelection(null)}
        saveStatus={library.status}
        syncStatus={library.syncStatus}
        saveDocument={library.save}
        signedIn={!!library.account}
        onSelectPage={(pageId) => setSelection({ id: item.id, pageId })}
      />
    );
  }
  return (
    <main className="notebook-shell">
      <header className="brand-bar">
        <div>
          <img width="32" height="32" src="/icon.svg" alt="" />
          <h1>Notebook</h1>
        </div>
        <div className="brand-actions">
          <span role="status" className="connection">
            {connection}
          </span>
          <select
            aria-label="Appearance"
            className="appearance-select"
            value={preference}
            onChange={(event) => choose(event.currentTarget.value)}
          >
            <option value="system">System</option>
            <option value="light">Light</option>
            <option value="dark">Dark</option>
          </select>
        </div>
      </header>
      {library.opened && vault ? (
        <>
          {library.error && (
            <p role="alert" className="library-error">
              {library.error}
            </p>
          )}
          {library.status === "Unsaved changes" && (
            <button type="button" onClick={() => void library.recoverEdits()}>
              Save recovery copies
            </button>
          )}
          <LibraryPage
            account={
              <AccountPanel
                session={library.account}
                sync={synchronize}
                syncStatus={library.syncStatus}
                connected={(value) => {
                  library.setAccount(value);
                  if (!value) {
                    void library.lock();
                  }
                }}
              />
            }
            saveTimes={library.saveTimes}
            signedIn={!!library.account}
            importFile={(file, notebook) => importFile(file, vault, notebook)}
            exportFile={(doc) => exportEditable(doc, vault)}
            documents={library.documents}
            save={library.save}
            transfer={library.transfer}
            open={(id, pageId) => setSelection({ id, pageId })}
            lock={() => {
              void library.lock().then((locked) => {
                if (locked) {
                  setSelection(null);
                }
              });
            }}
          />
        </>
      ) : (
        <VaultAccess
          restored={library.restored}
          exists={library.exists}
          busy={library.loading}
          error={library.error}
          enter={library.enter}
          practice={() => setPractice(createPage("Practice page"))}
        />
      )}
    </main>
  );
}
