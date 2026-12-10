import type { InkStroke, NotebookPage, TextBlock } from "@shared/notebook";
import { type Position, segmentsNear } from "./geometry";

interface Indexed<T> {
  index: number;
  value: T;
}

export type Edit =
  | { kind: "draw"; stroke: InkStroke }
  | { kind: "erase"; strokes: Indexed<InkStroke>[] }
  | { kind: "text"; block: TextBlock };

export function applyEdit(page: NotebookPage, edit: Edit, reverse = false): NotebookPage {
  if (edit.kind === "draw") {
    const strokes = page.strokes.filter((stroke) => stroke.id !== edit.stroke.id);
    return { ...page, strokes: reverse ? strokes : [...strokes, edit.stroke] };
  }
  if (edit.kind === "text") {
    const texts = page.texts.filter((block) => block.id !== edit.block.id);
    return { ...page, texts: reverse ? texts : [...texts, edit.block] };
  }

  const erased = new Set(edit.strokes.map(({ value }) => value.id));
  const strokes = page.strokes.filter((stroke) => !erased.has(stroke.id));
  if (reverse) {
    for (const { index, value } of edit.strokes) {
      strokes.splice(index, 0, value);
    }
  }
  return { ...page, strokes };
}

function touchesStroke(path: Position[], stroke: InkStroke): boolean {
  const tolerance = 9 + stroke.width / 2;
  return stroke.points.some((current, index) => {
    const previous = stroke.points[index - 1] ?? current;
    return path.some((tip, i) =>
      segmentsNear(previous, current, path[i - 1] ?? tip, tip, tolerance),
    );
  });
}

export function eraseAt(strokes: InkStroke[], points: Position[]): Edit | undefined {
  const removed: Indexed<InkStroke>[] = [];
  for (const [index, value] of strokes.entries()) {
    if (touchesStroke(points, value)) {
      removed.push({ index, value });
    }
  }
  if (removed.length) {
    return { kind: "erase", strokes: removed };
  }
}
