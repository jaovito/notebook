import { type PageSize, regularPage } from "@notebook/document-model/render";

export interface Position {
  x: number;
  y: number;
}

export interface Size {
  width: number;
  height: number;
}

export interface View extends Position {
  scale: number;
  quarterTurns: number;
  paper?: PageSize;
}

export function bounded(value: number, minimum: number, maximum: number): number {
  return Math.max(minimum, Math.min(value, maximum));
}

function rotate(point: Position, turns: number, paper: PageSize): Position {
  switch (turns) {
    case 1:
      return { x: paper.height - point.y, y: point.x };
    case 2:
      return { x: paper.width - point.x, y: paper.height - point.y };
    case 3:
      return { x: point.y, y: paper.width - point.x };
    default:
      return point;
  }
}

export function toPage(point: Position, view: View): Position {
  const paper = view.paper ?? regularPage;
  const x = (point.x - view.x) / view.scale;
  const y = (point.y - view.y) / view.scale;
  switch (view.quarterTurns) {
    case 1:
      return { x: y, y: paper.height - x };
    case 2:
      return { x: paper.width - x, y: paper.height - y };
    case 3:
      return { x: paper.width - y, y: x };
    default:
      return { x, y };
  }
}

export function sheetTransform(view: View): string {
  const origin = rotate({ x: 0, y: 0 }, view.quarterTurns, view.paper ?? regularPage);
  return `translate(${view.x + origin.x * view.scale}px, ${view.y + origin.y * view.scale}px) scale(${view.scale}) rotate(${view.quarterTurns * 90}deg)`;
}

export function fitView(
  size: Size,
  quarterTurns = 0,
  paper: PageSize = regularPage,
): View {
  const width = quarterTurns % 2 ? paper.height : paper.width;
  const height = quarterTurns % 2 ? paper.width : paper.height;
  const scale = bounded((size.width - 40) / width, 0.12, 1);

  return {
    x: (size.width - width * scale) / 2,
    y: Math.max(20, (size.height - height * scale) / 2),
    scale,
    quarterTurns,
    paper,
  };
}

export function frameView(view: View, size: Size): View {
  const paper = view.paper ?? regularPage;
  const width = (view.quarterTurns % 2 ? paper.height : paper.width) * view.scale;
  const height = (view.quarterTurns % 2 ? paper.width : paper.height) * view.scale;

  return {
    ...view,
    x: bounded(
      view.x,
      Math.min(20, size.width - width - 20),
      Math.max(20, size.width - width - 20),
    ),
    y: bounded(
      view.y,
      Math.min(20, size.height - height - 20),
      Math.max(20, size.height - height - 20),
    ),
  };
}

export function zoomView(
  view: View,
  size: Size,
  from: Position,
  to: Position,
  factor: number,
): View {
  const scale = bounded(
    view.scale * factor,
    Math.min(0.3, fitView(size, view.quarterTurns, view.paper).scale),
    3,
  );

  const ratio = scale / view.scale;

  return frameView(
    {
      ...view,
      scale,
      x: to.x - (from.x - view.x) * ratio,
      y: to.y - (from.y - view.y) * ratio,
    },
    size,
  );
}

export function insidePage(point: Position, paper: PageSize = regularPage): boolean {
  return (
    point.x >= 0 && point.x <= paper.width && point.y >= 0 && point.y <= paper.height
  );
}

export function distanceToSegment(point: Position, a: Position, b: Position): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSquared = dx * dx + dy * dy;
  const ratio =
    lengthSquared === 0
      ? 0
      : bounded(((point.x - a.x) * dx + (point.y - a.y) * dy) / lengthSquared, 0, 1);
  return Math.hypot(point.x - (a.x + dx * ratio), point.y - (a.y + dy * ratio));
}

function orientation(a: Position, b: Position, c: Position) {
  return Math.sign((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x));
}

export function segmentsNear(
  a: Position,
  b: Position,
  c: Position,
  d: Position,
  radius: number,
): boolean {
  const crossing =
    orientation(a, b, c) * orientation(a, b, d) < 0 &&
    orientation(c, d, a) * orientation(c, d, b) < 0;
  return (
    crossing ||
    Math.min(
      distanceToSegment(a, c, d),
      distanceToSegment(b, c, d),
      distanceToSegment(c, a, b),
      distanceToSegment(d, a, b),
    ) <= radius
  );
}
