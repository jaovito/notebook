import type { InkPoint } from "@shared/notebook";
import type { Position } from "./geometry";

export interface RecognizedShape {
  kind: "line" | "triangle" | "rectangle" | "square" | "ellipse" | "circle";
  center: Position;
  tip: Position;
  vertices: Position[];
  pressure: number;
}

const distance = (a: Position, b: Position) => Math.hypot(b.x - a.x, b.y - a.y);

// Give every part of the outline an equal vote, even when the Pencil pauses at a corner.
function samplePath(points: readonly Position[], length: number, closed: boolean) {
  const first = points[0];
  if (!first) {
    return [];
  }
  const count = 96;
  const samples = [first];
  let previous = first;
  let walked = 0;
  for (let i = 1; i <= points.length; i++) {
    const next = points[i] ?? (closed ? first : previous);
    const segment = distance(previous, next);
    while (
      samples.length < count &&
      (samples.length * length) / count <= walked + segment
    ) {
      const fraction = ((samples.length * length) / count - walked) / segment;
      samples.push({
        x: previous.x + (next.x - previous.x) * fraction,
        y: previous.y + (next.y - previous.y) * fraction,
      });
    }
    walked += segment;
    previous = next;
  }
  return samples;
}

function rotate(point: Position, angle: number): Position {
  return {
    x: point.x * Math.cos(angle) - point.y * Math.sin(angle),
    y: point.x * Math.sin(angle) + point.y * Math.cos(angle),
  };
}

function boundsAtAngle(points: readonly Position[], angle: number) {
  const local = points.map((p) => rotate(p, -angle));
  const xs = local.map((p) => p.x);
  const ys = local.map((p) => p.y);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  const width = Math.max(...xs) - x;
  const height = Math.max(...ys) - y;
  const halfWidth = width / 2;
  const halfHeight = height / 2;
  const middle = { x: x + halfWidth, y: y + halfHeight };
  return {
    angle,
    local,
    middle,
    center: rotate(middle, angle),
    halfWidth,
    halfHeight,
    area: width * height,
  };
}

type Box = ReturnType<typeof boundsAtAngle>;

function minimumBox(points: Position[]) {
  let best = boundsAtAngle(points, 0);
  for (let degrees = 2; degrees < 90; degrees += 2) {
    const candidate = boundsAtAngle(points, (degrees * Math.PI) / 180);
    if (candidate.area < best.area) {
      best = candidate;
    }
  }
  return best;
}

function segmentDistance(point: Position, a: Position, b: Position) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const t = Math.min(
    1,
    Math.max(0, ((point.x - a.x) * dx + (point.y - a.y) * dy) / (dx * dx + dy * dy || 1)),
  );
  return distance(point, { x: a.x + t * dx, y: a.y + t * dy });
}

function triangle(points: Position[], box: Box) {
  const farthestFrom = (p: Position) =>
    points.reduce((a, b) => (distance(a, p) > distance(b, p) ? a : b));

  const a = farthestFrom(box.center);
  const b = farthestFrom(a);
  const c = points.reduce((p, q) =>
    segmentDistance(p, a, b) > segmentDistance(q, a, b) ? p : q,
  );

  const error = points.reduce(
    (sum, p) =>
      sum +
      Math.min(
        segmentDistance(p, a, b),
        segmentDistance(p, b, c),
        segmentDistance(p, c, a),
      ),
    0,
  );
  if (error / points.length >= Math.min(box.halfWidth, box.halfHeight) * 0.15) {
    return;
  }
  return {
    kind: "triangle" as const,
    vertices: [a, b, c, a],
    center: { x: (a.x + b.x + c.x) / 3, y: (a.y + b.y + c.y) / 3 },
  };
}

function idealOutline(box: Box, elliptical: boolean, equalSides: boolean) {
  const radius = (box.halfWidth + box.halfHeight) / 2;
  const rx = equalSides ? radius : box.halfWidth;
  const ry = equalSides ? radius : box.halfHeight;
  const cardinal = Math.round(box.angle / (Math.PI / 2)) * (Math.PI / 2);
  const angle = Math.abs(box.angle - cardinal) < Math.PI / 18 ? cardinal : box.angle;
  const outline = elliptical
    ? Array.from({ length: 128 }, (_, i) => ({
        x: Math.cos((i * Math.PI) / 64),
        y: Math.sin((i * Math.PI) / 64),
      }))
    : [
        { x: -1, y: -1 },
        { x: 1, y: -1 },
        { x: 1, y: 1 },
        { x: -1, y: 1 },
      ];

  const first = outline[0];
  if (first) {
    outline.push(first);
  }
  return outline.map((point) => {
    const offset = rotate({ x: point.x * rx, y: point.y * ry }, angle);
    return { x: box.center.x + offset.x, y: box.center.y + offset.y };
  });
}

