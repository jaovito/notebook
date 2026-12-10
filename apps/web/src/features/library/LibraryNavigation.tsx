import { useRef, useSyncExternalStore } from "react";
import { DeviceStorage } from "./DeviceStorage";
import { LibraryIcon } from "./LibraryIcon";
import type { locations, NotebookLocation } from "./library-view";
import { VaultTransferDownload } from "./VaultTransfer";

const compact = window.matchMedia("(max-width: 960px)");
function watchWidth(changed: () => void) {
  compact.addEventListener("change", changed);
  return () => compact.removeEventListener("change", changed);
}
export type LibraryView = "All documents" | "Favorites" | "Trash";

interface Props {
  view: LibraryView;
  location: NotebookLocation | undefined;
  groups: ReturnType<typeof locations>;
  counts: Record<LibraryView, number>;
  saveTimes: readonly number[];
  select: (view: LibraryView, location?: NotebookLocation) => void;
  lock: () => void;
  transfer: () => Promise<Blob>;
}

export function LibraryNavigation({
  view,
  location,
  groups,
  counts,
  saveTimes,
  select,
  lock,
  transfer,
}: Props) {
  const drawer = useRef<HTMLDialogElement>(null);
  const small = useSyncExternalStore(watchWidth, () => compact.matches);

  function navigate(next: LibraryView, target?: NotebookLocation) {
    select(next, target);
    drawer.current?.close();
  }

  const navigation = (
    <aside className="library-sidebar" aria-label="Library navigation">
      <div className="sidebar-body">
        <div className="sidebar-heading">
          <h2>Library</h2>
          {small && (
            <button
              type="button"
              className="icon-button"
              aria-label="Close library navigation"
              onClick={() => drawer.current?.close()}
            >
              <LibraryIcon name="close" />
            </button>
          )}
        </div>
        {(["All documents", "Favorites", "Trash"] as const).map((name) => (
          <button
            className="nav-item"
            type="button"
            key={name}
            aria-pressed={!location && view === name}
            onClick={() => navigate(name)}
          >
            <LibraryIcon name={name} />
            <span>{name}</span>
            <small aria-hidden="true">{counts[name]}</small>
          </button>
        ))}
        {groups.length > 0 && <h2>Folders</h2>}
        {groups.map((group) => (
          <div key={group.folder} className="notebook-group">
            <h3>
              <LibraryIcon name="folder" /> <span>{group.folder}</span>{" "}
              <small aria-hidden="true">{group.count}</small>
            </h3>
            {group.names.map((name) => (
              <button
                className="nav-item notebook-link"
                type="button"
                key={name}
                aria-pressed={
                  location?.notebook === name && location.folder === group.folder
                }
                onClick={() =>
                  navigate("All documents", { notebook: name, folder: group.folder })
                }
              >
                <span>{name}</span>
              </button>
            ))}
          </div>
        ))}
      </div>
      <div className="sidebar-foot">
        <DeviceStorage saveTimes={saveTimes} />
        <VaultTransferDownload transfer={transfer} />
        <button type="button" onClick={lock}>
          <LibraryIcon name="lock" />
          Lock vault
        </button>
      </div>
    </aside>
  );
  if (!small) {
    return navigation;
  }
  return (
    <div className="mobile-navigation">
      <button
        type="button"
        aria-label="Open library navigation"
        aria-haspopup="dialog"
        onClick={() => drawer.current?.showModal()}
      >
        <LibraryIcon name="menu" /> Library
      </button>
      <dialog
        className="library-drawer"
        ref={drawer}
        aria-label="Library navigation"
        closedby="any"
      >
        {navigation}
      </dialog>
    </div>
  );
}
