import {
  alignStudyText,
  type InkPoint,
  type InkStroke,
  type NotebookPage,
  type PaperStyle,
  type TextBlock,
} from "./index";

export interface PaintContext {
  fillStyle: unknown;
  strokeStyle: unknown;
  lineCap: "butt" | "round" | "square";
  lineJoin: "miter" | "bevel" | "round";
  lineWidth: number;
  globalAlpha: number;
  font: string;
  textBaseline: "top" | "bottom" | "middle" | "alphabetic" | "hanging" | "ideographic";
  save(): void;
  restore(): void;
  beginPath(): void;
  closePath(): void;
  rect(x: number, y: number, width: number, height: number): void;
  clip(fillRule: "evenodd"): void;
  arc(x: number, y: number, radius: number, start: number, end: number): void;
  fill(): void;
  fillRect(x: number, y: number, w: number, h: number): void;
  stroke(): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  measureText(text: string): { width: number };
  fillText(text: string, x: number, y: number): void;
}

export interface PageSize {
  width: number;
  height: number;
}
export const regularPage: PageSize = { width: 768, height: 1024 };
export const ruledLineHeight = 32;
export const textLineHeight = 26;
export const defaultTextColor = "#1d1d1f";
export const highlighterOpacity = 0.42;
// The document accepts coordinates within ±16384, plus the nib or eraser radius.
export const inkClipExtent = 32768;

type ErasePoint = Pick<InkPoint, "x" | "y">;
export function forEachEraseSegment(
  erasures: NonNullable<InkStroke["erasures"]>,
  visit: (a: ErasePoint, b: ErasePoint, radius: number) => void,
) {
  for (const path of erasures) {
    const first = path.points[0];
    if (!first) {
      continue;
    }
    let previous = first;
    for (const point of path.points) {
      if (point.x !== previous.x || point.y !== previous.y) {
        visit(previous, point, path.radius);
        previous = point;
      }
    }
    if (previous === first) {
      visit(first, first, path.radius);
    }
  }
}

function traceCapsule(
  context: PaintContext,
  a: ErasePoint,
  b: ErasePoint,
  radius: number,
) {
  if (a.x === b.x && a.y === b.y) {
    context.moveTo(a.x + radius, a.y);
    context.arc(a.x, a.y, radius, 0, 2 * Math.PI);
  } else {
    const angle = Math.atan2(b.y - a.y, b.x - a.x) - Math.PI / 2;
    context.moveTo(a.x + Math.cos(angle) * radius, a.y + Math.sin(angle) * radius);
    context.arc(b.x, b.y, radius, angle, angle + Math.PI);
    context.arc(a.x, a.y, radius, angle + Math.PI, angle + 2 * Math.PI);
  }

  context.closePath();
}

function clipErasures(
  context: PaintContext,
  erasures: NonNullable<InkStroke["erasures"]>,
) {
  forEachEraseSegment(erasures, (a, b, radius) => {
    context.beginPath();
    context.rect(-inkClipExtent, -inkClipExtent, 2 * inkClipExtent, 2 * inkClipExtent);
    traceCapsule(context, a, b, radius);
    context.clip("evenodd");
  });
}

// A spatial filter gives densely sampled, slow movements more stabilization.
// Its offset from the Pencil is bounded by the radius even after a long or fast move.
export function smoothInkPoint(
  previous: InkPoint | undefined,
  sample: InkPoint,
  amount: number,
): InkPoint {
  if (!previous || amount === 0) {
    return sample;
  }
  const dx = sample.x - previous.x;
  const dy = sample.y - previous.y;
  const distance = Math.hypot(dx, dy);
  const gain = Math.max(0.15, distance / (distance + 6 * amount));
  return { ...sample, x: previous.x + dx * gain, y: previous.y + dy * gain };
}

// Keep the source samples intact for subsequent edits. Legacy ink has no filter.
export function renderedStroke(stroke: InkStroke): InkStroke {
  const amount = stroke.smoothing?.amount;
  if (!amount) {
    return stroke;
  }
  const points: InkPoint[] = [];
  for (const sample of stroke.points) {
    points.push(smoothInkPoint(points.at(-1), sample, amount));
  }
  const end = stroke.points.at(-1);
  if (end) {
    points[points.length - 1] = end;
  }
  return { ...stroke, smoothing: undefined, points };
}