// Ignore short Pencil oscillations when measuring a closed outline's perimeter.
function measureOutline(points: readonly Position[], first: Position) {
  let minX = first.x;
  let maxX = first.x;
  let minY = first.y;
  let maxY = first.y;
  for (const point of points) {
    minX = Math.min(minX, point.x);
    maxX = Math.max(maxX, point.x);
    minY = Math.min(minY, point.y);
    maxY = Math.max(maxY, point.y);
  }

  const span = Math.min(maxX - minX, maxY - minY);
  const spacing = span * 0.04;

  // A pause at the join can add many samples around the outline's start.
  let end = points.length - 1;
  const closureRadius = span * 0.1;
  let tailLength = 0;
  if (distance(points[end] ?? first, first) <= closureRadius) {
    while (end > 1 && distance(points[end - 1] ?? first, first) <= closureRadius) {
      tailLength += distance(points[end] ?? first, points[end - 1] ?? first);
      end--;
    }
  }

  if (tailLength < closureRadius * 3) {
    end = points.length - 1;
  }
  const tip = points[end] ?? first;
  const outline = [first];
  let length = 0;
  let previous = first;
  for (const point of points.slice(1, end)) {
    const segment = distance(previous, point);
    if (segment >= spacing) {
      outline.push(point);
      length += segment;
      previous = point;
    }
  }

  outline.push(tip);
  return { outline, length: length + distance(previous, tip), gap: distance(tip, first) };
}

function fitLoop(points: Position[], length: number, minimumSpan: number) {
  const box = minimumBox(points);
  if (Math.min(box.halfWidth, box.halfHeight) < minimumSpan / 2) {
    return;
  }
  let signedArea = 0;
  let edgeError = 0;
  let ellipseError = 0;
  let previous = points.at(-1);
  if (!previous) {
    return;
  }
  for (const p of box.local) {
    const x = (p.x - box.middle.x) / box.halfWidth;
    const y = (p.y - box.middle.y) / box.halfHeight;
    edgeError += 1 - Math.max(Math.abs(x), Math.abs(y));
    ellipseError += Math.abs(Math.hypot(x, y) - 1);
  }
  for (const p of points) {
    signedArea += previous.x * p.y - p.x * previous.y;
    previous = p;
  }
  const fill = Math.abs(signedArea) / (2 * box.area);
  if (fill < 0.36 || fill > 1.04 || length > 4.8 * (box.halfWidth + box.halfHeight)) {
    return;
  }
  if (fill < 0.66) {
    return triangle(points, box);
  }
  const elliptical = ellipseError < edgeError;
  if (Math.min(edgeError, ellipseError) / points.length > 0.13) {
    return;
  }
  const equalSides =
    Math.min(box.halfWidth, box.halfHeight) / Math.max(box.halfWidth, box.halfHeight) >=
    0.83;

  const rounded = equalSides ? "circle" : "ellipse";
  const angular = equalSides ? "square" : "rectangle";
  return {
    kind: elliptical ? rounded : angular,
    vertices: idealOutline(box, elliptical, equalSides),
    center: box.center,
  } as const;
}

export function recognizeShape(
  points: readonly InkPoint[],
  minimumSpan = 22,
): RecognizedShape | undefined {
  const first = points[0];
  const tip = points.at(-1);
  if (!first || !tip || points.length < 2) {
    return;
  }
  let length = 0;
  let pressure = 0;
  let previous = first;
  for (const p of points) {
    length += distance(previous, p);
    pressure += p.pressure;
    previous = p;
  }
  const gap = distance(tip, first);
  const properties = { tip, pressure: pressure / points.length };
  if (gap >= minimumSpan * 1.5 && gap >= length * 0.88) {
    const samples = samplePath(points, length, false);
    const deviation = Math.max(...samples.map((p) => segmentDistance(p, first, tip)));
    if (deviation <= Math.max(2, gap * 0.055)) {
      return { ...properties, kind: "line", center: first, vertices: [first, tip] };
    }
  }
  const measured = measureOutline(points, first);
  if (measured.length < minimumSpan * 2.5 || measured.gap > measured.length * 0.16) {
    return;
  }

  const perimeter = measured.length + measured.gap;
  const loop = fitLoop(
    samplePath(measured.outline, perimeter, true),
    perimeter,
    minimumSpan,
  );
  return loop && { ...properties, ...loop };
}

export function shapePoints(shape: RecognizedShape, tip: Position): InkPoint[] {
  const { center } = shape;
  const ax = shape.tip.x - center.x;
  const ay = shape.tip.y - center.y;
  const bx = tip.x - center.x;
  const by = tip.y - center.y;
  const angle = Math.atan2(by, bx) - Math.atan2(ay, ax);
  const scale = Math.max(0.05, Math.hypot(bx, by) / Math.max(1, Math.hypot(ax, ay)));
  return shape.vertices.map((point) => {
    const p = rotate({ x: point.x - center.x, y: point.y - center.y }, angle);
    return {
      x: center.x + scale * p.x,
      y: center.y + scale * p.y,
      pressure: shape.pressure,
    };
  });
}
