import type { NotebookPage } from "@shared/notebook";
import type { PdfSession } from "./load-pdf";

export type { PdfSession, RenderedPage } from "./load-pdf";

export async function loadPdf(
  bytes: Uint8Array,
  signal?: AbortSignal,
): Promise<PdfSession> {
  const reader = await import("./load-pdf");
  return reader.loadPdf(bytes, signal);
}

export async function exportAnnotated(
  bytes: Uint8Array | undefined,
  pages: readonly NotebookPage[],
  signal?: AbortSignal,
): Promise<Uint8Array<ArrayBuffer>> {
  const exporter = await import("./export-pdf");
  const data = await exporter.exportAnnotated(bytes, pages, signal);
  return new Uint8Array(data);
}
