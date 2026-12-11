import { fileURLToPath } from "node:url";
import { createCanvas, GlobalFonts } from "@napi-rs/canvas";
import { type NotebookPage, pagePaper } from "@notebook/document-model";
import {
  paintAnnotations,
  paintPaper,
  regularPage,
} from "@notebook/document-model/render";
import { renderPdfPage } from "./pdf.adapter";

const font = fileURLToPath(
  import.meta.resolve("pdfjs-dist/standard_fonts/LiberationSans-Regular.ttf"),
);
GlobalFonts.registerFromPath(font, "Notebook Sans");

export async function renderPreview(
  page: NotebookPage,
  asset: Uint8Array<ArrayBuffer> | null,
) {
  if (page.pdfPageIndex !== undefined && !asset) {
    throw new Error("Missing PDF source.");
  }
  const background =
    asset && page.pdfPageIndex !== undefined
      ? await renderPdfPage(asset, page.pdfPageIndex)
      : null;

  const size = background?.size ?? regularPage;
  const canvas = background?.canvas ?? createCanvas(size.width * 2, size.height * 2);
  const context = canvas.getContext("2d");
  context.scale(canvas.width / size.width, canvas.height / size.height);
  if (!background) {
    paintPaper(context, size, pagePaper(page));
  }

  paintAnnotations(context, page, size);
  return canvas.encode("png");
}
