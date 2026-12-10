import type { GrantSession } from "../ports/grant-session.port";
import type { GrantedDocumentQueries } from "../ports/repositories/granted-document.repository";

export function getPagePreview(
  docs: GrantedDocumentQueries,
  { grant, refresh }: GrantSession,
) {
  return async (noteId: string, revision: number, pageId: string) => {
    const preview = await docs.pagePreviewScoped(
      grant.ownerId,
      noteId,
      grant.notebookIds,
      revision,
      pageId,
    );
    await refresh("pages:read");
    return preview;
  };
}
