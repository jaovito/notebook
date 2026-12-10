import { defaultPenColor } from "@shared/notebook";
import { useId } from "react";
import type { EraserMode } from "./edits";
import { type ShapeKind, shapeOptions } from "./shape-tool";
import type { Tool } from "./surface";

// These are document colors from the Open Design pen palette.
const inkPalette = [
  { name: "Ink", value: defaultPenColor },
  { name: "Blue", value: "#096cdc" },
  { name: "Green", value: "#1a7f37" },
  { name: "Red", value: "#ce222d" },
  { name: "Violet", value: "#7340d1" },
] as const;

const smoothingLevels = [
  { name: "Off", value: 0 },
  { name: "Light", value: 0.25 },
  { name: "Medium", value: 0.5 },
  { name: "Strong", value: 1 },
] as const;

const penWidths = [1.8, 3, 4.6, 6.5] as const;
const eraserWidths = [10, 18, 30, 44] as const;
const eraserDots = [8, 12, 16, 20] as const;
const sizeNames = ["Fine", "Medium", "Broad", "Extra broad"] as const;
const eraserNames = ["Small", "Medium", "Large", "Extra large"] as const;
const shapeLabels: Record<ShapeKind, string> = {
  square: "Square",
  rectangle: "Rectangle",
  arrow: "Arrow",
  triangle: "Triangle",
  circle: "Circle",
};

interface InkSettings {
  penColor: string;
  shapeColor: string;
  penWidth: number;
  eraserWidth: number;
  shape: ShapeKind;
  smoothing: number;
  eraserMode: EraserMode;
}

const defaults: InkSettings = {
  penColor: defaultPenColor,
  shapeColor: defaultPenColor,
  penWidth: penWidths[1],
  eraserWidth: eraserWidths[1],
  shape: "square",
  smoothing: 0.5,
  eraserMode: "partial",
};

export function readInkSettings(raw: string | null): InkSettings {
  if (!raw) {
    return defaults;
  }
  try {
    const stored = JSON.parse(raw);
    const penColor =
      inkPalette.find((color) => color.value === stored?.penColor)?.value ??
      defaults.penColor;

    return {
      penColor,
      shapeColor:
        inkPalette.find((color) => color.value === stored?.shapeColor)?.value ?? penColor,
      penWidth:
        penWidths.find((width) => width === stored?.penWidth) ?? defaults.penWidth,
      eraserWidth:
        eraserWidths.find((width) => width === stored?.eraserWidth) ??
        defaults.eraserWidth,
      shape: shapeOptions.find((kind) => kind === stored?.shape) ?? defaults.shape,
      smoothing:
        smoothingLevels.find((level) => level.value === stored?.smoothing)?.value ??
        defaults.smoothing,
      eraserMode: stored?.eraserMode === "stroke" ? "stroke" : "partial",
    };
  } catch {
    return defaults;
  }
}

interface Props {
  tool: Tool;
  settings: InkSettings;
  onChange: (settings: InkSettings) => void;
}

function SizeOptions({
  eraser,
  value,
  choose,
}: {
  eraser: boolean;
  value: number;
  choose: (size: number) => void;
}) {
  const widths = eraser ? eraserWidths : penWidths;
  const names = eraser ? eraserNames : sizeNames;
  const label = eraser ? "Eraser size" : "Pen size";
  return (
    <fieldset className="nb-size-options" aria-label={label}>
      <span aria-hidden="true">{label}</span>
      {widths.map((width, index) => {
        const size = eraser ? eraserDots[index] : 3 + width * 2;
        return (
          <button
            key={width}
            type="button"
            aria-label={names[index]}
            title={names[index]}
            aria-pressed={width === value}
            onClick={() => choose(width)}
          >
            <span
              className={eraser ? "nb-size-ring" : "nb-size-dot"}
              style={{ width: size, height: size }}
            />
          </button>
        );
      })}
    </fieldset>
  );
}

function ShapeOptions({ settings, onChange }: Pick<Props, "settings" | "onChange">) {
  return (
    <fieldset className="nb-eraser-modes" aria-label="Shape">
      {shapeOptions.map((shape) => (
        <button
          key={shape}
          type="button"
          aria-pressed={settings.shape === shape}
          onClick={() => onChange({ ...settings, shape })}
        >
          {shapeLabels[shape]}
        </button>
      ))}
    </fieldset>
  );
}

function ColorOptions({
  label,
  selected,
  choose,
}: {
  label: string;
  selected: string;
  choose: (color: string) => void;
}) {
  const labelId = useId();

  return (
    <fieldset className="nb-ink-colors" aria-labelledby={labelId}>
      <span id={labelId} className="nb-ink-color-label">
        {label}
      </span>
      {inkPalette.map(({ name, value }) => (
        <button
          key={value}
          type="button"
          aria-label={name}
          title={name}
          aria-pressed={selected === value}
          onClick={() => choose(value)}
        >
          <span
            className="nb-ink-swatch"
            style={{
              backgroundColor: value === defaultPenColor ? "var(--paper-ink)" : value,
            }}
          />
        </button>
      ))}
    </fieldset>
  );
}

export function InkControls({ tool, settings, onChange }: Props) {
  if (tool === "shapes") {
    return (
      <div className="nb-ink-controls">
        <ShapeOptions settings={settings} onChange={onChange} />
        <ColorOptions
          label="Shape color"
          selected={settings.shapeColor}
          choose={(shapeColor) => onChange({ ...settings, shapeColor })}
        />
      </div>
    );
  }
  if (tool === "eraser") {
    return (
      <div className="nb-ink-controls">
        <SizeOptions
          eraser
          value={settings.eraserWidth}
          choose={(eraserWidth) => onChange({ ...settings, eraserWidth })}
        />
        <fieldset className="nb-eraser-modes" aria-label="Eraser mode">
          {(["partial", "stroke"] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              aria-pressed={mode === settings.eraserMode}
              onClick={() => onChange({ ...settings, eraserMode: mode })}
            >
              {mode === "partial" ? "Partial" : "Whole stroke"}
            </button>
          ))}
        </fieldset>
      </div>
    );
  }
  return (
    <div className="nb-ink-controls">
      {tool === "pen" && (
        <ColorOptions
          label="Pen color"
          selected={settings.penColor}
          choose={(penColor) => onChange({ ...settings, penColor })}
        />
      )}
      {tool === "pen" && (
        <SizeOptions
          eraser={false}
          value={settings.penWidth}
          choose={(penWidth) => onChange({ ...settings, penWidth })}
        />
      )}
      <label className="nb-smoothing">
        Smoothing
        <select
          value={settings.smoothing}
          onChange={(event) =>
            onChange({ ...settings, smoothing: Number(event.target.value) })
          }
        >
          {smoothingLevels.map(({ name, value }) => (
            <option key={value} value={value}>
              {name}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}
