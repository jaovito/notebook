import type { InkPoint, InkStroke } from "@shared/notebook";
import type { Position } from "./geometry";
import { type RecognizedShape, recognizeShape, shapePoints } from "./shapes";

export class ShapeGesture {
  private anchor: Position | undefined;
  private timer = 0;
  private shape: RecognizedShape | undefined;
  private tip: Position | undefined;

  constructor(
    private readonly freehand: InkStroke,
    private readonly scale: number,
    private readonly redraw: () => void,
  ) {}

  update(point: InkPoint) {
    if (this.shape) {
      this.tip = point;
      return;
    }
    const first = this.freehand.points[0];
    if (!first || (this.distance(first, point) < 6 && !this.anchor)) {
      return;
    }
    if (this.anchor && this.distance(this.anchor, point) <= 4) {
      return;
    }
    this.anchor = point;
    this.cancelTimer();
    this.timer = window.setTimeout(() => {
      this.shape = recognizeShape(this.freehand.points, 22 / this.scale);
      if (this.shape) {
        this.tip = this.shape.tip;
        this.redraw();
      }
    }, 750);
  }

  get recognized() {
    return this.shape !== undefined;
  }

  stroke() {
    if (this.shape && this.tip) {
      return {
        ...this.freehand,
        smoothing: undefined,
        points: shapePoints(this.shape, this.tip),
      };
    }
  }

  cancelTimer() {
    window.clearTimeout(this.timer);
  }

  private distance(a: Position, b: Position) {
    return Math.hypot(a.x - b.x, a.y - b.y) * this.scale;
  }
}
