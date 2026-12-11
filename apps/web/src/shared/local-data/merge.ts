import {
  maximumNotebookPages,
  type NotebookDocument,
  type NotebookPage,
} from "@notebook/document-model";

class ConflictingEdit extends Error {}
function equal(left: unknown, right: unknown) {
  return JSON.stringify(left) === JSON.stringify(right);
}
function select<T>(base: T, local: T, remote: T): T {
  if (equal(local, remote) || equal(remote, base)) {
    return local;
  }
  if (equal(local, base)) {
    return remote;
  }
  throw new ConflictingEdit();
}
function mergeList<T extends { id: string }>(
  base: T[],
  local: T[],
  remote: T[],
  merge?: (base: T, local: T, remote: T) => T,
): T[] {
  const original = new Map(base.map((value) => [value.id, value]));
  const mine = new Map(local.map((value) => [value.id, value]));
  const theirs = new Map(remote.map((value) => [value.id, value]));
  const shared = (values: T[]) =>
    values
      .filter((v) => original.has(v.id) && mine.has(v.id) && theirs.has(v.id))
      .map((v) => v.id);

  const order = select(shared(base), shared(local), shared(remote));
  const ids = new Set([...order, ...remote.map((v) => v.id), ...local.map((v) => v.id)]);
  const result: T[] = [];
  for (const id of ids) {
    const ancestor = original.get(id);
    const left = mine.get(id);
    const right = theirs.get(id);
    const item =
      merge && ancestor && left && right
        ? merge(ancestor, left, right)
        : select(ancestor, left, right);
    if (item) {
      result.push(item);
    }
  }
  return result;
}
function mergePage(
  base: NotebookPage,
  local: NotebookPage,
  remote: NotebookPage,
): NotebookPage {
  return {
    ...select(
      { ...base, strokes: [], texts: [] },
      { ...local, strokes: [], texts: [] },
      { ...remote, strokes: [], texts: [] },
    ),
    strokes: mergeList(base.strokes, local.strokes, remote.strokes),
    texts: mergeList(base.texts, local.texts, remote.texts),
  };
}
function location({ notebook, notebookId, folder }: NotebookDocument) {
  return { notebook, notebookId, folder };
}
export function reconcile(
  base: NotebookDocument | undefined,
  local: NotebookDocument,
  remote: NotebookDocument,
): NotebookDocument | undefined {
  if (equal(local, remote)) {
    return local;
  }
  if (!base) {
    return undefined;
  }
  if (equal(base, local)) {
    return remote;
  }
  if (equal(base, remote)) {
    return local;
  }
  if (local.trashed !== remote.trashed) {
    return undefined;
  }
  try {
    const pages = mergeList(base.pages, local.pages, remote.pages, mergePage);
    if (!pages.length || pages.length > maximumNotebookPages) {
      return undefined;
    }

    return {
      ...remote,
      title: select(base.title, local.title, remote.title),
      ...select(location(base), location(local), location(remote)),
      pdfAssetId: select(base.pdfAssetId, local.pdfAssetId, remote.pdfAssetId),
      favorite: select(base.favorite, local.favorite, remote.favorite),
      pages,
    };
  } catch (error) {
    if (error instanceof ConflictingEdit) {
      return undefined;
    }
    throw error;
  }
}
