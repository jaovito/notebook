import type { PaperStyle } from "@notebook/document-model";
import { renderedStroke } from "@notebook/document-model/render";
import type { InkStroke, NotebookPage, TextBlock } from "@shared/notebook";
import type { Position } from "./geometry";
import { type EraserMode, eraserPath, eraserRadius, eraseStroke } from "./partial-eraser";

import { recognizeShape, shapePoints } from "./shapes";

export { type EraserMode, eraserRadius } from "./partial-eraser";

interface Indexed<T> {
  index: number;
  value: T;
}

interface ErasedStroke extends Indexed<InkStroke> {
  remaining: InkStroke | null;
}

export type Edit =
  | { kind: "draw"; stroke: InkStroke }
  | { kind: "reshape"; before: InkStroke; after: InkStroke }
  | { kind: "erase"; strokes: ErasedStroke[] }
  | { kind: "paper"; before: PaperStyle | undefined; after: PaperStyle }
  | { kind: "text"; block: TextBlock; previous?: Indexed<TextBlock> };

export function applyEdit(page: NotebookPage, edit: Edit, reverse = false): NotebookPage {
  if (edit.kind === "paper") {
    return { ...page, paper: reverse ? edit.before : edit.after };
  }

  if (edit.kind === "draw") {
    const strokes = page.strokes.filter((stroke) => stroke.id !== edit.stroke.id);
    return { ...page, strokes: reverse ? strokes : [...strokes, edit.stroke] };
  }
  if (edit.kind === "reshape") {
    const replacement = reverse ? edit.before : edit.after;
    return {
      ...page,
      strokes: page.strokes.map((stroke) =>
        stroke.id === replacement.id ? replacement : stroke,
      ),
    };
  }
  if (edit.kind === "text") {
    return { ...page, texts: applyTextEdit(page.texts, edit, reverse) };
  }

  return { ...page, strokes: applyErasure(page.strokes, edit.strokes, reverse) };
}

function applyTextEdit(
  current: TextBlock[],
  edit: Extract<Edit, { kind: "text" }>,
  reverse: boolean,
) {
  const index = current.findIndex((block) => block.id === edit.block.id);
  const texts = current.filter((block) => block.id !== edit.block.id);
  const block = reverse ? edit.previous?.value : edit.block;
  if (block?.text) {
    texts.splice(index < 0 ? (edit.previous?.index ?? texts.length) : index, 0, block);
  }
  return texts;
}

function applyErasure(current: InkStroke[], erased: ErasedStroke[], reverse: boolean) {
  const replacements = new Map(
    erased.map(({ value, remaining }) => [value.id, remaining]),
  );
  if (!reverse) {
    const strokes: InkStroke[] = [];
    for (const stroke of current) {
      const replacement = replacements.get(stroke.id);
      if (replacement !== null) {
        strokes.push(replacement ?? stroke);
      }
    }
    return strokes;
  }
  const strokes = current.filter((stroke) => !replacements.has(stroke.id));
  for (const { index, value } of erased) {
    strokes.splice(index, 0, value);
  }
  return strokes;
}

export function reshapeStroke(stroke: InkStroke | undefined): Edit | undefined {
  if (stroke?.tool !== "pen" || stroke.erasures?.length) {
    return;
  }
  const shape =
    recognizeShape(stroke.points) ?? recognizeShape(renderedStroke(stroke).points);
  if (!shape) {
    return;
  }
  return {
    kind: "reshape",
    before: stroke,
    after: { ...stroke, smoothing: undefined, points: shapePoints(shape, shape.tip) },
  };
}

export function eraseAt(
  strokes: readonly InkStroke[],
  points: readonly Position[],
  mode: EraserMode = "stroke",
  radius = eraserRadius,
): Edit | undefined {
  const path = eraserPath(points);
  if (!path) {
    return;
  }
  const removed: ErasedStroke[] = [];
  for (const [index, value] of strokes.entries()) {
    const remaining = eraseStroke(value, path, mode, radius);
    if (remaining !== undefined) {
      removed.push({ index, value, remaining });
    }
  }
  if (removed.length) {
    return { kind: "erase", strokes: removed };
  }
}
