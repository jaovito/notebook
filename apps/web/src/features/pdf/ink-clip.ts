import { forEachEraseSegment, inkClipExtent } from "@notebook/document-model/render";
import type { InkStroke } from "@shared/notebook";
import {
  appendBezierCurve,
  clipEvenOdd,
  closePath,
  endPath,
  lineTo,
  moveTo,
  type PDFPage,
  rectangle,
} from "pdf-lib";

interface Point {
  x: number;
  y: number;
}

const quarterCircleControl = (4 / 3) * (Math.sqrt(2) - 1);

function quarter(center: Point, from: Point, to: Point) {
  return appendBezierCurve(
    center.x + from.x + quarterCircleControl * to.x,
    center.y + from.y + quarterCircleControl * to.y,
    center.x + to.x + quarterCircleControl * from.x,
    center.y + to.y + quarterCircleControl * from.y,
    center.x + to.x,
    center.y + to.y,
  );
}

export function clipErasedInk(
  target: PDFPage,
  erasures: NonNullable<InkStroke["erasures"]>,
) {
  forEachEraseSegment(erasures, (a, b, radius) => {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const length = Math.hypot(dx, dy);
    const u = length
      ? { x: (radius * dx) / length, y: (radius * dy) / length }
      : { x: radius, y: 0 };

    const v = { x: -u.y, y: u.x };
    const back = { x: -u.x, y: -u.y };
    const opposite = { x: -v.x, y: -v.y };
    // Intersect separate complements so crossing eraser paths never refill each other.
    target.pushOperators(
      rectangle(-inkClipExtent, -inkClipExtent, 2 * inkClipExtent, 2 * inkClipExtent),
      moveTo(a.x + v.x, a.y + v.y),
      lineTo(b.x + v.x, b.y + v.y),
      quarter(b, v, u),
      quarter(b, u, opposite),
      lineTo(a.x + opposite.x, a.y + opposite.y),
      quarter(a, opposite, back),
      quarter(a, back, v),
      closePath(),
      clipEvenOdd(),
      endPath(),
    );
  });
}
