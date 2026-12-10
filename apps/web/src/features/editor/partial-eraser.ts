import { renderedStroke, strokeWidthAt } from "@notebook/document-model/render";
import type { InkStroke } from "@shared/notebook";
import { distanceToSegment, type Position, segmentsNear } from "./geometry";

export const eraserRadius = 9;
export type EraserMode = "partial" | "stroke";

interface Bounds {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

interface Sweep extends Bounds {
  a: Position;
  b: Position;
  index: number;
}

type SweepTree = { bounds: Bounds } & (
  | { sweeps: Sweep[] }
  | { left: SweepTree; right: SweepTree }
);

type Range = [start: number, end: number];

function bounds(a: Position, b: Position, padding = 0): Bounds {
  return {
    left: Math.min(a.x, b.x) - padding,
    right: Math.max(a.x, b.x) + padding,
    top: Math.min(a.y, b.y) - padding,
    bottom: Math.max(a.y, b.y) + padding,
  };
}

function sweepTree(sweeps: Sweep[], start: number, end: number): SweepTree {
  if (end - start <= 12) {
    const group = sweeps.slice(start, end);
    return {
      bounds: {
        left: Math.min(...group.map((s) => s.left)),
        right: Math.max(...group.map((s) => s.right)),
        top: Math.min(...group.map((s) => s.top)),
        bottom: Math.max(...group.map((s) => s.bottom)),
      },
      sweeps: group,
    };
  }
  const mid = (start + end) >>> 1;
  const left = sweepTree(sweeps, start, mid);
  const right = sweepTree(sweeps, mid, end);
  return {
    bounds: {
      left: Math.min(left.bounds.left, right.bounds.left),
      right: Math.max(left.bounds.right, right.bounds.right),
      top: Math.min(left.bounds.top, right.bounds.top),
      bottom: Math.max(left.bounds.bottom, right.bounds.bottom),
    },
    left,
    right,
  };
}

function segment(a: Position, b: Position, index: number): Sweep {
  return { ...bounds(a, b), a, b, index };
}

function same(a: Position, b: Position) {
  return a.x === b.x && a.y === b.y;
}

function extend(points: Position[], next: Position) {
  const last = points.at(-1);
  if (last && same(last, next)) {
    return;
  }
  const previous = points.at(-2);
  if (previous && last && distanceToSegment(last, previous, next) < 1e-8) {
    points.pop();
  }

  points.push(next);
}

export function eraserPath(points: readonly Position[]): SweepTree | undefined {
  const vertices: Position[] = [];
  for (const { x, y } of points) {
    extend(vertices, { x, y });
  }
  const first = vertices[0];
  if (!first) {
    return;
  }
  const sweeps = vertices.slice(1).map((b, i) => segment(vertices[i] ?? b, b, i));
  if (!sweeps.length) {
    sweeps.push(segment(first, first, 0));
  }
  return sweepTree(sweeps, 0, sweeps.length);
}

function overlaps(a: Bounds, b: Bounds): boolean {
  return a.left <= b.right && a.right >= b.left && a.top <= b.bottom && a.bottom >= b.top;
}

const strokeBounds = new WeakMap<InkStroke, Bounds>();

function inkBounds(stroke: InkStroke): Bounds {
  const cached = strokeBounds.get(stroke);
  if (cached) {
    return cached;
  }
  let left = Infinity;
  let right = -Infinity;
  let top = Infinity;
  let bottom = -Infinity;
  let maxWidth = stroke.width;
  for (const point of stroke.points) {
    left = Math.min(left, point.x);
    right = Math.max(right, point.x);
    top = Math.min(top, point.y);
    bottom = Math.max(bottom, point.y);
    maxWidth = Math.max(maxWidth, strokeWidthAt(stroke, point));
  }
  // The stabilization filter stays inside the bounding box of the raw samples.
  const box = bounds({ x: left, y: top }, { x: right, y: bottom }, maxWidth / 2);
  strokeBounds.set(stroke, box);
  return box;
}

function visitSweeps(tree: SweepTree, area: Bounds, visit: (sweep: Sweep) => void) {
  if (!overlaps(area, tree.bounds)) {
    return;
  }
  if ("sweeps" in tree) {
    for (const sweep of tree.sweeps) {
      if (overlaps(area, sweep)) {
        visit(sweep);
      }
    }
    return;
  }
  visitSweeps(tree.left, area, visit);
  visitSweeps(tree.right, area, visit);
}

function intersection(start: number, end: number): Range | undefined {
  const from = Math.max(0, start);
  const to = Math.min(1, end);
  return from <= to ? [from, to] : undefined;
}

function slab(
  origin: number,
  delta: number,
  min: number,
  max: number,
): Range | undefined {
  if (!delta) {
    return origin >= min && origin <= max ? intersection(0, 1) : undefined;
  }
  const start = (min - origin) / delta;
  const end = (max - origin) / delta;
  return intersection(Math.min(start, end), Math.max(start, end));
}

function clipToBounds(sweep: Sweep, box: Bounds) {
  const x = slab(sweep.a.x, sweep.b.x - sweep.a.x, box.left, box.right);
  const y = slab(sweep.a.y, sweep.b.y - sweep.a.y, box.top, box.bottom);
  return x && y && intersection(Math.max(x[0], y[0]), Math.min(x[1], y[1]));
}

type Erasure = NonNullable<InkStroke["erasures"]>[number];
interface Contact {
  sweep: Sweep;
  ranges: Range[];
}

function at(sweep: Sweep, ratio: number): Position {
  if (ratio === 0) {
    return sweep.a;
  }
  if (ratio === 1) {
    return sweep.b;
  }
  return {
    x: sweep.a.x + (sweep.b.x - sweep.a.x) * ratio,
    y: sweep.a.y + (sweep.b.y - sweep.a.y) * ratio,
  };
}

function covers(sweep: Sweep, a: Position, b: Position, clearance: number) {
  return (
    clearance >= 0 &&
    distanceToSegment(a, sweep.a, sweep.b) <= clearance &&
    distanceToSegment(b, sweep.a, sweep.b) <= clearance
  );
}

function alreadyErased(
  a: Position,
  b: Position,
  previous: readonly Erasure[],
  radius: number,
) {
  return previous.some((mask) =>
    mask.points.some((point, i) =>
      covers(
        segment(mask.points[i - 1] ?? point, point, i),
        a,
        b,
        mask.radius - radius + 1e-8,
      ),
    ),
  );
}

function mergeRanges(ranges: Range[]) {
  const merged: Range[] = [];
  ranges.sort(([a], [b]) => a - b);
  for (const [from, to] of ranges) {
    const last = merged.at(-1);
    if (last && from <= last[1]) {
      last[1] = Math.max(last[1], to);
    } else {
      merged.push([from, to]);
    }
  }
  return merged;
}

function maskPaths(
  contacts: Map<number, Contact>,
  previous: readonly Erasure[],
  radius: number,
): Erasure[] {
  const paths: Erasure[] = [];
  for (const { sweep, ranges } of [...contacts.values()].sort(
    (a, b) => a.sweep.index - b.sweep.index,
  )) {
    for (const [from, to] of mergeRanges(ranges)) {
      const a = at(sweep, from);
      const b = at(sweep, to);
      if (alreadyErased(a, b, previous, radius)) {
        continue;
      }
      const latest = paths.at(-1);
      const tip = latest?.points.at(-1);
      if (latest && tip && same(tip, a)) {
        extend(latest.points, b);
      } else {
        paths.push({ radius, points: same(a, b) ? [a] : [a, b] });
      }
    }
  }
  return paths;
}

function recordContact(contacts: Map<number, Contact>, sweep: Sweep, range: Range) {
  const existing = contacts.get(sweep.index);
  if (existing) {
    existing.ranges.push(range);
  } else {
    contacts.set(sweep.index, { sweep, ranges: [range] });
  }
}

function strokeContact(
  a: Position,
  b: Position,
  halfWidth: number,
  path: SweepTree,
  contacts: Map<number, Contact>,
  eraser: number,
) {
  const radius = eraser + halfWidth;
  const area = bounds(a, b, radius);
  let covered = false;

  visitSweeps(path, area, (sweep) => {
    if (segmentsNear(a, b, sweep.a, sweep.b, radius)) {
      // Portions outside this ink segment's expanded bounds cannot erase any of its pixels.
      const range = clipToBounds(sweep, area);
      if (range) {
        recordContact(contacts, sweep, range);
      }
      covered ||= covers(sweep, a, b, eraser - halfWidth);
    }
  });
  return covered;
}

export function eraseStroke(
  source: InkStroke,
  path: SweepTree,
  mode: EraserMode,
  radius = eraserRadius,
): InkStroke | null | undefined {
  const ink = inkBounds(source);
  const area = bounds(
    { x: ink.left, y: ink.top },
    { x: ink.right, y: ink.bottom },
    radius,
  );
  if (!overlaps(path.bounds, area)) {
    return;
  }
  const stroke = renderedStroke(source);
  const first = stroke.points[0];
  if (!first) {
    return;
  }
  const contacts = new Map<number, Contact>();
  let covered = strokeContact(
    first,
    first,
    strokeWidthAt(stroke, first) / 2,
    path,
    contacts,
    radius,
  );

  let previous = first;
  for (let i = 1; i < stroke.points.length; i++) {
    const current = stroke.points[i];
    if (!current) {
      continue;
    }
    const halfWidth =
      (strokeWidthAt(stroke, previous) + strokeWidthAt(stroke, current)) / 4;

    const segmentCovered = strokeContact(
      previous,
      current,
      halfWidth,
      path,
      contacts,
      radius,
    );
    covered &&= segmentCovered;
    previous = current;
  }
  const existing = source.erasures ?? [];
  const hits = maskPaths(contacts, existing, radius);
  if (!hits.length) {
    return;
  }
  if (mode === "stroke" || covered) {
    return null;
  }
  return { ...source, erasures: [...existing, ...hits] };
}
