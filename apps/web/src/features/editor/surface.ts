import type { PageSize } from "@notebook/document-model/render";
import {
  highlighterOpacity,
  paintHighlight,
  paintInk,
  smoothInkPoint,
} from "@notebook/document-model/render";
import {
  defaultHighlighterColor,
  displayStroke,
  type InkPoint,
  type InkStroke,
  type NotebookPage,
} from "@shared/notebook";
import { type Edit, type EraserMode, eraseAt } from "./edits";
import {
  bounded,
  fitView,
  frameView,
  insidePage,
  type Position,
  sheetTransform,
  toPage,
  type View,
  zoomView,
} from "./geometry";
import { inkResolution, prepareCanvas } from "./paint";
import { ShapeGesture } from "./shape-gesture";
import { placeShape, type ShapeKind } from "./shape-tool";

export type Tool = "pen" | "highlighter" | "eraser" | "shapes";
export type Mode = "write" | "navigate" | "text";

export function confirmedSamples(event: PointerEvent): PointerEvent[] {
  const events = event.getCoalescedEvents?.();
  return events?.length ? events : [event];
}

export interface DeviceStats {
  penContacts: number;
  touchContacts: number;
  confirmedSamples: number;
  coalescedSamples: number;
  cancellations: number;
  maximumPressure: number;
  lastPointerType: string;
  lastShapeHold: string;
}

export function emptyStats(): DeviceStats {
  return {
    penContacts: 0,
    touchContacts: 0,
    confirmedSamples: 0,
    coalescedSamples: 0,
    cancellations: 0,
    maximumPressure: 0,
    lastPointerType: "None",
    lastShapeHold: "None",
  };
}

interface SurfaceOptions {
  size: PageSize;
  stage: HTMLDivElement;
  sheet: HTMLDivElement;
  live: HTMLCanvasElement;
  tool: () => Tool;
  inkColor: (tool: Tool) => string;
  penWidth: () => number;
  shape: () => ShapeKind;
  eraserRadius: () => number;
  smoothing: () => number;
  eraserMode: () => EraserMode;
  resolutionChanged: (resolution: number) => void;
  previewErase: (points: readonly Position[], radius: number) => void;
  endErasePreview: () => void;
  palette: () => { paperInk: string | undefined; accent: string };
  mode: () => Mode;
  page: () => NotebookPage;
  commit: (edit: Edit) => void;
  zoomChanged: (percent: number) => void;
  resetMode: () => void;
  stats: DeviceStats;
}

interface ActiveStroke {
  pointerId: number;
  stroke: InkStroke;
  preview: InkStroke;
  shapeGesture?: ShapeGesture;
  placement?: { kind: ShapeKind; anchor: Position };
  eraserRadius: number;
  eraserMode: EraserMode;
  tool: Tool;
  startTime: number;
  painted: number;
}

