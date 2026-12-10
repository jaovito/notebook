import type { Revision } from "../domain/revision";

interface ScopedRevisionReader {
  readScoped(
    ownerId: string,
    id: string,
    notebookIds: readonly string[],
    revision: number,
  ): Promise<Revision | null>;
}

interface PreviewReader {
  read(
    ownerId: string,
    id: string,
    revision: number,
    pageId: string,
  ): Promise<
    { status: "failed" | "missing" | "pending" } | { status: "ready"; bytes: Uint8Array }
  >;
}

export function readScopedPreview(
  records: ScopedRevisionReader,
  previews: PreviewReader,
) {
  return async (
    ownerId: string,
    id: string,
    notebookIds: readonly string[],
    revision: number,
    pageId: string,
  ) => {
    if (!(await records.readScoped(ownerId, id, notebookIds, revision))) {
      return { status: "missing" } as const;
    }
    const preview = await previews.read(ownerId, id, revision, pageId);
    // A concurrent edit can move this note out of scope while its preview is read.
    return (await records.readScoped(ownerId, id, notebookIds, revision))
      ? preview
      : ({ status: "missing" } as const);
  };
}
