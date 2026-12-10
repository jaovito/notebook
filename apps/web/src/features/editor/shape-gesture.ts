import type { InkPoint, InkStroke } from "@shared/notebook";
import type { Position } from "./geometry";
import { type RecognizedShape, recognizeShape, shapePoints } from "./shapes";

const holdDuration = 750;
const holdSlop = 11;

export class ShapeGesture {
  private anchor: Position | undefined;
  private heldSince = 0;
  private timer: number | undefined;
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
    if (
      this.timer !== undefined &&
      this.anchor &&
      this.distance(this.anchor, point) <= holdSlop
    ) {
      return;
    }
    this.anchor = point;
    this.heldSince = performance.now();
    this.cancelTimer();
    this.timer = window.setTimeout(() => {
      this.timer = undefined;
      if (this.snap()) {
        this.redraw();
      }
    }, holdDuration);
  }

  snapOnRelease() {
    if (
      !this.shape &&
      this.anchor &&
      performance.now() - this.heldSince >= holdDuration
    ) {
      this.snap();
    }
  }

  private snap() {
    this.shape = recognizeShape(this.freehand.points, 22 / this.scale);
    this.tip = this.shape?.tip;
    return this.shape !== undefined;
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
    this.timer = undefined;
  }

  private distance(a: Position, b: Position) {
    return Math.hypot(a.x - b.x, a.y - b.y) * this.scale;
  }
}
