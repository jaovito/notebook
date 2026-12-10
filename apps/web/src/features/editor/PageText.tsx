import { type PageSize, paintText, textLineHeight } from "@caderno/document-model/render";
import type { TextBlock } from "@shared/notebook";
import { useLayoutEffect, useRef } from "react";
import { prepareCanvas } from "./paint";

interface Props {
  texts: readonly TextBlock[];
  size: PageSize;
  color: string | undefined;
}

// Text sits above both ink layers, as it does in page and PDF exports.
export function PageText({ texts, size, color }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const element = canvas.current;
    if (!element) {
      return;
    }
    // Reserve a Retina bitmap only down to the last occupied line.
    let bottom = 1;
    for (const block of texts) {
      bottom = Math.max(bottom, block.y + textLineHeight * block.text.split("\n").length);
    }
    const height = Math.min(size.height, Math.ceil(bottom));
    element.style.height = `${height}px`;
    const context = prepareCanvas(element, window.devicePixelRatio, {
      width: size.width,
      height,
    });
    let current = true;
    function render() {
      if (current) {
        context.clearRect(0, 0, size.width, height);
        paintText(context, texts, size, color);
      }
    }
    render();
    if (!document.fonts.check('18px "Notebook Sans"')) {
      void document.fonts.load('18px "Notebook Sans"').then(render, () => {});
    }
    return () => {
      current = false;
    };
  }, [texts, size, color]);

  return texts.length ? (
    <canvas ref={canvas} className="nb-page-text" data-testid="page-text-canvas" inert />
  ) : null;
}
