import type {
  PagePreview,
  PreviewJobRepository,
} from "../ports/repositories/preview-job.repository";
import type { RevisionRepository } from "../ports/repositories/revision.repository";

export function readPagePreview(
  records: Pick<RevisionRepository, "read">,
  previews: Pick<PreviewJobRepository, "readPage">,
) {
  return async (
    ownerId: string,
    documentId: string,
    revision: number,
    pageId: string,
  ): Promise<PagePreview> => {
    const source = await records.read(ownerId, documentId, revision);
    const index = source?.document.pages.findIndex((page) => page.id === pageId) ?? -1;
    if (index < 0 || source?.document.trashed) {
      return { status: "missing" };
    }
    return previews.readPage(ownerId, documentId, revision, index);
  };
}
