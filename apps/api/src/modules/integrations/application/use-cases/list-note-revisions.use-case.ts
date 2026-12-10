import type { GrantSession } from "../ports/grant-session.port";
import type { GrantedDocumentQueries } from "../ports/repositories/granted-document.repository";

export function listNoteRevisions(
  docs: GrantedDocumentQueries,
  { grant, refresh }: GrantSession,
) {
  return async (noteId: string, before?: number) => {
    if (!(await docs.readScoped(grant.ownerId, noteId, grant.notebookIds))) {
      return null;
    }
    const page = await docs.history(grant.ownerId, noteId, before);
    const revisions = [];
    for (const item of page.revisions) {
      if (
        await docs.readScoped(grant.ownerId, noteId, grant.notebookIds, item.revision)
      ) {
        revisions.push(item);
      }
    }
    await refresh("notes:read");
    return { revisions, nextCursor: revisions.length ? page.nextCursor : null };
  };
}
