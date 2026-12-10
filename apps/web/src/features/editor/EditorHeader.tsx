import { Icon } from "./Icon";

interface Panel {
  open: boolean;
  toggle: () => void;
}

interface Props {
  pageTitle: string;
  documentTitle: string | undefined;
  saveStatus: string;
  editingText: boolean;
  onClose: () => void;
  onCorrectShape: () => void;
  onExportPng: () => void;
  onExportPdf: (() => void) | undefined;
  pages: Panel | undefined;
  inspector: Panel | undefined;
  diagnostics: Panel;
}

export function EditorHeader({
  pageTitle,
  documentTitle,
  saveStatus,
  editingText,
  onClose,
  onCorrectShape,
  onExportPng,
  onExportPdf,
  pages,
  inspector,
  diagnostics,
}: Props) {
  const status = editingText ? "Editing text…" : saveStatus;
  return (
    <header className="nb-editor-header">
      <button type="button" className="nb-back" onClick={onClose}>
        <Icon name="back" />
        Library
      </button>
      {pages && (
        <button
          type="button"
          aria-label="Document pages"
          aria-controls="nb-pages"
          aria-expanded={pages.open}
          onClick={pages.toggle}
        >
          <Icon name="pages" />
        </button>
      )}
      <div className="nb-title">
        <h1>{documentTitle ?? pageTitle}</h1>
        {documentTitle && <h2>{pageTitle}</h2>}
      </div>
      <span className="nb-status" role="status" data-state={status}>
        {status}
      </span>
      {inspector && (
        <button
          type="button"
          aria-label="Revisions and MCP"
          aria-controls="nb-inspector"
          aria-expanded={inspector.open}
          onClick={inspector.toggle}
        >
          <Icon name="inspector" />
        </button>
      )}
      <button type="button" title="Correct the last pen stroke" onClick={onCorrectShape}>
        Correct shape
      </button>
      {onExportPdf && (
        <button type="button" onClick={onExportPdf}>
          Export PDF
        </button>
      )}
      <button
        type="button"
        aria-label="Download PNG"
        title="Download PNG"
        onClick={onExportPng}
      >
        <Icon name="export" />
        <span className="nb-desktop">Export PNG</span>
      </button>
      <button
        type="button"
        title="Input diagnostics"
        aria-label="Input diagnostics"
        aria-expanded={diagnostics.open}
        onClick={diagnostics.toggle}
      >
        <Icon name="pulse" />
      </button>
    </header>
  );
}
