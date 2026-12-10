import {
  type PageSize,
  pageTextFont,
  pageTextTop,
  paintText,
  ruledLineHeight,
  textLineHeight,
  textLines,
} from "@notebook/document-model/render";
import type { TextBlock } from "@shared/notebook";
import { useLayoutEffect, useRef } from "react";
import { prepareCanvas } from "./paint";

interface Props {
  texts: readonly TextBlock[];
  size: PageSize;
  color: string | undefined;
  ruled: boolean;
}

// Text sits above both ink layers, as it does in page and PDF exports.
export function PageText({ texts, size, color, ruled }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);

  useLayoutEffect(() => {
    const element = canvas.current;
    if (!element) {
      return;
    }
    const measure = element.getContext("2d");
    if (!measure) {
      return;
    }
    let current = true;
    function render() {
      if (!current || !element || !measure) {
        return;
      }
      // Keep the bitmap tall enough for soft-wrapped lines after font loading.
      measure.font = pageTextFont;
      const lineHeight = ruled ? ruledLineHeight : textLineHeight;
      let bottom = 1;
      for (const block of texts) {
        bottom = Math.max(
          bottom,
          pageTextTop(block.y, ruled) +
            lineHeight * textLines(measure, block, size).length,
        );
      }
      const height = Math.min(size.height, Math.ceil(bottom));
      element.style.height = `${height}px`;
      const context = prepareCanvas(element, window.devicePixelRatio, {
        width: size.width,
        height,
      });
      context.clearRect(0, 0, size.width, height);
      paintText(context, texts, size, color, ruled);
    }
    render();
    if (!document.fonts.check('18px "Notebook Sans"')) {
      void document.fonts.load('18px "Notebook Sans"').then(render, () => {});
    }
    return () => {
      current = false;
    };
  }, [texts, size, color, ruled]);

  return texts.length ? (
    <canvas ref={canvas} className="nb-page-text" data-testid="page-text-canvas" inert />
  ) : null;
}
