import { maximumPdfBytes } from "@notebook/document-model/render";
import { InvalidPdf } from "../errors/invalid-pdf.error";

export function requirePdfSize(bytes: Uint8Array) {
  if (bytes.byteLength < 1 || bytes.byteLength > maximumPdfBytes) {
    throw new InvalidPdf("Expected a PDF up to 50 MiB.");
  }
}

export function requirePdfHeader(bytes: Uint8Array) {
  requirePdfSize(bytes);
  if (new TextDecoder().decode(bytes.subarray(0, 5)) !== "%PDF-") {
    throw new InvalidPdf("Expected a PDF up to 50 MiB.");
  }
}

export function requirePageCount(pages: number) {
  if (pages < 1 || pages > 500) {
    throw new InvalidPdf("PDFs must contain 1 to 500 pages.");
  }
}
