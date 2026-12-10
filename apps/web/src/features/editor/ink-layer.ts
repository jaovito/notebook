import {
  type PageSize,
  type PaintContext,
  paintStroke,
} from "@caderno/document-model/render";
import { displayStroke, type InkStroke } from "@shared/notebook";

type InkContext = PaintContext & Pick<CanvasRenderingContext2D, "clearRect">;

export class InkLayer {
  private strokes: readonly InkStroke[] | undefined;
  private paperInk: string | undefined;

  constructor(
    private readonly context: InkContext,
    private readonly size: PageSize,
  ) {}

  show(strokes: readonly InkStroke[], paperInk = this.paperInk) {
    if (strokes === this.strokes && paperInk === this.paperInk) {
      return;
    }
    this.paperInk = paperInk;
    this.context.clearRect(0, 0, this.size.width, this.size.height);
    for (const stroke of strokes) {
      paintStroke(this.context, displayStroke(stroke, paperInk));
    }
    this.strokes = strokes;
  }

  append(previous: readonly InkStroke[], next: readonly InkStroke[], stroke: InkStroke) {
    if (previous !== this.strokes) {
      this.show(next);
      return;
    }
    paintStroke(this.context, displayStroke(stroke, this.paperInk));
    this.strokes = next;
  }
}
