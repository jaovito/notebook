import {
  type PageSize,
  regularPage,
  textLineHeight,
} from "@caderno/document-model/render";
import type { NotebookPage } from "@shared/notebook";
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { EditorHeader } from "./EditorHeader";
import { applyEdit, type Edit } from "./edits";
import { Icon } from "./Icon";
import { InkLayer } from "./ink-layer";
import { PageList, usePanel } from "./PageList";
import { PageText } from "./PageText";
import { exportPage, prepareCanvas } from "./paint";
import { emptyStats, InkSurface, type Mode, type Tool } from "./surface";
import { installTouchGuard } from "./touch-guard";
import "./editor.css";

interface EditorProps {
  page: NotebookPage;
  onChange: (page: NotebookPage) => void;
  onClose: () => void;
  saveStatus: string;
  error?: string;
  pages?: readonly NotebookPage[];
  onSelectPage?: (pageId: string) => void;
  documentTitle?: string;
  inspector?: ReactNode;
  backgroundImageUrl?: string;
  pageSize?: PageSize;
  onExportPdf?: () => void;
}

const gestureInstructions = {
  write: "Write with your pen. Finger and palm input is locked.",
  navigate: "Drag to pan. Pinch to zoom.",
  text: "Add text with the keyboard.",
  quarantine: "Lift your fingers to enable navigation.",
} as const;

const lockLabels = {
  write: "Touch locked · Navigate",
  navigate: "Touch enabled · Write",
  text: "Touch enabled · Write",
  quarantine: "Waiting for touch release…",
} as const;

