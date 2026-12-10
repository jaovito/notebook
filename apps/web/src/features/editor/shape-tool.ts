import type { InkPoint } from "@shared/notebook";
import type { Position } from "./geometry";

export const shapeOptions = [
  "square",
  "rectangle",
  "arrow",
  "triangle",
  "circle",
] as const;
export type ShapeKind = (typeof shapeOptions)[number];

const boxOutline = [
  [0, 0],
  [1, 0],
  [1, 1],
  [0, 1],
  [0, 0],
] as const;

const outlines: Record<
  Exclude<ShapeKind, "arrow">,
  readonly (readonly [number, number])[]
> = {
  square: boxOutline,
  rectangle: boxOutline,
  triangle: [
    [0.5, 0],
    [1, 1],
    [0, 1],
    [0.5, 0],
  ],
  circle: Array.from({ length: 97 }, (_, index) => {
    const angle = (index * Math.PI) / 48;
    return [(1 + Math.cos(angle)) / 2, (1 + Math.sin(angle)) / 2] as const;
  }),
};

function arrowPoints(anchor: Position, end: Position, snap: boolean): Position[] {
  const dx = end.x - anchor.x;
  const dy = end.y - anchor.y;
  const distance = Math.hypot(dx, dy);
  const direction = Math.atan2(dy, dx);
  const step = Math.PI / 12;
  const angle = snap ? Math.round(direction / step) * step : direction;
  const tip = snap
    ? {
        x: anchor.x + distance * Math.cos(angle),
        y: anchor.y + distance * Math.sin(angle),
      }
    : end;

  const head = Math.min(24, distance * 0.35);

  const wing = (offset: number) => ({
    x: tip.x - head * Math.cos(angle + offset),
    y: tip.y - head * Math.sin(angle + offset),
  });

  // Retrace one wing so the shaft and both wings remain one editable ink mark.
  return [anchor, tip, wing(Math.PI / 6), tip, wing(-Math.PI / 6)];
}

export function placeShape(
  kind: ShapeKind,
  anchor: Position,
  tip: Position,
  constrain: boolean,
): InkPoint[] {
  if (kind === "arrow") {
    return arrowPoints(anchor, tip, constrain).map((point) => ({
      ...point,
      pressure: 0.5,
    }));
  }

  let width = tip.x - anchor.x;
  let height = tip.y - anchor.y;
  if (constrain || kind === "square" || kind === "circle") {
    const side = Math.max(Math.abs(width), Math.abs(height));
    width = width < 0 ? -side : side;
    height = height < 0 ? -side : side;
  }

  if (width === 0 || height === 0) {
    return [];
  }

  return outlines[kind].map(([x, y]) => ({
    x: anchor.x + width * x,
    y: anchor.y + height * y,
    pressure: 0.5,
  }));
}