export function strokeWidthAt(stroke: InkStroke, point: InkPoint): number {
  return stroke.tool === "highlighter"
    ? stroke.width
    : stroke.width * (0.45 + 1.1 * Math.max(0, Math.min(point.pressure, 1)));
}

export const pageTextFont = '18px "Notebook Sans", Arial, sans-serif';

export function textWidth(block: TextBlock, size: PageSize) {
  return Math.max(1, size.width - block.x - 24);
}

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

export function wrapParagraph(
  context: Pick<PaintContext, "measureText">,
  paragraph: string,
  width: number,
): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of paragraph.match(/\S+[^\S\n]*|[^\S\n]+/gu) ?? []) {
    if (line && context.measureText((line + word).trimEnd()).width > width) {
      lines.push(line);
      line = "";
    }
    if (context.measureText(word.trimEnd()).width <= width) {
      line += word;
      continue;
    }
    for (const { segment } of graphemes.segment(word)) {
      if (line && context.measureText(line + segment).width > width) {
        lines.push(line);
        line = "";
      }
      line += segment;
    }
  }
  lines.push(line);
  return lines;
}

export function textLines(context: PaintContext, block: TextBlock, size: PageSize) {
  const width = textWidth(block, size);
  return block.text
    .split("\n")
    .flatMap((paragraph) => wrapParagraph(context, paragraph, width));
}

export function pageTextTop(y: number, ruled: boolean): number {
  return ruled ? Math.floor(y / ruledLineHeight) * ruledLineHeight : y;
}

export function paintText(
  context: PaintContext,
  texts: readonly TextBlock[],
  size: PageSize,
  color = defaultTextColor,
  ruled = false,
): void {
  context.fillStyle = color;
  context.font = pageTextFont;
  context.textBaseline = ruled ? "middle" : "top";
  const lineHeight = ruled ? ruledLineHeight : textLineHeight;
  for (const block of texts) {
    const firstLine = pageTextTop(block.y, ruled) + (ruled ? lineHeight / 2 : 0);
    for (const [line, value] of textLines(context, block, size).entries()) {
      context.fillText(value, block.x, firstLine + line * lineHeight);
    }
  }
}

export function paintInk(context: PaintContext, stroke: InkStroke, start = 0): void {
  const first = stroke.points[0];
  if (!first) {
    return;
  }
  context.strokeStyle = stroke.color;
  context.fillStyle = stroke.color;
  context.lineJoin = "round";
  context.lineCap = "round";
  if (start === 0) {
    context.beginPath();
    context.arc(first.x, first.y, strokeWidthAt(stroke, first) / 2, 0, Math.PI * 2);
    context.fill();
  }
  for (let index = Math.max(1, start); index < stroke.points.length; index++) {
    const a = stroke.points[index - 1];
    const b = stroke.points[index];
    if (a && b) {
      context.lineWidth = (strokeWidthAt(stroke, a) + strokeWidthAt(stroke, b)) / 2;
      context.beginPath();
      context.moveTo(a.x, a.y);
      context.lineTo(b.x, b.y);
      context.stroke();
    }
  }
}

export function paintHighlight(
  context: PaintContext,
  stroke: InkStroke,
  start = 0,
  opacity = highlighterOpacity,
) {
  const first = stroke.points[0];
  if (!first || start >= stroke.points.length) {
    return;
  }

  context.save();
  context.globalAlpha = opacity;
  context.fillStyle = stroke.color;
  context.beginPath();
  const radius = stroke.width / 2;
  // Fill the union of the round segments once. A translucent native stroke can
  // accumulate opacity at joins on some canvas backends.
  if (start === 0) {
    traceCapsule(context, first, first, radius);
  }
  for (let index = Math.max(1, start); index < stroke.points.length; index++) {
    const previous = stroke.points[index - 1];
    const point = stroke.points[index];
    if (previous && point && (previous.x !== point.x || previous.y !== point.y)) {
      traceCapsule(context, previous, point, radius);
    }
  }
  context.fill();
  context.restore();
}