function download(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

function readPreference(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function setPreference(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // The editor remains usable when storage of interface preferences is unavailable.
  }
}

function currentTool(): Tool {
  const saved = readPreference("notebook.editor.tool");
  return saved === "eraser" || saved === "highlighter" ? saved : "pen";
}

export function EditorPage(props: EditorProps) {
  return <PageWorkspace key={props.page.id} {...props} />;
}

function PageWorkspace({
  page,
  onChange,
  onClose,
  saveStatus,
  error,
  pages,
  onSelectPage,
  documentTitle,
  inspector,
  backgroundImageUrl,
  pageSize = regularPage,
  onExportPdf,
}: EditorProps) {
  const root = useRef<HTMLElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const ink = useRef<HTMLCanvasElement>(null);
  const live = useRef<HTMLCanvasElement>(null);
  const background = useRef<HTMLImageElement>(null);
  const switcher = useRef<HTMLButtonElement>(null);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const surface = useRef<InkSurface | null>(null);
  const past = useRef<Edit[]>([]);
  const future = useRef<Edit[]>([]);
  const latest = useRef(page);
  const localSnapshots = useRef(new WeakSet<NotebookPage>());
  const committedInk = useRef<InkLayer | null>(null);
  const [textColor, setTextColor] = useState<string>();
  const [tool, selectTool] = useState<Tool>(currentTool);
  const [mode, selectMode] = useState<Mode>("write");
  const [waitingForTouch, setWaitingForTouch] = useState(false);
  const displayedMode = waitingForTouch ? "quarantine" : mode;
  const [zoom, setZoom] = useState(100);
  const [message, setMessage] = useState("");
  const [showDiagnostics, setShowDiagnostics] = useState(false);
  const [showPages, setShowPages] = usePanel(961);
  const [showInspector, setShowInspector] = usePanel(1181);
  const palette = useRef<{ paperInk: string | undefined; accent: string }>({
    paperInk: undefined,
    accent: "",
  });
  const [leftHanded, setLeftHanded] = useState(
    () => readPreference("notebook.editor.side") === "left",
  );
  const [stats, setStats] = useState(emptyStats);
  const counters = useRef(stats);
  const selectedMode = useRef(mode);
  const selectedTool = useRef(tool);

  const commit = useRef<(edit: Edit) => void>(() => {});

  const onChangeRef = useRef(onChange);
  useLayoutEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  useLayoutEffect(() => {
    if (!ink.current) {
      return;
    }
    const layer = new InkLayer(
      prepareCanvas(ink.current, window.devicePixelRatio, pageSize),
      pageSize,
    );
    committedInk.current = layer;
    function updatePalette() {
      const style = getComputedStyle(document.documentElement);
      const paperInk = backgroundImageUrl
        ? undefined
        : style.getPropertyValue("--paper-ink").trim();
      palette.current = { paperInk, accent: style.getPropertyValue("--accent").trim() };
      layer.show(latest.current.strokes, paperInk);
      setTextColor(paperInk);
    }
    updatePalette();
    const observer = new MutationObserver(updatePalette);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme"],
    });
    return () => {
      observer.disconnect();
      committedInk.current = null;
    };
  }, [pageSize, backgroundImageUrl]);

  useLayoutEffect(() => {
    if (localSnapshots.current.has(page)) {
      // A React commit may acknowledge one of several already-painted local strokes.
      return;
    }
    latest.current = page;
    committedInk.current?.show(page.strokes);
  }, [page]);

  useLayoutEffect(() => {
    commit.current = (edit) => {
      past.current.push(edit);
      if (past.current.length > 150) {
        past.current.shift();
      }
      future.current = [];
      const previous = latest.current;
      const updated = applyEdit(previous, edit);
      latest.current = updated;
      localSnapshots.current.add(updated);
      if (
        edit.kind === "draw" &&
        updated.strokes.length === previous.strokes.length + 1
      ) {
        committedInk.current?.append(previous.strokes, updated.strokes, edit.stroke);
      } else {
        committedInk.current?.show(updated.strokes);
      }
      onChangeRef.current(updated);
    };
    const container = root.current;
    const modeButton = switcher.current;
    if (!container || !modeButton || !stage.current || !sheet.current || !live.current) {
      return;
    }
    function changeMode(next: Mode) {
      surface.current?.interrupt();
      selectedMode.current = next;
      selectMode(next);
    }
    const engine = new InkSurface({
      size: pageSize,
      stage: stage.current,
      sheet: sheet.current,
      live: live.current,
      tool: () => selectedTool.current,
      palette: () => palette.current,
      mode: () => selectedMode.current,
      page: () => latest.current,
      commit: (edit) => commit.current(edit),
      zoomChanged: setZoom,
      resetMode: () => changeMode("write"),
      stats: counters.current,
    });
    surface.current = engine;

    const removeGuard = installTouchGuard(
      container,
      modeButton,
      () => selectedMode.current,
      () => engine.inking,
      () => changeMode(selectedMode.current === "write" ? "navigate" : "write"),
      () => {
        counters.current.touchContacts++;
        counters.current.lastPointerType = "touch";
      },
      setWaitingForTouch,
    );

    return () => {
      removeGuard();
      engine.destroy();
      surface.current = null;
    };
  }, [pageSize]);

  useEffect(() => {
    if (!showDiagnostics) {
      return;
    }
    const tick = () => setStats({ ...counters.current });
    tick();
    const timer = window.setInterval(tick, 450);
    return () => window.clearInterval(timer);
  }, [showDiagnostics]);

  function changeMode(next: Mode) {
    surface.current?.interrupt();
    selectedMode.current = next;
    selectMode(next);
  }

  function chooseTool(value: Tool) {
    if (selectedMode.current === "text") {
      changeMode("write");
    }
    surface.current?.interrupt();
    selectedTool.current = value;
    selectTool(value);
    setPreference("notebook.editor.tool", value);
  }

  function traverse(undo: boolean) {
    surface.current?.interrupt();
    const from = undo ? past : future;
    const to = undo ? future : past;
    const edit = from.current.pop();
    if (edit) {
      to.current.push(edit);
      const updated = applyEdit(latest.current, edit, undo);
      latest.current = updated;
      localSnapshots.current.add(updated);
      committedInk.current?.show(updated.strokes);
      onChange(updated);
    }
  }

  function startText() {
    flushSync(() => changeMode("text"));
    textarea.current?.focus();
  }

  function finishText(accept: boolean) {
    const text = textarea.current?.value.trim();
    textarea.current?.blur();
    if (accept && text) {
      const previous = latest.current.texts.at(-1);
      const y = previous
        ? previous.y + textLineHeight * (previous.text.split("\n").length + 1)
        : 84;
      commit.current({
        kind: "text",
        block: {
          id: crypto.randomUUID(),
          text,
          x: Math.min(56, pageSize.width * 0.08),
          y: Math.min(y, Math.max(8, pageSize.height - 64)),
        },
      });
    }
    changeMode("write");
  }

  async function exportImage() {
    try {
      download(
        await exportPage(latest.current, background.current, pageSize),
        `${page.title.replace(/[^\p{L}\p{N} _-]/gu, "").slice(0, 80) || "Page"}.png`,
      );
      setMessage("");
    } catch {
      setMessage("The page preview could not be exported. Please try again.");
    }
  }

  function exportDiagnostics() {
    const report = {
      recordedAt: new Date().toISOString(),
      browser: navigator.userAgent,
      secureContext: window.isSecureContext,
      standalone: window.matchMedia("(display-mode: standalone)").matches,
      viewport: {
        width: window.innerWidth,
        height: window.innerHeight,
        pixelRatio: window.devicePixelRatio,
      },
      readings: counters.current,
    };
    download(
      new Blob([JSON.stringify(report, null, 2)], { type: "application/json" }),
      "input-diagnostics.json",
    );
  }

  return (
    <section
      className="nb-editor"
      ref={root}
      aria-label="Page editor"
      data-mode={displayedMode}
    >
      <EditorHeader
        pageTitle={page.title}
        documentTitle={documentTitle}
        saveStatus={saveStatus}
        onClose={onClose}
        onExportPng={exportImage}
        onExportPdf={onExportPdf}
        pages={
          pages && {
            open: showPages,
            toggle: () => {
              setShowPages(!showPages);
              if (window.matchMedia("(max-width: 960px)").matches) {
                setShowInspector(false);
              }
            },
          }
        }
        inspector={
          inspector
            ? {
                open: showInspector,
                toggle: () => {
                  setShowInspector(!showInspector);
                  if (window.matchMedia("(max-width: 960px)").matches) {
                    setShowPages(false);
                  }
                },
              }
            : undefined
        }
        diagnostics={{
          open: showDiagnostics,
          toggle: () => setShowDiagnostics(!showDiagnostics),
        }}
      />

      <div className="nb-toolstrip">
        <fieldset className="nb-tools" aria-label="Writing tools">
          {(["pen", "highlighter", "eraser"] as const).map((value) => (
            <button
              type="button"
              key={value}
              aria-pressed={tool === value && mode !== "text"}
              title={value}
              onClick={() => chooseTool(value)}
            >
              <Icon name={value} />
              <span>
                {value[0]?.toUpperCase()}
                {value.slice(1)}
              </span>
            </button>
          ))}
          <button type="button" aria-pressed={mode === "text"} onClick={startText}>
            <Icon name="keyboard" />
            <span>Keyboard</span>
          </button>
        </fieldset>
        <div className="nb-history-tools">
          <button
            type="button"
            aria-label="Undo"
            title="Undo"
            disabled={!past.current.length}
            onClick={() => traverse(true)}
          >
            <Icon name="undo" />
          </button>
          <button
            type="button"
            aria-label="Redo"
            title="Redo"
            disabled={!future.current.length}
            onClick={() => traverse(false)}
          >
            <Icon name="redo" />
          </button>
        </div>
        <div className="nb-zoom-tools">
          <button
            type="button"
            aria-label="Zoom out"
            onClick={() => surface.current?.zoom(0.8)}
          >
            −
          </button>
          <button
            type="button"
            aria-label="Fit page width"
            title="Fit page width"
            onClick={() => surface.current?.fit()}
          >
            {zoom}%
          </button>
          <button
            type="button"
            aria-label="Zoom in"
            onClick={() => surface.current?.zoom(1.25)}
          >
            +
          </button>
          <button
            type="button"
            aria-label="Rotate page"
            title="Rotate page"
            onClick={() => surface.current?.fit(true)}
          >
            <Icon name="rotate" />
          </button>
        </div>
      </div>

      <div className="nb-workspace">
        {pages && onSelectPage && (
          <PageList
            pages={pages}
            selected={page.id}
            open={showPages}
            onSelectPage={onSelectPage}
            onClose={() => setShowPages(false)}
          />
        )}
        <div className="nb-writing-area">
          <p className="nb-gesture">{gestureInstructions[displayedMode]}</p>
          <div className="nb-stage" ref={stage} data-testid="editor-stage">
            <div
              className="nb-paper"
              data-paper={backgroundImageUrl ? undefined : "ruled"}
              style={{ width: pageSize.width, height: pageSize.height }}
              ref={sheet}
              data-testid="editor-sheet"
            >
              {backgroundImageUrl && (
                <img
                  ref={background}
                  src={backgroundImageUrl}
                  alt="Page background"
                  draggable="false"
                />
              )}
              <canvas
                ref={ink}
                aria-label="Writing surface"
                data-testid="ink-canvas"
                data-stroke-count={page.strokes.length}
                data-text-count={page.texts.length}
                width={Math.ceil(pageSize.width)}
                height={Math.ceil(pageSize.height)}
              />
              <canvas
                ref={live}
                className="nb-live"
                inert
                width={Math.ceil(pageSize.width)}
                height={Math.ceil(pageSize.height)}
              />
              <PageText texts={page.texts} size={pageSize} color={textColor} />
            </div>
          </div>
        </div>
        {inspector && (
          <aside
            id="nb-inspector"
            className="nb-inspector"
            aria-label="Revisions and MCP"
            hidden={!showInspector}
          >
            <h2>Revisions &amp; MCP</h2>
            <div className="nb-inspector-content">{inspector}</div>
          </aside>
        )}
      </div>
      <button
        type="button"
        aria-pressed={mode === "write"}
        className="nb-mode"
        data-side={leftHanded ? "left" : "right"}
        ref={switcher}
      >
        <Icon name={mode === "write" ? "lock" : "hand"} />
        {lockLabels[displayedMode]}
      </button>

      {mode === "text" && (
        <form
          className="nb-text-panel"
          onSubmit={(event) => {
            event.preventDefault();
            finishText(true);
          }}
        >
          <label htmlFor="nb-page-text">Page text</label>
          <textarea
            id="nb-page-text"
            ref={textarea}
            maxLength={4000}
            rows={4}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                finishText(false);
              }
            }}
          />
          <div>
            <button type="button" onClick={() => finishText(false)}>
              Cancel
            </button>
            <button type="submit" className="nb-primary">
              Add text
            </button>
          </div>
        </form>
      )}
      {showDiagnostics && (
        <aside className="nb-diagnostics" aria-label="Input diagnostics">
          <h2>Input diagnostics</h2>
          <dl>
            <dt>Last pointer</dt>
            <dd>{stats.lastPointerType}</dd>
            <dt>Pen contacts</dt>
            <dd>{stats.penContacts}</dd>
            <dt>Touch contacts</dt>
            <dd>{stats.touchContacts}</dd>
            <dt>Confirmed samples</dt>
            <dd>{stats.confirmedSamples}</dd>
            <dt>Coalesced samples</dt>
            <dd>{stats.coalescedSamples}</dd>
            <dt>Peak pressure</dt>
            <dd>{stats.maximumPressure.toFixed(2)}</dd>
            <dt>Cancellations</dt>
            <dd>{stats.cancellations}</dd>
          </dl>
          <button
            type="button"
            onClick={() => {
              setLeftHanded(!leftHanded);
              setPreference("notebook.editor.side", leftHanded ? "right" : "left");
            }}
          >
            Move mode button {leftHanded ? "right" : "left"}
          </button>
          <button type="button" onClick={exportDiagnostics}>
            Download readings
          </button>
          <button type="button" onClick={() => setShowDiagnostics(false)}>
            Close diagnostics
          </button>
        </aside>
      )}
      {(error || message) && (
        <p className="nb-alert" role="alert">
          {error || message}
        </p>
      )}
    </section>
  );
}
