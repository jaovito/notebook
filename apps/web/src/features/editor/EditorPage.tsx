import {
  maximumNotebookPages,
  type PaperStyle,
  pagePaper,
} from "@notebook/document-model";
import { type PageSize, regularPage } from "@notebook/document-model/render";
import type { NotebookPage } from "@shared/notebook";
import {
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { EditorHeader } from "./EditorHeader";
import { applyEdit, type Edit, reshapeStroke } from "./edits";
import type { Position } from "./geometry";
import { Icon } from "./Icon";
import { InkControls, readInkSettings } from "./InkControls";
import { InlinePageText, TextActions, useInlineText } from "./InlinePageText";
import { InkLayer } from "./ink-layer";
import { PageList, usePanel } from "./PageList";
import { PaperStylePicker } from "./PaperStylePicker";
import { exportPage, prepareCanvas } from "./paint";
import { emptyStats, InkSurface, type Mode, type Tool } from "./surface";
import { ToolbarDisclosure } from "./ToolbarDisclosure";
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
  onAddPage?: (page: NotebookPage) => void;
  onRemovePage?: (id: string, page: NotebookPage) => void;
  documentTitle?: string;
  inspector?: ReactNode;
  backgroundImageUrl?: string;
  pageSize?: PageSize;
  onExportPdf?: () => void;
}

const gestureInstructions = {
  write: "Page touch is locked. Hold a shape, then drag to resize or rotate.",
  navigate: "Drag to pan. Pinch to zoom.",
  text: "Tap the page to type or select existing text to edit.",
  quarantine: "Lift your fingers to enable navigation.",
} as const;

const lockLabels = {
  write: "Touch locked · Navigate",
  navigate: "Touch enabled · Write",
  text: "Touch enabled · Write",
  quarantine: "Waiting for touch release…",
} as const;

