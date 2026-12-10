import type { NotebookDocument, NotebookPage } from "@notebook/document-model";

export interface BlockEdit {
  blockId: string;
  text: string;
}

export function replaceText(page: NotebookPage, edits: BlockEdit[]): NotebookPage | null {
  const replacements = new Map(edits.map((edit) => [edit.blockId, edit.text]));

  const texts = page.texts.map((block) => {
    const replacement = replacements.get(block.id);
    if (replacement === undefined) {
      return block;
    }
    replacements.delete(block.id);
    return { ...block, text: replacement };
  });
  return replacements.size ? null : { ...page, texts };
}

export function updatePage(
  note: NotebookDocument,
  pageId: string,
  update: (page: NotebookPage) => NotebookPage | null,
): NotebookDocument | null {
  const index = note.pages.findIndex((page) => page.id === pageId);
  const page = note.pages[index];
  const changed = page && update(page);
  if (!changed) {
    return null;
  }
  return { ...note, pages: note.pages.with(index, changed) };
}
