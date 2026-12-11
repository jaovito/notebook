import { pagePaper } from "@notebook/document-model";
import {
  type PageSize,
  paintAnnotations,
  paintPaper,
  regularPage,
} from "@notebook/document-model/render";
import type { NotebookPage } from "@shared/notebook";

export function inkResolution(size: PageSize, resolution: number) {
  // Bound the two full-page bitmaps together on iPad while retaining Retina detail.
  return Math.min(
    Math.max(1, resolution),
    4096 / Math.max(size.width, size.height),
    Math.sqrt((12 * 1024 * 1024) / (size.width * size.height)),
  );
}

export function prepareCanvas(
  canvas: HTMLCanvasElement,
  resolution: number,
  size: PageSize = regularPage,
): CanvasRenderingContext2D {
  const ratio = inkResolution(size, resolution);
  const width = Math.round(size.width * ratio);
  const height = Math.round(size.height * ratio);
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }

  const context = canvas.getContext("2d");
  if (!context) {
    throw new Error("A 2D canvas is required to open this page.");
  }
  context.setTransform(width / size.width, 0, 0, height / size.height, 0, 0);
  return context;
}

export async function exportPage(
  page: NotebookPage,
  background: HTMLImageElement | null,
  size: PageSize,
) {
  const canvas = document.createElement("canvas");
  const context = prepareCanvas(canvas, 2, size);
  if (background) {
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, size.width, size.height);
    await background.decode();
    context.drawImage(background, 0, 0, size.width, size.height);
  } else {
    paintPaper(context, size, pagePaper(page));
  }
  if (page.texts.length) {
    await document.fonts.load('18px "Notebook Sans"');
  }

  paintAnnotations(context, page, size);
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, "image/png"),
  );
  if (!blob) {
    throw new Error("The browser could not create a page preview.");
  }
  return blob;
}
