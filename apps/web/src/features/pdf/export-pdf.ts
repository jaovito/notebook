import { alignStudyText, type PaperStyle, pagePaper } from "@notebook/document-model";
import {
  highlighterOpacity,
  type Matrix,
  maximumPdfPages,
  type PageSize,
  paintText,
  paperPattern,
  paperPatternColor,
  regularPage,
  renderedStroke,
  strokeWidthAt,
} from "@notebook/document-model/render";
import type { InkStroke, NotebookPage } from "@shared/notebook";
import {
  concatTransformationMatrix,
  LineCapStyle,
  LineJoinStyle,
  lineTo,
  moveTo,
  PDFDocument,
  type PDFPage,
  popGraphicsState,
  pushGraphicsState,
  rgb,
  setGraphicsState,
  setLineCap,
  setLineJoin,
  setLineWidth,
  setStrokingRgbColor,
  stroke,
} from "pdf-lib";
import { clipErasedInk } from "./ink-clip";
import { loadPdf, type PdfSession } from "./load-pdf";

function strokeColor(color: string) {
  const value = color.slice(1);
  const expanded =
    value.length < 5 ? [...value].map((digit) => digit + digit).join("") : value;
  if (!/^[a-f0-9]{6}([a-f0-9]{2})?$/i.test(expanded)) {
    throw new Error("This page contains an unsupported ink color.");
  }
  const channel = (offset: number) =>
    Number.parseInt(expanded.slice(offset, offset + 2), 16) / 255;

  const channels: [number, number, number] = [channel(0), channel(2), channel(4)];
  return { channels, alpha: expanded.length === 8 ? channel(6) : 1 };
}

async function drawSegments(target: PDFPage, mark: InkStroke, signal?: AbortSignal) {
  let previous = mark.points[0];
  const highlight = mark.tool === "highlighter";
  if (!previous) {
    return;
  }
  if (highlight) {
    target.pushOperators(setLineWidth(mark.width), moveTo(previous.x, previous.y));
  }
  let count = 0;
  for (const current of mark.points.slice(1)) {
    if (highlight) {
      target.pushOperators(lineTo(current.x, current.y));
    } else {
      target.pushOperators(
        setLineWidth((strokeWidthAt(mark, previous) + strokeWidthAt(mark, current)) / 2),
        moveTo(previous.x, previous.y),
        lineTo(current.x, current.y),
        stroke(),
      );
    }
    previous = current;
    if (++count % 2048 === 0) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      signal?.throwIfAborted();
    }
  }
  if (highlight) {
    target.pushOperators(stroke());
  }
}

async function drawVector(target: PDFPage, mark: InkStroke, signal?: AbortSignal) {
  const first = mark.points[0];
  if (!first) {
    return;
  }
  const { alpha, channels } = strokeColor(mark.color);
  const highlight = mark.tool === "highlighter";
  const opacity = highlight ? highlighterOpacity * alpha : alpha;
  target.pushOperators(
    pushGraphicsState(),
    setLineCap(LineCapStyle.Round),
    setLineJoin(LineJoinStyle.Round),
    setStrokingRgbColor(...channels),
  );

  if (mark.erasures?.length) {
    clipErasedInk(target, mark.erasures);
  }
  if (opacity < 1) {
    const state = target.node.newExtGState(
      "Ink",
      target.doc.context.obj({ Type: "ExtGState", CA: opacity }),
    );
    target.pushOperators(setGraphicsState(state));
  }
  const dot = mark.points.every((point) => point.x === first.x && point.y === first.y);
  if (!highlight || dot) {
    target.drawCircle({
      x: first.x,
      y: first.y,
      size: strokeWidthAt(mark, first) / 2,
      color: rgb(...channels),
      opacity,
    });
  }
  if (!dot) {
    await drawSegments(target, mark, signal);
  }

  target.pushOperators(popGraphicsState());
}

