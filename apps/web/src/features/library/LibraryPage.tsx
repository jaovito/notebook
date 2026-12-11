import "./library.css";
import {
  createDocument,
  createNextPage,
  maximumNotebookPages,
  type NotebookDocument,
} from "@notebook/document-model";
import { type ReactNode, useRef, useState } from "react";
import { DocumentHistory } from "./DocumentHistory";
import { DocumentThumbnail } from "./DocumentThumbnail";
import { LibraryIcon } from "./LibraryIcon";
import { LibraryNavigation, type LibraryView } from "./LibraryNavigation";
import {
  focusTextField,
  locations,
  type NotebookLocation,
  visibleDocuments,
} from "./library-view";
import { PageOrder } from "./PageOrder";

const emptyMessage: Record<string, string> = {
  Trash: "Trash is empty.",
  Favorites: "Your favorite documents will appear here.",
};
interface Props {
  account: ReactNode;
  saveTimes: readonly number[];
  documents: NotebookDocument[];
  signedIn: boolean;
  save: (document: NotebookDocument) => void;
  open: (id: string, pageId: string) => void;
  lock: () => void;
  transfer: () => Promise<Blob>;
  importFile: (file: File, notebook: string) => Promise<NotebookDocument>;
  exportFile: (item: NotebookDocument) => Promise<void>;
}
function DocumentCard({
  signedIn,
  item,
  save,
  open,
  exportFile,
}: {
  signedIn: boolean;
  item: NotebookDocument;
  exportFile: (item: NotebookDocument) => void;
  save: Props["save"];
  open: Props["open"];
}) {
  const [details, setDetails] = useState(false);
  const [rename, setRename] = useState(false);
  const first = item.pages[0];
  return (
    <article className="document-card">
      <button
        className="doc-open"
        type="button"
        aria-label={`${item.title}, ${item.pdfAssetId ? "PDF, " : ""}${item.pages.length} ${item.pages.length === 1 ? "page" : "pages"}`}
        disabled={item.trashed}
        onClick={() => {
          if (first) {
            open(item.id, first.id);
          }
        }}
      >
        {first && (
          <DocumentThumbnail
            page={first}
            pageCount={item.pages.length}
            pdf={item.pdfAssetId !== undefined}
          />
        )}
        <span className="doc-caption">
          <strong>{item.title}</strong>
          <small>
            {item.folder ? `${item.folder} / ` : ""}
            {item.notebook}
          </small>
        </span>
      </button>
      <div className="card-actions">
        {item.trashed ? (
          <button type="button" onClick={() => save({ ...item, trashed: false })}>
            Restore
          </button>
        ) : (
          <>
            <button
              type="button"
              className="favorite-button"
              aria-label="Favorite"
              aria-pressed={item.favorite}
              onClick={() => save({ ...item, favorite: !item.favorite })}
            >
              <LibraryIcon name="Favorites" />
            </button>
            <button
              type="button"
              aria-expanded={details}
              onClick={() => setDetails(!details)}
            >
              Details
            </button>
          </>
        )}
      </div>
      {details && !item.trashed && (
        <div className="doc-details">
          {item.pages.map((page) => (
            <button type="button" key={page.id} onClick={() => open(item.id, page.id)}>
              {page.title}
            </button>
          ))}
          <button
            type="button"
            disabled={item.pages.length >= maximumNotebookPages}
            onClick={() => {
              const page = createNextPage(item.pages);
              save({ ...item, pages: [...item.pages, page] });
              open(item.id, page.id);
            }}
          >
            Add page
          </button>
          <button type="button" onClick={() => setRename(!rename)}>
            Rename or move
          </button>
          {rename && (
            <DocumentForm
              item={item}
              submit={(value) => {
                save(value);
                setRename(false);
              }}
            />
          )}
          <PageOrder pages={item.pages} change={(pages) => save({ ...item, pages })} />
          {signedIn && <DocumentHistory item={item} save={save} />}
          <button type="button" onClick={() => exportFile(item)}>
            Export editable copy
          </button>
          <button type="button" onClick={() => save({ ...item, trashed: true })}>
            Move to trash
          </button>
        </div>
      )}
    </article>
  );
}
function DocumentForm({
  location,
  item,
  submit,
}: {
  item?: NotebookDocument;
  location?: NotebookLocation | undefined;
  submit: (item: NotebookDocument) => void;
}) {
  return (
    <form
      className="doc-form"
      onSubmit={(event) => {
        event.preventDefault();
        const fields = new FormData(event.currentTarget);
        const title = String(fields.get("title") ?? "").trim();
        const notebook = String(fields.get("notebook") ?? "").trim();
        const folder = String(fields.get("folder") ?? "").trim() || "Library";
        if (title && notebook) {
          submit({
            ...(item ? { ...item, title, notebook } : createDocument(title, notebook)),
            folder,
          });
        }
      }}
    >
      <label>
        Document title
        <input
          ref={focusTextField}
          name="title"
          maxLength={180}
          required
          defaultValue={item?.title}
        />
      </label>
      <label>
        Notebook name
        <input
          name="notebook"
          maxLength={180}
          required
          defaultValue={item?.notebook ?? location?.notebook ?? "Study notes"}
        />
      </label>
      <label>
        Folder
        <input
          name="folder"
          maxLength={180}
          defaultValue={item?.folder ?? location?.folder ?? "Library"}
        />
      </label>
      <button type="submit" className="primary">
        {item ? "Save details" : "Create document"}
      </button>
    </form>
  );
}
export function LibraryPage({
  account,
  saveTimes,
  signedIn,
  documents,
  save,
  open,
  lock,
  transfer,
  importFile,
  exportFile,
}: Props) {
  const [view, setView] = useState<LibraryView>("All documents");
  const [location, setLocation] = useState<NotebookLocation>();
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState("");
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState("");
  function store(item: NotebookDocument) {
    const same = documents.find(
      (doc) => doc.notebook === item.notebook && doc.folder === item.folder,
    );

    const previous = documents.find((doc) => doc.id === item.id);
    const preserved =
      !previous ||
      (previous.notebook === item.notebook && previous.folder === item.folder);

    const inherited = preserved ? item.notebookId : undefined;
    save({
      ...item,
      notebookId: same?.notebookId ?? same?.id ?? inherited ?? crypto.randomUUID(),
    });
  }
  const file = useRef<HTMLInputElement>(null);
  const groups = locations(documents);
  const shown = visibleDocuments(documents, view, location, query);
  return (
    <div className="library-layout">
      <LibraryNavigation
        view={view}
        location={location}
        groups={groups}
        counts={{
          "All documents": documents.filter((item) => !item.trashed).length,
          Favorites: documents.filter((item) => !item.trashed && item.favorite).length,
          Trash: documents.filter((item) => item.trashed).length,
        }}
        saveTimes={saveTimes}
        select={(next, target) => {
          setView(next);
          setLocation(target);
        }}
        lock={lock}
        transfer={transfer}
      />
      <section className="library-content">
        {account}
        <div className="library-section">
          <div className="library-heading">
            <h2>{location?.notebook ?? view}</h2>
            <div>
              <button
                type="button"
                aria-expanded={searching}
                onClick={() => {
                  setSearching(!searching);
                  setQuery("");
                }}
              >
                <LibraryIcon name="search" /> Search
              </button>
              <button type="button" onClick={() => file.current?.click()}>
                <LibraryIcon name="import" /> Import PDF or editable copy
              </button>
              <button
                type="button"
                className="primary"
                onClick={() => setCreating(!creating)}
              >
                <LibraryIcon name="add" /> New document
              </button>
            </div>
          </div>
          {searching && (
            <label className="search-documents">
              Search documents and page text
              <input
                ref={focusTextField}
                type="search"
                value={query}
                onChange={(event) => setQuery(event.currentTarget.value)}
              />
            </label>
          )}
          <input
            hidden
            ref={file}
            type="file"
            accept=".pdf,.json,application/pdf,application/json"
            onChange={async (event) => {
              const input = event.currentTarget;
              const selected = input.files?.[0];
              input.value = "";
              if (!selected) {
                return;
              }
              try {
                const imported = await importFile(
                  selected,
                  location?.notebook ?? "Study notes",
                );
                store({
                  ...imported,
                  folder: imported.folder ?? location?.folder ?? "Library",
                });
                setView("All documents");
                setLocation(undefined);
                setError("");
              } catch (reason) {
                setError(
                  reason instanceof Error
                    ? reason.message
                    : "Could not import this file.",
                );
              }
            }}
          />
          {error && <p role="alert">{error}</p>}
          {creating && (
            <DocumentForm
              location={location}
              submit={(value) => {
                store(value);
                setCreating(false);
                setView("All documents");
                setLocation(undefined);
              }}
            />
          )}
          <div className="document-grid">
            {shown.map((item) => (
              <DocumentCard
                signedIn={signedIn}
                key={item.id}
                item={item}
                save={store}
                open={open}
                exportFile={(doc) => {
                  void exportFile(doc).catch(() =>
                    setError("Could not export this document."),
                  );
                }}
              />
            ))}
          </div>
          {!shown.length && (
            <p className="empty-state">
              <LibraryIcon name="document" />
              {query
                ? "No matching documents."
                : (emptyMessage[view] ?? "Create a document to start writing.")}
            </p>
          )}
        </div>
      </section>
    </div>
  );
}
