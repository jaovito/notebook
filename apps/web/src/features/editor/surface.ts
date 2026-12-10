import type { PageSize } from "@caderno/document-model/render";
import { paintInk } from "@caderno/document-model/render";
import {
  defaultHighlighterColor,
  defaultPenColor,
  displayStroke,
  type InkPoint,
  type InkStroke,
  type NotebookPage,
} from "@shared/notebook";
import { type Edit, eraseAt } from "./edits";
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
import { prepareCanvas } from "./paint";

export type Tool = "pen" | "highlighter" | "eraser";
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
  };
}

interface SurfaceOptions {
  size: PageSize;
  stage: HTMLDivElement;
  sheet: HTMLDivElement;
  live: HTMLCanvasElement;
  tool: () => Tool;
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
  private frame = 0;
  readonly stats: DeviceStats;

  constructor(private readonly options: SurfaceOptions) {
    const { stage, sheet, live, stats } = options;
    this.rect = stage.getBoundingClientRect();
    this.view = fitView(this.rect, 0, options.size);
    this.stats = stats;
    this.context = prepareCanvas(live, window.devicePixelRatio, options.size);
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
    document.addEventListener(
      "visibilitychange",
      () => {
        if (document.hidden) {
          this.reset();
        }
      },
      passive,
    );

    this.observer = new ResizeObserver(() => {
      const rect = stage.getBoundingClientRect();
      if (rect.width === this.rect.width && rect.height === this.rect.height) {
        return;
      }
      this.interrupt();
      this.rect = rect;
      this.view = fitView(rect, this.view.quarterTurns, options.size);
      this.showView(true);
    });
    this.observer.observe(stage);
    this.showView(true);
  }

  get inking() {
    return this.active !== undefined;
  }

  private clearInput() {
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
    }
  }

  destroy() {
    this.abort.abort();
    this.observer.disconnect();
    this.clearInput();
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
    }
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
    if (event.pointerType !== "pen" || this.active) {
      return;
    }
    const origin = toPage(this.position(event), this.view);
    if (!insidePage(origin, this.options.size)) {
      return;
    }
    event.preventDefault();
    this.contacts.clear();
    this.stats.penContacts++;
    const tool = this.options.tool();
    const highlight = tool === "highlighter";
    this.active = {
      tool,
      pointerId: event.pointerId,
      startTime: event.timeStamp,
      painted: 0,
      stroke: {
        id: crypto.randomUUID(),
        tool: highlight ? "highlighter" : "pen",
        color: highlight ? defaultHighlighterColor : defaultPenColor,
        width: highlight ? 18 : 3.2,
        points: [],
      },
    };
    this.options.live.style.opacity = highlight ? "0.42" : "1";
    this.capture(event);
    this.sample(event);
  };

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
      const previous = active.stroke.points.at(-1);
      if (
        previous?.x !== point.x ||
        previous.y !== point.y ||
        previous.pressure !== point.pressure ||
        previous.tiltX !== point.tiltX ||
        previous.tiltY !== point.tiltY
      ) {
        active.stroke.points.push(point);
      }
    }
    if (!this.frame) {
      this.frame = requestAnimationFrame(this.drawPending);
    }
  }

  private drawPending = () => {
    this.frame = 0;
    const active = this.active;
    if (!active) {
      return;
    }
    if (active.tool === "eraser") {
      const tip = active.stroke.points.at(-1);
      this.context.clearRect(0, 0, this.options.size.width, this.options.size.height);
      if (tip) {
        this.context.beginPath();
        this.context.arc(tip.x, tip.y, 9, 0, Math.PI * 2);
        this.context.strokeStyle = this.options.palette().accent;
        this.context.lineWidth = 2;
        this.context.stroke();
      }
    } else {
      paintInk(
        this.context,
        displayStroke(active.stroke, this.options.palette().paperInk),
        active.painted,
      );
    }
    active.painted = active.stroke.points.length;
  };

  private move = (event: PointerEvent) => {
    if (event.pointerType === "pen" && this.active?.pointerId === event.pointerId) {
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
      this.sample(event);
      this.finish();
    }
    if (this.contacts.delete(event.pointerId)) {
      this.showView(true);
    }
  };

  private finish() {
    const active = this.active;
    if (!active) {
      return;
    }
    this.clearInput();
    if (active.stroke.points.length === 0) {
      return;
    }
    const change: Edit | undefined =
      active.tool === "eraser"
        ? eraseAt(this.options.page().strokes, active.stroke.points)
        : { kind: "draw", stroke: active.stroke };
    if (change) {
      this.options.commit(change);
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
