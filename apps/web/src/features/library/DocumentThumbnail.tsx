import { type InkStroke, type NotebookPage, pagePaper } from "@notebook/document-model";
import { highlighterOpacity, renderedStroke } from "@notebook/document-model/render";
import { displayStroke } from "@shared/notebook";
import { Fragment, useEffect, useId, useRef, useState } from "react";

function eraseMasks(stroke: InkStroke) {
  const paths = new Map<number, string[]>();
  for (const erasure of stroke.erasures ?? []) {
    const subpaths = paths.get(erasure.radius) ?? [];
    const points = erasure.points.map(({ x, y }) => `${x},${y}`).join(" ");
    subpaths.push(`M${points}${erasure.points.length === 1 ? "l0 0" : ""}`);
    paths.set(erasure.radius, subpaths);
  }
  return Array.from(paths, ([radius, subpaths]) => ({ radius, d: subpaths.join(" ") }));
}

function fitSketch(strokes: InkStroke[]) {
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;

  const paths = strokes.map((stroke) => {
    const coordinates = [];
    for (const point of renderedStroke(stroke).points) {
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
      erasures: eraseMasks(stroke),
    };
  });

  const bounds = {
    x: left,
    y: top,
    width: Math.max(1, right - left),
    height: Math.max(1, bottom - top),
  };
  return {
    bounds,
    viewBox: `${bounds.x} ${bounds.y} ${bounds.width} ${bounds.height}`,
    paths,
  };
}

function Sketch({ strokes }: { strokes: InkStroke[] }) {
  const prefix = useId();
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
      {sketch?.paths.map((path, index) => {
        const maskId = path.erasures.length ? `${prefix}-ink-${index}` : undefined;
        return (
          <Fragment key={path.id}>
            {maskId && (
              <mask id={maskId} maskUnits="userSpaceOnUse" {...sketch.bounds}>
                <rect {...sketch.bounds} fill="white" />
                {path.erasures.map(({ radius, d }) => (
                  <path
                    key={radius}
                    d={d}
                    fill="none"
                    stroke="black"
                    strokeWidth={2 * radius}
                  />
                ))}
              </mask>
            )}
            <path
              d={path.d}
              stroke={path.color}
              strokeWidth={path.width}
              mask={maskId ? `url(#${maskId})` : undefined}
              opacity={path.highlight ? highlighterOpacity : 1}
            />
          </Fragment>
        );
      })}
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
      <span className="note-card__thumb-paper" data-paper={pagePaper(page)} />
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
