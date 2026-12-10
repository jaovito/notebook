import type { NotebookDocument } from "@notebook/document-model";

export interface NotebookLocation {
  folder: string;
  notebook: string;
}
export function locations(documents: NotebookDocument[]) {
  const groups = new Map<string, { names: Set<string>; count: number }>();
  for (const item of documents) {
    if (item.trashed) {
      continue;
    }
    const folder = item.folder ?? "Library";
    const group = groups.get(folder) ?? { names: new Set<string>(), count: 0 };
    group.names.add(item.notebook);
    group.count++;
    groups.set(folder, group);
  }
  return [...groups.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([folder, group]) => ({
      folder,
      names: [...group.names].sort(),
      count: group.count,
    }));
}
export function visibleDocuments(
  documents: NotebookDocument[],
  view: string,
  location: NotebookLocation | undefined,
  query: string,
) {
  const search = query.toLocaleLowerCase().trim();
  return documents.filter((item) => {
    if (item.trashed !== (view === "Trash") || (view === "Favorites" && !item.favorite)) {
      return false;
    }
    if (
      location &&
      (item.notebook !== location.notebook ||
        (item.folder ?? "Library") !== location.folder)
    ) {
      return false;
    }
    return (
      !search ||
      [
        item.title,
        item.notebook,
        item.folder,
        ...item.pages.flatMap((page) => [
          page.title,
          ...page.texts.map((block) => block.text),
        ]),
      ].some((text) => text?.toLocaleLowerCase().includes(search))
    );
  });
}

export function focusTextField(input: HTMLInputElement | null) {
  input?.focus();
}
