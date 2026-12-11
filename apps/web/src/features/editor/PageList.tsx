import { pagePaper } from "@notebook/document-model";
import type { NotebookPage } from "@shared/notebook";
import {
  type MouseEvent,
  type PointerEvent,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { Icon } from "./Icon";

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
  onAddPage?: () => void;
  onRemovePage?: (id: string) => void;
  canAddPage?: boolean;
}

function PageMenu({
  id,
  title,
  canRemove,
  onDismiss,
  onRemove,
}: {
  id: string;
  title: string;
  canRemove: boolean;
  onDismiss: () => void;
  onRemove: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const menu = useRef<HTMLFieldSetElement>(null);
  const remove = useRef<HTMLButtonElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const button = confirming ? cancel.current : remove.current;
    (button?.disabled ? menu.current : button)?.focus({ preventScroll: true });
  }, [confirming]);

  return (
    <fieldset
      id={id}
      ref={menu}
      className="nb-page-menu"
      aria-label={confirming ? "Confirm page removal" : "Page actions"}
      tabIndex={-1}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.stopPropagation();
          onDismiss();
        }
      }}
    >
      {confirming ? (
        <>
          <p>Remove “{title}” from this document?</p>
          <div className="nb-page-confirmation">
            <button ref={cancel} type="button" onClick={onDismiss}>
              Cancel
            </button>
            <button
              type="button"
              className="nb-page-delete"
              disabled={!canRemove}
              onClick={onRemove}
            >
              Confirm removal
            </button>
          </div>
        </>
      ) : (
        <button
          ref={remove}
          type="button"
          className="nb-page-delete"
          disabled={!canRemove}
          onClick={() => setConfirming(true)}
        >
          <Icon name="trash" />
          Remove page
        </button>
      )}
    </fieldset>
  );
}

interface Hold {
  id: number;
  x: number;
  y: number;
  timer: number;
}

function usePageHold(openMenu: () => void) {
  const hold = useRef<Hold | null>(null);
  const openedByHold = useRef(false);

  const cancel = useCallback(() => {
    window.clearTimeout(hold.current?.timer);
    hold.current = null;
  }, []);

  useEffect(() => cancel, [cancel]);

  function open() {
    openedByHold.current = true;
    cancel();
    openMenu();
  }

  return {
    onPointerDown(event: PointerEvent<HTMLButtonElement>) {
      cancel();
      openedByHold.current = false;
      if (event.isPrimary && event.button === 0) {
        hold.current = {
          id: event.pointerId,
          x: event.clientX,
          y: event.clientY,
          timer: window.setTimeout(open, 500),
        };
      }
    },
    onPointerMove(event: PointerEvent<HTMLButtonElement>) {
      const start = hold.current;
      if (
        start?.id === event.pointerId &&
        Math.hypot(event.clientX - start.x, event.clientY - start.y) > 10
      ) {
        cancel();
      }
    },
    onPointerUp: cancel,
    onPointerCancel: cancel,
    onPointerLeave: cancel,
    onContextMenu(event: MouseEvent<HTMLButtonElement>) {
      event.preventDefault();
      if (hold.current) {
        open();
      } else {
        openMenu();
      }
    },
    consumeClick() {
      const blocked = openedByHold.current;
      openedByHold.current = false;
      return blocked;
    },
  };
}

function PageThumbnail({
  page,
  position,
  selected,
  menuOpen,
  allowRemoval,
  onSelect,
  onOpenMenu,
  onCloseMenu,
  onRemove,
}: {
  page: NotebookPage;
  position: number;
  selected: boolean;
  menuOpen: boolean;
  allowRemoval: boolean;
  onSelect: () => void;
  onOpenMenu: () => void;
  onCloseMenu: () => void;
  onRemove: (() => void) | undefined;
}) {
  const menuId = useId();
  const row = useRef<HTMLDivElement>(null);
  const thumbnail = useRef<HTMLButtonElement>(null);
  const { consumeClick, ...holdEvents } = usePageHold(onOpenMenu);

  useEffect(() => {
    if (!menuOpen) {
      return;
    }

    function dismissOutside(event: globalThis.PointerEvent) {
      if (event.target instanceof Node && !row.current?.contains(event.target)) {
        onCloseMenu();
      }
    }

    document.addEventListener("pointerdown", dismissOutside);
    return () => document.removeEventListener("pointerdown", dismissOutside);
  }, [menuOpen, onCloseMenu]);

  return (
    <div ref={row} className="nb-page-item">
      <button
        ref={thumbnail}
        type="button"
        className="nb-page-thumbnail"
        aria-current={selected ? "page" : undefined}
        aria-expanded={onRemove ? menuOpen : undefined}
        aria-controls={menuOpen ? menuId : undefined}
        {...(onRemove ? holdEvents : {})}
        onClick={() => {
          if (!consumeClick()) {
            onSelect();
          }
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") {
            consumeClick();
          }
          if (
            onRemove &&
            (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10"))
          ) {
            event.preventDefault();
            onOpenMenu();
          }
        }}
      >
        <span
          className="nb-page-preview note-card__thumb-paper"
          data-paper={pagePaper(page)}
          aria-hidden="true"
        >
          {page.pdfPageIndex === undefined ? page.texts[0]?.text : "PDF"}
        </span>
        <span>
          {position} · {page.title}
        </span>
      </button>
      {menuOpen && onRemove && (
        <PageMenu
          id={menuId}
          title={page.title}
          canRemove={allowRemoval}
          onDismiss={() => {
            onCloseMenu();
            thumbnail.current?.focus({ preventScroll: true });
          }}
          onRemove={onRemove}
        />
      )}
    </div>
  );
}

function PageListContent({
  pages,
  selected,
  onSelectPage,
  onClose,
  onAddPage,
  onRemovePage,
  canAddPage = true,
}: Omit<PageListProps, "open">) {
  const [menu, setMenu] = useState<string>();

  function selectPage(id: string) {
    setMenu(undefined);
    onSelectPage(id);
    if (window.matchMedia("(max-width: 960px)").matches) {
      onClose();
    }
  }

  return (
    <nav aria-label="Select page" className="nb-page-list">
      {pages.map((entry, index) => (
        <PageThumbnail
          key={entry.id}
          page={entry}
          position={index + 1}
          selected={entry.id === selected}
          menuOpen={entry.id === menu}
          allowRemoval={pages.length > 1}
          onSelect={() => selectPage(entry.id)}
          onOpenMenu={() => setMenu(entry.id)}
          onCloseMenu={() => setMenu(undefined)}
          onRemove={
            onRemovePage &&
            (() => {
              setMenu(undefined);
              onRemovePage(entry.id);
            })
          }
        />
      ))}
      {onAddPage && (
        <button
          type="button"
          className="nb-add-page"
          disabled={!canAddPage}
          onClick={onAddPage}
        >
          <Icon name="plus" />
          Add page
        </button>
      )}
    </nav>
  );
}

export function PageList({ open, ...props }: PageListProps) {
  return (
    <aside id="nb-pages" aria-label="Document pages" className="nb-pages" hidden={!open}>
      <h2>Pages</h2>
      {open && <PageListContent {...props} />}
    </aside>
  );
}
