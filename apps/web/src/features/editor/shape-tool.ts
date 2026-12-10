import type { InkPoint } from "@shared/notebook";
import type { Position } from "./geometry";

export const shapeOptions = ["square", "arrow", "triangle", "circle"] as const;
export type ShapeKind = (typeof shapeOptions)[number];

const corner = Math.SQRT1_2;
const outlines: Record<ShapeKind, readonly (readonly [number, number])[]> = {
  square: [
    [-corner, -corner],
    [corner, -corner],
    [corner, corner],
    [-corner, corner],
    [-corner, -corner],
  ],
  arrow: [
    [-1, -0.16],
    [0.22, -0.16],
    [0.22, -0.48],
    [1, 0],
    [0.22, 0.48],
    [0.22, 0.16],
    [-1, 0.16],
    [-1, -0.16],
  ],
  triangle: [
    [1, 0],
    [-0.5, Math.sqrt(3) / 2],
    [-0.5, -Math.sqrt(3) / 2],
    [1, 0],
  ],
  circle: Array.from({ length: 97 }, (_, index) => {
    const angle = (index * Math.PI) / 48;
    return [Math.cos(angle), Math.sin(angle)] as const;
  }),
};

export function placeShape(kind: ShapeKind, center: Position, tip: Position): InkPoint[] {
  const dx = tip.x - center.x;
  const dy = tip.y - center.y;
  return outlines[kind].map(([x, y]) => ({
    x: center.x + dx * x - dy * y,
    y: center.y + dy * x + dx * y,
    pressure: 0.5,
  }));
}
