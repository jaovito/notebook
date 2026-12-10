import type { InkStroke } from "@notebook/document-model";

// The built-in pen has a stable document color across display themes and exports.
export const defaultPenColor = "#20222a";
export const defaultHighlighterColor = "#edb722";

export function displayStroke(stroke: InkStroke, paperInk?: string): InkStroke {
  return paperInk && stroke.tool === "pen" && stroke.color === defaultPenColor
    ? { ...stroke, color: paperInk }
    : stroke;
}
