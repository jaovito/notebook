import type { PagePreview } from "../ports/repositories/preview-job.repository";
import type { RevisionRepository } from "../ports/repositories/revision.repository";

export function readScopedPreview(
  records: Pick<RevisionRepository, "readScoped">,
  readPreview: (
    ownerId: string,
    documentId: string,
    revision: number,
    pageId: string,
  ) => Promise<PagePreview>,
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
    const preview = await readPreview(ownerId, id, revision, pageId);
    // A concurrent edit can move this note out of scope while its preview is read.
    return (await records.readScoped(ownerId, id, notebookIds, revision))
      ? preview
      : ({ status: "missing" } as const);
  };
}
