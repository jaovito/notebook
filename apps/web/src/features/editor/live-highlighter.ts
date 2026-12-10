import { highlighterOpacity } from "@notebook/document-model/render";
import type { InkStroke } from "@shared/notebook";

// Composite a mark just once, including when the tip reverses over its own path.
// Retain the native path and refresh only the pixels touched by this frame.
export class LiveHighlighter {
  private hasLine = false;
  constructor(private readonly path = new Path2D()) {}

  draw(context: CanvasRenderingContext2D, mark: InkStroke, start: number) {
    const first = mark.points[0];
    let previous = mark.points[Math.max(0, start - 1)];
    if (!first || !previous || start >= mark.points.length) {
      return;
    }
    if (start === 0) {
      this.path.moveTo(first.x, first.y);
    }
    let left = previous.x;
    let top = previous.y;
    let right = previous.x;
    let bottom = previous.y;
    for (let i = Math.max(1, start); i < mark.points.length; i++) {
      const point = mark.points[i];
      if (!point || (point.x === previous.x && point.y === previous.y)) {
        continue;
      }
      this.path.lineTo(point.x, point.y);
      this.hasLine = true;
      left = Math.min(left, point.x);
      top = Math.min(top, point.y);
      right = Math.max(right, point.x);
      bottom = Math.max(bottom, point.y);
      previous = point;
    }
    const transform = context.getTransform();
    const radius = mark.width / 2 + 2;
    const x = Math.floor((left - radius) * transform.a) / transform.a;
    const y = Math.floor((top - radius) * transform.d) / transform.d;
    const w = Math.ceil((right + radius) * transform.a) / transform.a - x;
    const h = Math.ceil((bottom + radius) * transform.d) / transform.d - y;
    context.save();
    context.beginPath();
    context.rect(x, y, w, h);
    context.clip();
    context.clearRect(x, y, w, h);
    context.globalAlpha = highlighterOpacity;
    if (this.hasLine) {
      context.strokeStyle = mark.color;
      context.lineJoin = "round";
      context.lineCap = "round";
      context.lineWidth = mark.width;
      context.stroke(this.path);
    } else {
      context.fillStyle = mark.color;
      context.beginPath();
      context.arc(first.x, first.y, mark.width / 2, 0, Math.PI * 2);
      context.fill();
    }

    context.restore();
  }
}