function gestureMode(mode: Mode, waitingForTouch: boolean) {
  return waitingForTouch && mode === "write" ? "quarantine" : mode;
}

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
  return saved === "eraser" || saved === "highlighter" || saved === "shapes"
    ? saved
    : "pen";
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
  onAddPage,
  onRemovePage,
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
  const surface = useRef<InkSurface | null>(null);
  const past = useRef<Edit[]>([]);
  const future = useRef<Edit[]>([]);
  const latest = useRef(page);
  const localSnapshots = useRef(new WeakSet<NotebookPage>());
  const committedInk = useRef<InkLayer | null>(null);
  const [textColor, setTextColor] = useState<string>();
  const [tool, selectTool] = useState<Tool>(currentTool);
  const [toolbarCollapsed, setToolbarCollapsed] = useState(
    () => readPreference("notebook.editor.toolbar") === "collapsed",
  );

  const [inkSettings, setInkSettings] = useState(() =>
    readInkSettings(readPreference("notebook.editor.ink")),
  );

  const activeSettings = useRef(inkSettings);
  const [mode, selectMode] = useState<Mode>("write");
  const [waitingForTouch, setWaitingForTouch] = useState(false);
  const displayedMode = gestureMode(mode, waitingForTouch);
  const paper = page.pdfPageIndex === undefined ? pagePaper(page) : undefined;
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

  const textEditor = useInlineText(latest, commit);
  const finishDraft = textEditor.finish;
  const revealText = useCallback(
    (position: Position) => surface.current?.revealTextCaret(position),
    [],
  );

  const onChangeRef = useRef(onChange);

  useLayoutEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  useLayoutEffect(() => {
    function updatePalette() {
      const style = getComputedStyle(document.documentElement);
      const paperInk = backgroundImageUrl
        ? undefined
        : style.getPropertyValue("--paper-ink").trim();
      palette.current = { paperInk, accent: style.getPropertyValue("--accent").trim() };
      committedInk.current?.show(latest.current.strokes, paperInk);
      setTextColor(paperInk);
    }
    updatePalette();
    const observer = new MutationObserver(updatePalette);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme"],
    });
    return () => observer.disconnect();
  }, [backgroundImageUrl]);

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
      finishDraft(true);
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
      inkColor: (tool) =>
        tool === "shapes"
          ? activeSettings.current.shapeColor
          : activeSettings.current.penColor,
      penWidth: () => activeSettings.current.penWidth,
      eraserRadius: () => activeSettings.current.eraserWidth / 2,
      shape: () => activeSettings.current.shape,
      smoothing: () => activeSettings.current.smoothing,
      eraserMode: () => activeSettings.current.eraserMode,
      previewErase: (points, radius) =>
        committedInk.current?.previewErase(points, radius),
      endErasePreview: () => committedInk.current?.endErasePreview(),
      resolutionChanged: (resolution) => {
        if (ink.current) {
          const context = prepareCanvas(ink.current, resolution, pageSize);
          const layer = new InkLayer(context, pageSize);
          committedInk.current = layer;
          layer.show(latest.current.strokes, palette.current.paperInk);
        }
      },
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
      stage.current,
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
      committedInk.current = null;
    };
  }, [pageSize, finishDraft]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: Toolbar changes can move or resize the stage.
  useLayoutEffect(() => {
    // Measure before the next ResizeObserver notification.
    surface.current?.refreshLayout();
  }, [mode, tool, toolbarCollapsed]);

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
    finishDraft(true);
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

  function correctShape() {
    surface.current?.interrupt();
    const edit = reshapeStroke(latest.current.strokes.at(-1));
    if (edit) {
      setMessage("");
      commit.current(edit);
    } else {
      setMessage(
        "No shape found in the last stroke. Draw its outline in one pen stroke.",
      );
    }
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

  function exitText(accept: boolean) {
    finishDraft(accept);
    changeMode("write");
  }

  function changePaper(after: PaperStyle) {
    finishDraft(true);
    surface.current?.interrupt();
    commit.current({ kind: "paper", before: latest.current.paper, after });
  }

  function managePage(action: ((page: NotebookPage) => void) | undefined) {
    finishDraft(true);
    surface.current?.interrupt();
    action?.(latest.current);
  }

  function pageActions() {
    return {
      ...(onAddPage && { onAddPage: () => managePage(onAddPage) }),
      ...(onRemovePage && {
        onRemovePage: (id: string) => managePage((current) => onRemovePage(id, current)),
      }),
    };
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
      data-tool={tool}
      data-toolbar-collapsed={toolbarCollapsed}
    >
      <EditorHeader
        pageTitle={page.title}
        documentTitle={documentTitle}
        saveStatus={saveStatus}
        editingText={Boolean(textEditor.draft)}
        onClose={() => {
          finishDraft(true);
          onClose();
        }}
        onCorrectShape={correctShape}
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

      <ToolbarDisclosure
        activeTool={mode === "text" ? "keyboard" : tool}
        collapsed={toolbarCollapsed}
        onToggle={() => {
          setToolbarCollapsed(!toolbarCollapsed);
          setPreference(
            "notebook.editor.toolbar",
            toolbarCollapsed ? "expanded" : "collapsed",
          );
        }}
      >
        <fieldset className="nb-tools" aria-label="Writing tools">
          {(["pen", "highlighter", "eraser", "shapes"] as const).map((value) => (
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
          <button
            type="button"
            aria-pressed={mode === "text"}
            onClick={() => changeMode("text")}
          >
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
        <PaperStylePicker paper={paper} onChange={changePaper} />
        {mode === "text" ? (
          <TextActions onExit={exitText} />
        ) : (
          <InkControls
            tool={tool}
            settings={inkSettings}
            onChange={(settings) => {
              activeSettings.current = settings;
              setInkSettings(settings);
              setPreference("notebook.editor.ink", JSON.stringify(settings));
            }}
          />
        )}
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
      </ToolbarDisclosure>

      <div className="nb-workspace">
        {pages && onSelectPage && (
          <PageList
            pages={pages}
            selected={page.id}
            open={showPages}
            canAddPage={pages.length < maximumNotebookPages}
            {...pageActions()}
            onSelectPage={(id) => {
              finishDraft(true);
              onSelectPage(id);
            }}
            onClose={() => setShowPages(false)}
          />
        )}
        <div className="nb-writing-area">
          <p className="nb-gesture">{gestureInstructions[displayedMode]}</p>
          <div className="nb-stage" ref={stage} data-testid="editor-stage">
            <div
              className="nb-paper"
              data-paper={paper}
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
              <InlinePageText
                texts={page.texts}
                size={pageSize}
                color={textColor}
                ruled={paper !== undefined}
                editor={textEditor}
                enabled={mode === "text"}
                onExit={exitText}
                onReveal={revealText}
              />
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
            <dt>Last shape hold</dt>
            <dd>{stats.lastShapeHold}</dd>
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
