import { defaultPenColor } from "@shared/notebook";
import { useId } from "react";
import type { EraserMode } from "./edits";
import type { Tool } from "./surface";

// These are document colors from the Open Design pen palette.
const penColors = [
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

interface InkSettings {
  penColor: string;
  smoothing: number;
  eraserMode: EraserMode;
}

const defaults: InkSettings = {
  penColor: defaultPenColor,
  smoothing: 0.5,
  eraserMode: "partial",
};

export function readInkSettings(raw: string | null): InkSettings {
  if (!raw) {
    return defaults;
  }
  try {
    const stored = JSON.parse(raw);
    return {
      penColor:
        penColors.find((color) => color.value === stored?.penColor)?.value ??
        defaults.penColor,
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
  correctShape: () => void;
}

export function InkControls({ tool, settings, onChange, correctShape }: Props) {
  const labelId = useId();
  if (tool === "eraser") {
    return (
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
    );
  }
  return (
    <div className="nb-ink-controls">
      {tool === "pen" && (
        <fieldset className="nb-ink-colors" aria-labelledby={labelId}>
          <span id={labelId} className="nb-pen-color-label">
            Pen color
          </span>
          {penColors.map(({ name, value }) => (
            <button
              key={value}
              type="button"
              aria-label={name}
              title={name}
              aria-pressed={settings.penColor === value}
              onClick={() => onChange({ ...settings, penColor: value })}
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
      {tool === "pen" && (
        <button type="button" title="Correct the last pen stroke" onClick={correctShape}>
          Correct shape
        </button>
      )}
    </div>
  );
}
