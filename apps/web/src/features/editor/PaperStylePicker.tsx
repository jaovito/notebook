import { type PaperStyle, paperStyles } from "@notebook/document-model";

const paperLabels: Record<PaperStyle, string> = {
  ruled: "Ruled",
  blank: "Blank",
  grid: "Grid",
  dotted: "Dotted",
};

export function PaperStylePicker({
  paper,
  onChange,
}: {
  paper: PaperStyle | undefined;
  onChange: (style: PaperStyle) => void;
}) {
  if (!paper) {
    return null;
  }

  return (
    <label className="nb-paper-style">
      <span>Paper style</span>
      <select
        value={paper}
        onChange={(event) => onChange(event.currentTarget.value as PaperStyle)}
      >
        {paperStyles.map((style) => (
          <option key={style} value={style}>
            {paperLabels[style]}
          </option>
        ))}
      </select>
    </label>
  );
}
