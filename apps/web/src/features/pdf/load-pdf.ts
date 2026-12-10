import { requireStaticPdf } from "@notebook/document-model/pdf-policy";
import type { PageSize } from "@notebook/document-model/render";
import {
  maximumPdfBytes,
  type PdfLayout,
  pageLayout,
} from "@notebook/document-model/render";
import {
  GlobalWorkerOptions,
  getDocument,
  type PDFDocumentProxy,
  type RenderTask,
} from "pdfjs-dist/legacy/build/pdf.mjs";
import workerUrl from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";

GlobalWorkerOptions.workerSrc = workerUrl;

export interface RenderedPage {
  url: string;
  size: PageSize;
  dispose: () => void;
}

export interface PdfSession {
  pageCount: number;
  renderPage: (index: number, signal?: AbortSignal) => Promise<RenderedPage>;
  layout: (index: number) => Promise<PdfLayout>;
  destroy: () => Promise<void>;
}

function aborted(): DOMException {
  return new DOMException("The page request was cancelled.", "AbortError");
}

async function canvasPng(canvas: HTMLCanvasElement) {
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, "image/png"),
  );
  if (!blob) {
    throw new Error("The browser could not render this PDF page.");
  }
  return blob;
}

class LocalPdfSession implements PdfSession {
  private closed = false;
  private pending: RenderTask | undefined;
  private generation = 0;
  private readonly urls = new Set<string>();
  readonly pageCount: number;

  constructor(
    private readonly doc: PDFDocumentProxy,
    private readonly dispose: () => Promise<void>,
  ) {
    this.pageCount = doc.numPages;
  }

  private getPage(index: number) {
    if (this.closed || !Number.isInteger(index) || index < 0 || index >= this.pageCount) {
      throw new Error("This PDF page is unavailable.");
    }
    return this.doc.getPage(index + 1);
  }

  async layout(index: number) {
    const page = await this.getPage(index);
    return pageLayout(page.getViewport({ scale: 1 }));
  }

  async renderPage(index: number, signal?: AbortSignal): Promise<RenderedPage> {
    signal?.throwIfAborted();
    const generation = ++this.generation;
    this.pending?.cancel();
    const page = await this.getPage(index);
    if (generation !== this.generation || this.closed || signal?.aborted) {
      throw aborted();
    }
    const natural = page.getViewport({ scale: 1 });
    const { width, height } = pageLayout(natural);
    const viewport = page.getViewport({ scale: (2 * width) / natural.width });
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.ceil(viewport.width));
    canvas.height = Math.max(1, Math.ceil(viewport.height));
    const task = page.render({ canvas, viewport, background: "#ffffff" });
    this.pending = task;
    const cancel = () => task.cancel();
    signal?.addEventListener("abort", cancel, { once: true });

    try {
      await task.promise;
      const blob = await canvasPng(canvas);
      if (generation !== this.generation || this.closed || signal?.aborted) {
        throw aborted();
      }
      const url = URL.createObjectURL(blob);
      this.urls.add(url);

      return {
        url,
        size: { width, height },
        dispose: () => {
          if (this.urls.delete(url)) {
            URL.revokeObjectURL(url);
          }
        },
      };
    } finally {
      signal?.removeEventListener("abort", cancel);
      canvas.width = canvas.height = 0;
      page.cleanup();
      if (this.pending === task) {
        this.pending = undefined;
      }
    }
  }

  async destroy() {
    this.closed = true;
    this.pending?.cancel();
    for (const url of this.urls) {
      URL.revokeObjectURL(url);
    }
    this.urls.clear();
    await this.dispose();
  }
}

export async function loadPdf(
  bytes: Uint8Array,
  signal?: AbortSignal,
): Promise<PdfSession> {
  signal?.throwIfAborted();
  if (bytes.byteLength === 0 || bytes.byteLength > maximumPdfBytes) {
    throw new Error("Choose a PDF between 1 byte and 50 MiB.");
  }
  const base = new URL("/pdf-assets/", location.origin);
  const task = getDocument({
    data: bytes.slice(),
    cMapUrl: new URL("cmaps/", base).href,
    cMapPacked: true,
    standardFontDataUrl: new URL("standard_fonts/", base).href,
    wasmUrl: new URL("wasm/", base).href,
    iccUrl: new URL("iccs/", base).href,
    enableXfa: false,
    stopAtErrors: true,
    maxImageSize: 16_777_216,
    canvasMaxAreaInBytes: 32 * 1024 * 1024,
  });

  const stop = () => {
    void task.destroy();
  };
  signal?.addEventListener("abort", stop, { once: true });
  try {
    const doc = await task.promise;
    await requireStaticPdf(doc);
    signal?.throwIfAborted();
    return new LocalPdfSession(doc, () => task.destroy());
  } catch (error) {
    await task.destroy();
    signal?.throwIfAborted();
    if (error instanceof Error && error.name === "PasswordException") {
      throw new Error("Password-protected PDFs cannot be imported.");
    }
    throw error;
  } finally {
    signal?.removeEventListener("abort", stop);
  }
}