export function paintStroke(context: PaintContext, stroke: InkStroke) {
  const rendered = renderedStroke(stroke);
  if (stroke.erasures?.length) {
    context.save();
    clipErasures(context, stroke.erasures);
  }
  if (rendered.tool === "highlighter") {
    paintHighlight(context, rendered);
  } else {
    paintInk(context, rendered);
  }
  if (stroke.erasures?.length) {
    context.restore();
  }
}

export function paintAnnotations(
  context: PaintContext,
  page: NotebookPage,
  size: PageSize,
  textColor?: string,
): void {
  for (const stroke of page.strokes) {
    paintStroke(context, stroke);
  }

  paintText(
    context,
    alignStudyText(page).texts,
    size,
    textColor,
    page.pdfPageIndex === undefined,
  );
}

type PaperMark =
  | { kind: "line"; x: number; y: number; width: number; height: number }
  | { kind: "dot"; x: number; y: number; radius: number };

const gridSpacing = 28;
const dotSpacing = 24;
const dotRadius = 1.15;

export function paperPatternColor(paper: PaperStyle): string {
  return paper === "dotted" ? "#86868b" : "#dce4ed";
}

export function* paperPattern(size: PageSize, paper: PaperStyle): Generator<PaperMark> {
  switch (paper) {
    case "ruled":
      for (let y = 2 * ruledLineHeight; y < size.height; y += ruledLineHeight) {
        yield { kind: "line", x: 32, y, width: size.width - 64, height: 1 };
      }
      break;
    case "grid":
      for (let x = 0; x < size.width; x += gridSpacing) {
        yield { kind: "line", x, y: 0, width: 1, height: size.height };
      }
      for (let y = 0; y < size.height; y += gridSpacing) {
        yield { kind: "line", x: 0, y, width: size.width, height: 1 };
      }
      break;
    case "dotted":
      for (let y = dotSpacing / 2; y < size.height; y += dotSpacing) {
        for (let x = dotSpacing / 2; x < size.width; x += dotSpacing) {
          yield { kind: "dot", x, y, radius: dotRadius };
        }
      }
      break;
    case "blank":
      break;
  }
}

export function paintPaper(context: PaintContext, size: PageSize, paper: PaperStyle) {
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, size.width, size.height);
  context.fillStyle = paperPatternColor(paper);
  for (const mark of paperPattern(size, paper)) {
    if (mark.kind === "dot") {
      context.beginPath();
      context.arc(mark.x, mark.y, mark.radius, 0, 2 * Math.PI);
      context.fill();
    } else {
      context.fillRect(mark.x, mark.y, mark.width, mark.height);
    }
  }
}

export const maximumPdfBytes = 50 * 1024 * 1024;
export const maximumPdfPages = 500;
export type Matrix = [number, number, number, number, number, number];

export interface PdfLayout {
  width: number;
  height: number;
  matrix: Matrix;
}

export function pageLayout(viewport: {
  width: number;
  height: number;
  transform: readonly number[];
}): PdfLayout {
  const { width, height, transform } = viewport;
  const fit = Math.min(regularPage.width / width, regularPage.height / height);
  if (!Number.isFinite(fit) || fit <= 0 || Math.min(width, height) * fit < 12) {
    throw new Error("This PDF has an unsupported page size.");
  }
  const [a, b, c, d, e, f] = transform;
  if (
    a === undefined ||
    b === undefined ||
    c === undefined ||
    d === undefined ||
    e === undefined ||
    f === undefined
  ) {
    throw new Error("The PDF page transform is incomplete.");
  }
  const determinant = a * d - b * c;
  if (
    !Number.isFinite(determinant) ||
    determinant === 0 ||
    !Number.isFinite(e) ||
    !Number.isFinite(f)
  ) {
    throw new Error("The PDF page transform is invalid.");
  }
  // The inverse takes top-left sheet coordinates into the original PDF's user space.
  return {
    width: width * fit,
    height: height * fit,
    matrix: [
      d / (determinant * fit),
      -b / (determinant * fit),
      -c / (determinant * fit),
      a / (determinant * fit),
      (c * f - d * e) / determinant,
      (b * e - a * f) / determinant,
    ],
  };
}