async function drawTextLayer(target: PDFPage, page: NotebookPage, size: PageSize) {
  if (!page.texts.length) {
    return;
  }
  await document.fonts.load('18px "Notebook Sans"');
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(size.width * 2);
  canvas.height = Math.ceil(size.height * 2);
  try {
    const context = canvas.getContext("2d");
    if (!context) {
      throw new Error("Text rendering is unavailable in this browser.");
    }
    context.setTransform(
      canvas.width / size.width,
      0,
      0,
      canvas.height / size.height,
      0,
      0,
    );
    paintText(
      context,
      alignStudyText(page).texts,
      size,
      undefined,
      page.pdfPageIndex === undefined,
    );
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/png"),
    );
    if (!blob) {
      throw new Error("The text layer could not be exported.");
    }
    const image = await target.doc.embedPng(await blob.arrayBuffer());
    target.drawImage(image, {
      x: 0,
      y: size.height,
      width: size.width,
      height: -size.height,
    });
  } finally {
    canvas.width = canvas.height = 0;
  }
}

function drawPaperPattern(page: PDFPage, paper: PaperStyle) {
  const color = rgb(...strokeColor(paperPatternColor(paper)).channels);
  for (const mark of paperPattern(regularPage, paper)) {
    if (mark.kind === "dot") {
      page.drawCircle({
        x: mark.x,
        y: regularPage.height - mark.y,
        size: mark.radius,
        color,
      });
    } else {
      page.drawRectangle({
        x: mark.x,
        y: regularPage.height - mark.y - mark.height,
        width: mark.width,
        height: mark.height,
        color,
      });
    }
  }
}

async function assemble(
  source: PDFDocument | undefined,
  session: PdfSession | undefined,
  pages: readonly NotebookPage[],
  signal?: AbortSignal,
) {
  const output = await PDFDocument.create();
  const indices = pages.flatMap((page) =>
    page.pdfPageIndex === undefined ? [] : [page.pdfPageIndex],
  );
  if (
    indices.some(
      (index) =>
        !Number.isInteger(index) || index < 0 || index >= (session?.pageCount ?? 0),
    )
  ) {
    throw new Error("The original PDF page could not be found.");
  }
  const copies = source ? await output.copyPages(source, indices) : [];
  let copied = 0;
  for (const page of pages) {
    signal?.throwIfAborted();
    let target: PDFPage;
    let size: PageSize = regularPage;
    let matrix: Matrix = [1, 0, 0, -1, 0, regularPage.height];
    if (page.pdfPageIndex !== undefined && session) {
      const copy = copies[copied++];
      if (!copy) {
        throw new Error("The original PDF is incomplete.");
      }
      target = output.addPage(copy);
      const layout = await session.layout(page.pdfPageIndex);
      size = layout;
      matrix = layout.matrix;
    } else {
      target = output.addPage([regularPage.width, regularPage.height]);
      drawPaperPattern(target, pagePaper(page));
    }

    target.pushOperators(pushGraphicsState(), concatTransformationMatrix(...matrix));
    for (const mark of page.strokes) {
      await drawVector(target, renderedStroke(mark), signal);
    }
    await drawTextLayer(target, page, size);
    target.pushOperators(popGraphicsState());
  }
  signal?.throwIfAborted();
  return output.save();
}

export async function exportAnnotated(
  bytes: Uint8Array | undefined,
  pages: readonly NotebookPage[],
  signal?: AbortSignal,
) {
  if (pages.length === 0 || pages.length > maximumPdfPages) {
    throw new Error(`Export between 1 and ${maximumPdfPages} pages at a time.`);
  }
  signal?.throwIfAborted();
  const session = bytes ? await loadPdf(bytes, signal) : undefined;

  try {
    const source = bytes
      ? await PDFDocument.load(bytes, { updateMetadata: false })
      : undefined;
    return await assemble(source, session, pages, signal);
  } finally {
    await session?.destroy();
  }
}
