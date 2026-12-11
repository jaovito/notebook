import {
  type NotebookPage,
  studyTextOrigin,
  type TextBlock,
} from "@notebook/document-model";
import {
  pageTextFont,
  regularPage,
  ruledLineHeight,
  textWidth,
  wrapParagraph,
} from "@notebook/document-model/render";

function splitText(context: CanvasRenderingContext2D, block: TextBlock) {
  const width = textWidth(block, regularPage);

  const rows = block.text.split("\n").flatMap((paragraph, index, paragraphs) => {
    const lines = wrapParagraph(context, paragraph, width);
    if (index < paragraphs.length - 1) {
      lines[lines.length - 1] += "\n";
    }

    return lines;
  });

  if (rows.at(-1) === "") {
    rows.pop();
  }

  const rowsPerPage = Math.floor((regularPage.height - block.y) / ruledLineHeight) - 1;
  const parts: string[] = [];
  for (let row = 0; row < rows.length; row += rowsPerPage) {
    parts.push(rows.slice(row, row + rowsPerPage).join(""));
  }

  return parts;
}

export function studyPages(pages: NotebookPage[]): NotebookPage[] {
  const context = document.createElement("canvas").getContext("2d");
  if (!context) {
    return pages;
  }

  context.font = pageTextFont;

  const usedIds = new Set(pages.map((page) => page.id));

  const expanded = pages.flatMap((page) => {
    const [block] = page.texts;
    // MCP note bodies and feedback are stored as a single block with the page ID.
    if (
      page.pdfPageIndex !== undefined ||
      page.texts.length !== 1 ||
      block?.id !== page.id ||
      block.x !== studyTextOrigin.x ||
      block.y !== studyTextOrigin.y
    ) {
      return [page];
    }

    const parts = splitText(context, block);
    if (parts.length <= 1) {
      return [page];
    }

    let continuation = 0;
    return parts.map((text, index) => {
      if (index === 0) {
        return { ...page, texts: [{ ...block, text }] };
      }

      let id: string;
      do {
        id = `${page.id.slice(0, 100)}-text-${++continuation}`;
      } while (usedIds.has(id));

      usedIds.add(id);

      return {
        id,
        title: `${page.title.slice(0, 168)} (continued)`,
        paper: page.paper,
        strokes: [],
        texts: [{ ...block, id, text }],
      };
    });
  });

  return expanded.length === pages.length ? pages : expanded;
}
