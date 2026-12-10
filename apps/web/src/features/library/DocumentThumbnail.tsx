import type { InkStroke, NotebookPage } from "@caderno/document-model";
import { displayStroke } from "@shared/notebook";
import { useEffect, useRef, useState } from "react";

function fitSketch(strokes: InkStroke[]) {
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;

  const paths = strokes.map((stroke) => {
    const coordinates = [];
    for (const point of stroke.points) {
      left = Math.min(left, point.x - stroke.width);
      top = Math.min(top, point.y - stroke.width);
      right = Math.max(right, point.x + stroke.width);
      bottom = Math.max(bottom, point.y + stroke.width);
      coordinates.push(`${point.x.toFixed(1)},${point.y.toFixed(1)}`);
    }
    const line =
      coordinates.length > 1 ? coordinates.join(" ") : `${coordinates[0]} l0 .01`;
    return {
      id: stroke.id,
      d: `M${line}`,
      width: stroke.width,
      color: displayStroke(stroke, "var(--paper-ink)").color,
      highlight: stroke.tool === "highlighter",
    };
  });
  return {
    viewBox: `${left} ${top} ${Math.max(1, right - left)} ${Math.max(1, bottom - top)}`,
    paths,
  };
}

function Sketch({ strokes }: { strokes: InkStroke[] }) {
  const slot = useRef<SVGSVGElement>(null);
  const [sketch, setSketch] = useState<ReturnType<typeof fitSketch>>();
  useEffect(() => {
    const element = slot.current;
    if (!element) {
      return;
    }
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        observer.disconnect();
        setSketch(fitSketch(strokes));
      }
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [strokes]);
  return (
    <svg
      className="thumb-sketch"
      ref={slot}
      viewBox={sketch?.viewBox}
      fill="none"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {sketch?.paths.map((path) => (
        <path
          key={path.id}
          d={path.d}
          stroke={path.color}
          strokeWidth={path.width}
          opacity={path.highlight ? 0.42 : 1}
        />
      ))}
    </svg>
  );
}

export function DocumentThumbnail({
  page,
  pageCount,
  pdf,
}: {
  page: NotebookPage;
  pageCount: number;
  pdf: boolean;
}) {
  const snippet = page.texts.find((block) => block.text.trim())?.text;
  return (
    <span className="document-thumb" aria-hidden="true">
      <span className="note-card__thumb-paper" data-paper={pdf ? "blank" : "ruled"} />
      <span className="thumb-heading">
        <strong>{page.title}</strong>
        <span className="page-count" data-kind={pdf ? "pdf" : "note"}>
          {pdf && "PDF · "}
          {pageCount} {pageCount === 1 ? "page" : "pages"}
        </span>
      </span>
      {snippet && <span className="thumb-snippet">{snippet}</span>}
      {page.strokes.length > 0 && <Sketch strokes={page.strokes} />}
    </span>
  );
}
