import type { GrantSession } from "../ports/grant-session.port";
import type { GrantedDocumentQueries } from "../ports/repositories/granted-document.repository";

export function getNote(docs: GrantedDocumentQueries, { grant, refresh }: GrantSession) {
  return async (noteId: string, revision?: number) => {
    const record = await docs.readScoped(
      grant.ownerId,
      noteId,
      grant.notebookIds,
      revision,
    );
    await refresh("notes:read");
    return record && !record.document.trashed
      ? { ...record, transcription: "unavailable" }
      : null;
  };
}
