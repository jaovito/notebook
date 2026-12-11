import { z } from "zod";

const coordinate = z.number().finite().min(-16384).max(16384);
const point = z.object({
  x: coordinate,
  y: coordinate,
  pressure: z.number().min(0).max(1),
  time: z.number().nonnegative().optional(),
  tiltX: z.number().min(-90).max(90).optional(),
  tiltY: z.number().min(-90).max(90).optional(),
});

const identifier = z.string().min(1).max(128);
const title = z.string().trim().min(1).max(180);
const erasePath = z.object({
  radius: z.number().positive().max(80),
  points: z
    .array(z.object({ x: coordinate, y: coordinate }))
    .nonempty()
    .max(100000),
});

const stroke = z.object({
  id: identifier,
  tool: z.enum(["pen", "highlighter"]),
  color: z.string().regex(/^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i),
  width: z.number().positive().max(80),
  smoothing: z
    .object({ version: z.literal(1), amount: z.number().min(0).max(1) })
    .optional(),
  points: z.array(point).nonempty().max(100000),
  erasures: z.array(erasePath).max(100000).optional(),
});

const textBlock = z.object({
  id: identifier,
  x: coordinate,
  y: coordinate,
  text: z.string().max(32000),
  wrap: z.literal(true).optional(),
});

function uniqueIds(rows: { id: string }[]) {
  return new Set(rows.map((row) => row.id)).size === rows.length;
}

export const paperStyles = ["ruled", "blank", "grid", "dotted"] as const;
export type PaperStyle = (typeof paperStyles)[number];
export const maximumNotebookPages = 2000;

export const pageSchema = z.object({
  pdfPageIndex: z.number().int().nonnegative().max(1999).optional(),
  id: identifier,
  title,
  paper: z.enum(paperStyles).optional(),
  strokes: z.array(stroke).max(50000).refine(uniqueIds, "Duplicate object ID."),
  texts: z.array(textBlock).max(10000).refine(uniqueIds, "Duplicate object ID."),
});
export const documentSchema = z.object({
  schemaVersion: z.literal(1),
  pdfAssetId: z.uuid().optional(),
  id: z.uuid(),
  title,
  notebook: title,
  notebookId: z.uuid().optional(),
  folder: z.string().trim().min(1).max(180).optional(),
  favorite: z.boolean(),
  trashed: z.boolean(),
  pages: z
    .array(pageSchema)
    .nonempty()
    .max(maximumNotebookPages)
    .refine(uniqueIds, "Duplicate object ID."),
});
export type InkPoint = z.infer<typeof point>;
export type InkStroke = z.infer<typeof stroke>;
export type TextBlock = z.infer<typeof textBlock>;
export type NotebookPage = z.infer<typeof pageSchema>;
export type NotebookDocument = z.infer<typeof documentSchema>;

export function pagePaper(
  page: Pick<NotebookPage, "paper" | "pdfPageIndex">,
): PaperStyle {
  return page.pdfPageIndex === undefined ? (page.paper ?? "ruled") : "blank";
}

export const studyTextOrigin = { x: 80, y: 64 } as const;

export function alignStudyText(page: NotebookPage): NotebookPage {
  if (page.pdfPageIndex !== undefined) {
    return page;
  }

  // MCP-generated body and feedback blocks share the page ID. Older writers used x=40.
  const legacy = page.texts.find(
    (block) => block.id === page.id && block.x === 40 && block.y === studyTextOrigin.y,
  );
  if (!legacy) {
    return page;
  }

  return {
    ...page,
    texts: page.texts.map((block) =>
      block === legacy ? { ...block, x: studyTextOrigin.x } : block,
    ),
  };
}

export function createPage(name: string): NotebookPage {
  return { id: crypto.randomUUID(), title: name, strokes: [], texts: [] };
}

export function createNextPage(pages: readonly NotebookPage[]): NotebookPage {
  const titles = new Set(pages.map((page) => page.title));
  let number = pages.length + 1;
  while (titles.has(`Page ${number}`)) {
    number++;
  }

  return createPage(`Page ${number}`);
}

export function createDocument(name: string, notebook: string): NotebookDocument {
  return documentSchema.parse({
    schemaVersion: 1,
    id: crypto.randomUUID(),
    title: name,
    notebook,
    favorite: false,
    trashed: false,
    pages: [createPage("Page 1")],
  });
}
