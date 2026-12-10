import {
  type PageSize,
  type PaintContext,
  paintStroke,
} from "@notebook/document-model/render";
import { displayStroke, type InkStroke } from "@shared/notebook";
import type { Position } from "./geometry";
import { eraserRadius } from "./partial-eraser";

type InkContext = PaintContext &
  Pick<CanvasRenderingContext2D, "clearRect" | "globalCompositeOperation">;

export class InkLayer {
  private strokes: readonly InkStroke[] | undefined;
  private paperInk: string | undefined;
  private erasePreview = false;

  constructor(
    private readonly context: InkContext,
    private readonly size: PageSize,
  ) {}

  show(strokes: readonly InkStroke[], paperInk = this.paperInk) {
    if (strokes === this.strokes && paperInk === this.paperInk) {
      return;
    }
    this.paperInk = paperInk;
    this.erasePreview = false;
    this.context.clearRect(0, 0, this.size.width, this.size.height);
    for (const stroke of strokes) {
      paintStroke(this.context, displayStroke(stroke, paperInk));
    }
    this.strokes = strokes;
  }

  append(previous: readonly InkStroke[], next: readonly InkStroke[], stroke: InkStroke) {
    if (previous !== this.strokes || this.erasePreview) {
      this.show(next);
      return;
    }
    paintStroke(this.context, displayStroke(stroke, this.paperInk));
    this.strokes = next;
  }

  previewErase(points: readonly Position[], radius = eraserRadius) {
    const first = points[0];
    if (!first) {
      return;
    }
    const context = this.context;
    context.save();
    context.globalCompositeOperation = "destination-out";
    context.globalAlpha = 1;
    context.fillStyle = "#000";
    context.strokeStyle = "#000";
    context.lineWidth = radius * 2;
    context.lineCap = "round";
    context.lineJoin = "round";
    context.beginPath();
    context.arc(first.x, first.y, radius, 0, Math.PI * 2);
    context.fill();
    if (points.length > 1) {
      context.beginPath();
      context.moveTo(first.x, first.y);
      for (const point of points) {
        context.lineTo(point.x, point.y);
      }
      context.stroke();
    }

    context.restore();
    this.erasePreview = true;
  }

  endErasePreview() {
    if (this.erasePreview && this.strokes) {
      const strokes = this.strokes;
      this.strokes = undefined;
      this.show(strokes);
    }
  }
}
