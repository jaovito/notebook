import { fileURLToPath } from "node:url";
import { createCanvas } from "@napi-rs/canvas";
import { requireStaticPdf } from "@notebook/document-model/pdf-policy";
import { pageLayout } from "@notebook/document-model/render";
import {
  getDocument,
  type PDFDocumentProxy,
  type PDFPageProxy,
} from "pdfjs-dist/legacy/build/pdf.mjs";

const base = new URL("../..", import.meta.resolve("pdfjs-dist/legacy/build/pdf.mjs"));
const moduleRoot = new URL("./", base.href.endsWith("/") ? base : `${base.href}/`);

async function withPdf<T>(
  bytes: Uint8Array<ArrayBuffer>,
  inspect: (pdf: PDFDocumentProxy) => Promise<T>,
) {
  const task = getDocument({
    data: bytes.slice(),
    useSystemFonts: true,
    useWorkerFetch: false,
    maxImageSize: 16_000_000,
    canvasMaxAreaInBytes: 64 * 1024 * 1024,
    cMapUrl: fileURLToPath(new URL("cmaps/", moduleRoot)),
    cMapPacked: true,
    wasmUrl: fileURLToPath(new URL("wasm/", moduleRoot)),
    standardFontDataUrl: fileURLToPath(new URL("standard_fonts/", moduleRoot)),
    stopAtErrors: true,
    verbosity: 0,
  });

  try {
    return await inspect(await task.promise);
  } finally {
    await task.destroy();
  }
}

export function inspectPdf(bytes: Uint8Array<ArrayBuffer>) {
  return withPdf(bytes, async (pdf) => {
    await requireStaticPdf(pdf);
    return pdf.numPages;
  });
}

export function renderPdfPage(bytes: Uint8Array<ArrayBuffer>, index: number) {
  return withPdf(bytes, async (pdf) => {
    const page = await pdf.getPage(index + 1);
    const baseViewport = page.getViewport({ scale: 1 });
    const size = pageLayout(baseViewport);
    const scale = (2 * size.width) / baseViewport.width;
    const viewport = page.getViewport({ scale });
    const canvas = createCanvas(
      Math.max(1, Math.ceil(viewport.width)),
      Math.max(1, Math.ceil(viewport.height)),
    );
    // PDF.js' Node adapter uses this native Skia Canvas implementation.
    await page.render({
      canvas: canvas as unknown as Parameters<PDFPageProxy["render"]>[0]["canvas"],
      viewport,
    }).promise;
    return { canvas, size };
  });
}