function midpoint(a: Position, b: Position): Position {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

export class InkSurface {
  private readonly abort = new AbortController();
  private readonly observer: ResizeObserver;
  private readonly context: CanvasRenderingContext2D;
  private readonly contacts = new Map<number, Position>();
  private rect: DOMRect;
  private view: View;
  private active: ActiveStroke | undefined;
  private resolution: number;
  private resizeTimer = 0;
  private frame = 0;
  readonly stats: DeviceStats;

  constructor(private readonly options: SurfaceOptions) {
    const { stage, sheet, live, stats } = options;
    this.rect = stage.getBoundingClientRect();
    this.view = fitView(this.rect, 0, options.size);
    this.stats = stats;
    this.resolution = this.targetResolution();
    this.context = prepareCanvas(live, this.resolution, options.size);
    options.resolutionChanged(this.resolution);
    sheet.style.transform = sheetTransform(this.view);

    const passive = { signal: this.abort.signal };
    stage.addEventListener("pointerdown", this.down, passive);
    stage.addEventListener("pointermove", this.move, passive);
    stage.addEventListener("pointerup", this.up, passive);
    stage.addEventListener("pointercancel", this.cancel, passive);
    stage.addEventListener("lostpointercapture", this.lostCapture, passive);
    stage.addEventListener("wheel", this.wheel, { ...passive, passive: false });
    window.addEventListener("blur", this.reset, passive);
    window.addEventListener("pagehide", this.reset, passive);
    this.watchPixelRatio();
    document.addEventListener(
      "visibilitychange",
      () => {
        if (document.hidden) {
          this.reset();
        }
      },
      passive,
    );

    this.observer = new ResizeObserver(() => this.refreshLayout());
    this.observer.observe(stage);
    this.showView(true);
  }

  refreshLayout() {
    const rect = this.options.stage.getBoundingClientRect();
    const previous = this.rect;
    if (
      rect.width === previous.width &&
      rect.height === previous.height &&
      rect.left === previous.left &&
      rect.top === previous.top
    ) {
      return;
    }
    this.interrupt();
    this.rect = rect;
    this.view =
      rect.width === previous.width
        ? frameView(
            {
              ...this.view,
              x: this.view.x + previous.left - rect.left,
              y: this.view.y + previous.top - rect.top,
            },
            rect,
          )
        : fitView(rect, this.view.quarterTurns, this.options.size);

    this.showView(true);
  }

  get inking() {
    return this.active !== undefined;
  }

  private clearInput() {
    this.active?.shapeGesture?.cancelTimer();
    this.active = undefined;
    this.contacts.clear();
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.context.clearRect(0, 0, this.options.size.width, this.options.size.height);
  }

  interrupt() {
    if (this.active && this.active.tool !== "eraser") {
      this.finish();
    } else {
      this.clearInput();
      this.options.endErasePreview();
    }
  }

  destroy() {
    this.abort.abort();
    this.observer.disconnect();
    window.clearTimeout(this.resizeTimer);
    this.options.endErasePreview();
    this.clearInput();
  }

  revealTextCaret(point: Position) {
    const viewport = window.visualViewport;
    if (!viewport || this.options.mode() !== "text") {
      return;
    }
    const stage = this.options.stage.getBoundingClientRect();
    const transform = new DOMMatrix(this.options.sheet.style.transform);
    const caret = transform.transformPoint(point);
    const top = Math.max(viewport.offsetTop, stage.top) - stage.top + 12;
    const bottom =
      Math.min(viewport.offsetTop + viewport.height, stage.bottom) - stage.top - 12;
    if (bottom <= top) {
      return;
    }
    const delta = bounded(caret.y, top, bottom) - caret.y;
    if (delta) {
      this.view = { ...this.view, y: this.view.y + delta };
      this.showView(false);
    }
  }

  zoom(factor: number) {
    this.interrupt();
    const center = { x: this.rect.width / 2, y: this.rect.height / 2 };
    this.view = zoomView(this.view, this.rect, center, center, factor);
    this.showView(true);
  }

  fit(rotate = false) {
    this.interrupt();
    const rotation = (this.view.quarterTurns + Number(rotate)) % 4;
    this.view = fitView(this.rect, rotation, this.options.size);
    this.showView(true);
  }

  private reset = () => {
    this.interrupt();
    this.options.resetMode();
  };

  private position(event: PointerEvent | WheelEvent): Position {
    return { x: event.clientX - this.rect.left, y: event.clientY - this.rect.top };
  }

  private showView(report: boolean) {
    this.options.sheet.style.transform = sheetTransform(this.view);
    if (report) {
      this.options.zoomChanged(Math.round(this.view.scale * 100));
      this.scheduleResolution();
    }
  }

  private targetResolution() {
    const scale = Math.ceil(window.devicePixelRatio * this.view.scale * 4) / 4;
    return inkResolution(this.options.size, scale);
  }

  private watchPixelRatio = () => {
    window
      .matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`)
      .addEventListener("change", this.watchPixelRatio, {
        once: true,
        signal: this.abort.signal,
      });
    this.scheduleResolution();
  };

  private scheduleResolution() {
    window.clearTimeout(this.resizeTimer);
    if (this.targetResolution() === this.resolution) {
      return;
    }
    this.resizeTimer = window.setTimeout(() => {
      if (!this.active) {
        this.resolution = this.targetResolution();
        prepareCanvas(this.options.live, this.resolution, this.options.size);
        this.options.resolutionChanged(this.resolution);
      }
    }, 100);
  }

  private down = (event: PointerEvent) => {
    if (this.options.mode() === "text" || event.button !== 0) {
      return;
    }
    this.stats.lastPointerType = event.pointerType;
    if (event.pointerType === "touch") {
      this.stats.touchContacts++;
      if (this.options.mode() === "navigate" && !this.active) {
        this.contacts.set(event.pointerId, this.position(event));
        this.capture(event);
      }
      return;
    }
    const pen = event.pointerType === "pen";
    const mouseShape = event.pointerType === "mouse" && this.options.tool() === "shapes";
    if (this.active || !(pen || mouseShape)) {
      return;
    }
    const origin = toPage(this.position(event), this.view);
    if (!insidePage(origin, this.options.size)) {
      return;
    }
    event.preventDefault();
    this.contacts.clear();
    if (pen) {
      this.stats.penContacts++;
    }

    this.startStroke(event, origin);
    this.capture(event);
    this.sample(event);
  };

  private startStroke(event: PointerEvent, origin: Position) {
    const tool = this.options.tool();
    const highlight = tool === "highlighter";
    this.options.live.style.opacity = highlight ? String(highlighterOpacity) : "";
    const amount = tool === "eraser" || tool === "shapes" ? 0 : this.options.smoothing();
    const stroke: InkStroke = {
      id: crypto.randomUUID(),
      tool: highlight ? "highlighter" : "pen",
      color: highlight ? defaultHighlighterColor : this.options.inkColor(tool),
      width: highlight ? 18 : this.options.penWidth(),
      ...(amount > 0 && { smoothing: { version: 1, amount } }),
      points: [],
    };
    this.active = {
      tool,
      pointerId: event.pointerId,
      startTime: event.timeStamp,
      painted: 0,
      stroke,
      preview: amount > 0 ? { ...stroke, points: [] } : stroke,
      ...(tool === "pen" && {
        shapeGesture: new ShapeGesture(stroke, this.view.scale, this.requestDraw),
      }),
      ...(tool === "shapes" && {
        placement: { kind: this.options.shape(), anchor: origin },
      }),
      eraserRadius: this.options.eraserRadius(),
      eraserMode: this.options.eraserMode(),
    };
  }

  private capture(event: PointerEvent) {
    if (this.options.stage.hasPointerCapture(event.pointerId)) {
      return;
    }
    try {
      this.options.stage.setPointerCapture(event.pointerId);
    } catch (error) {
      // Synthetic events and ended contacts need no capture.
      if (!(error instanceof DOMException && error.name === "NotFoundError")) {
        throw error;
      }
    }
  }

  private sample(event: PointerEvent) {
    const active = this.active;
    if (!active) {
      return;
    }
    if (active.placement) {
      const { kind, anchor } = active.placement;
      const tip = toPage(this.position(event), this.view);
      const distance = Math.hypot(tip.x - anchor.x, tip.y - anchor.y) * this.view.scale;
      active.stroke.points =
        distance >= 4 ? placeShape(kind, anchor, tip, event.shiftKey) : [];

      this.requestDraw();
      return;
    }
    const samples = confirmedSamples(event);
    this.stats.coalescedSamples += samples.length > 1 ? samples.length : 0;
    for (const sample of samples) {
      const position = toPage(this.position(sample), this.view);
      if (!insidePage(position, this.options.size)) {
        this.finish();
        return;
      }
      const point: InkPoint = {
        ...position,
        pressure: bounded(sample.pressure, 0, 1),
        time: Math.max(0, sample.timeStamp - active.startTime),
        tiltX: sample.tiltX,
        tiltY: sample.tiltY,
      };
      this.stats.confirmedSamples++;
      this.stats.maximumPressure = Math.max(this.stats.maximumPressure, point.pressure);
      active.shapeGesture?.update(point);
      if (active.shapeGesture?.recognized) {
        continue;
      }
      this.recordSample(active, point);
    }
    this.requestDraw();
  }

  private recordSample(active: ActiveStroke, point: InkPoint) {
    const previous = active.stroke.points.at(-1);
    if (
      previous?.x === point.x &&
      previous.y === point.y &&
      previous.pressure === point.pressure &&
      previous.tiltX === point.tiltX &&
      previous.tiltY === point.tiltY
    ) {
      return;
    }
    active.stroke.points.push(point);
    if (active.stroke.smoothing) {
      active.preview.points.push(
        smoothInkPoint(
          active.preview.points.at(-1),
          point,
          active.stroke.smoothing.amount,
        ),
      );
    }
  }

  private requestDraw = () => {
    if (!this.frame) {
      this.frame = requestAnimationFrame(this.drawPending);
    }
  };

  private drawPending = () => {
    this.frame = 0;
    const active = this.active;
    if (!active) {
      return;
    }
    if (active.tool === "eraser") {
      if (
        active.eraserMode === "partial" &&
        active.painted < active.stroke.points.length
      ) {
        this.options.previewErase(
          active.stroke.points.slice(Math.max(0, active.painted - 1)),
          active.eraserRadius,
        );
      }
      const tip = active.stroke.points.at(-1);
      this.context.clearRect(0, 0, this.options.size.width, this.options.size.height);
      if (tip) {
        this.context.beginPath();
        this.context.arc(tip.x, tip.y, active.eraserRadius, 0, Math.PI * 2);
        this.context.strokeStyle = this.options.palette().accent;
        this.context.lineWidth = 2;
        this.context.stroke();
      }
    } else if (active.placement) {
      this.context.clearRect(0, 0, this.options.size.width, this.options.size.height);
      paintInk(
        this.context,
        displayStroke(active.stroke, this.options.palette().paperInk),
      );
    } else if (active.tool === "highlighter") {
      // The canvas element applies opacity to the entire live mark.
      paintHighlight(this.context, active.preview, active.painted, 1);
    } else {
      const shape = active.shapeGesture?.stroke();
      if (shape) {
        this.context.clearRect(0, 0, this.options.size.width, this.options.size.height);
      }

      paintInk(
        this.context,
        displayStroke(shape ?? active.preview, this.options.palette().paperInk),
        shape ? 0 : active.painted,
      );
    }
    active.painted = active.stroke.points.length;
  };

  private move = (event: PointerEvent) => {
    if (this.active?.pointerId === event.pointerId) {
      this.sample(event);
      return;
    }
    const previous = this.contacts.get(event.pointerId);
    if (previous && this.options.mode() === "navigate") {
      this.pan(event, previous);
    }
  };

  private pan(event: PointerEvent, previous: Position) {
    const next = this.position(event);
    this.contacts.set(event.pointerId, next);
    if (this.contacts.size === 1) {
      this.view = frameView(
        {
          ...this.view,
          x: this.view.x + next.x - previous.x,
          y: this.view.y + next.y - previous.y,
        },
        this.rect,
      );
    } else if (this.contacts.size === 2) {
      const other = [...this.contacts.entries()].find(
        ([id]) => id !== event.pointerId,
      )?.[1];
      if (!other) {
        return;
      }
      const oldDistance = Math.hypot(other.x - previous.x, other.y - previous.y);
      if (oldDistance >= 3) {
        const factor = Math.hypot(other.x - next.x, other.y - next.y) / oldDistance;
        this.view = zoomView(
          this.view,
          this.rect,
          midpoint(previous, other),
          midpoint(next, other),
          factor,
        );
      }
    }

    this.showView(false);
  }

  private up = (event: PointerEvent) => {
    if (this.active?.pointerId === event.pointerId) {
      const gesture = this.active.shapeGesture;
      gesture?.snapOnRelease();
      if (!gesture?.recognized) {
        this.sample(event);
      }

      this.finish(true);
    }
    if (this.contacts.delete(event.pointerId)) {
      this.showView(true);
    }
  };

  private recordShapeHold(gesture: ShapeGesture | undefined, released: boolean) {
    if (!gesture) {
      return;
    }
    if (!released) {
      this.stats.lastShapeHold = "Contact interrupted";
    } else if (gesture.recognized) {
      this.stats.lastShapeHold = "Shape recognized";
    } else {
      this.stats.lastShapeHold = gesture.attempted
        ? "Hold detected, outline not recognized"
        : "Contact ended before a hold was detected";
    }
  }

  private finish(acceptShape = false) {
    const active = this.active;
    if (!active) {
      return;
    }
    this.recordShapeHold(active.shapeGesture, acceptShape);
    this.clearInput();
    this.scheduleResolution();
    if (active.stroke.points.length === 0 || (active.placement && !acceptShape)) {
      return;
    }
    const change: Edit | undefined =
      active.tool === "eraser"
        ? eraseAt(
            this.options.page().strokes,
            active.stroke.points,
            active.eraserMode,
            active.eraserRadius,
          )
        : {
            kind: "draw",
            stroke: (acceptShape && active.shapeGesture?.stroke()) || active.stroke,
          };
    if (change) {
      this.options.commit(change);
    }
    if (active.tool === "eraser") {
      this.options.endErasePreview();
    }
  }

  private cancel = (event: PointerEvent) => {
    this.stats.cancellations++;
    this.interruptContact(event.pointerId);
  };

  private lostCapture = (event: PointerEvent) => {
    // Implicit capture on a child canvas can transfer to the stage on pen down.
    if (
      event.target === this.options.stage &&
      !this.options.stage.hasPointerCapture(event.pointerId)
    ) {
      this.interruptContact(event.pointerId);
    }
  };

  private interruptContact(pointerId: number) {
    if (this.active?.pointerId === pointerId || this.contacts.has(pointerId)) {
      // A cancellation carries no drawable coordinates.
      this.interrupt();
    }
  }

  private wheel = (event: WheelEvent) => {
    event.preventDefault();
    if (this.options.mode() !== "navigate" || this.active) {
      return;
    }
    const anchor = this.position(event);
    if (event.ctrlKey) {
      this.view = zoomView(
        this.view,
        this.rect,
        anchor,
        anchor,
        Math.exp(-event.deltaY / 300),
      );
    } else {
      this.view = frameView(
        { ...this.view, x: this.view.x - event.deltaX, y: this.view.y - event.deltaY },
        this.rect,
      );
    }

    this.showView(true);
  };
}
