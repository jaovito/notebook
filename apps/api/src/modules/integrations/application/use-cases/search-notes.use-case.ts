import type { GrantSession } from "../ports/grant-session.port";
import type {
  GrantedDocumentQueries,
  NoteRevision,
} from "../ports/repositories/granted-document.repository";

function snippets(records: NoteRevision[], query: string) {
  const needle = query.toLowerCase();
  const notes = [];
  for (const { document, revision } of records) {
    if (document.trashed) {
      continue;
    }
    const body = [
      document.title,
      ...document.pages.flatMap((page) => page.texts.map((block) => block.text)),
    ].join("\n");

    const index = body.toLowerCase().indexOf(needle);
    if (index !== -1) {
      notes.push({
        id: document.id,
        title: document.title,
        revision,
        snippet: body.slice(Math.max(0, index - 30), index + 150),
      });
    }
  }
  return notes;
}

export function searchNotes(
  docs: GrantedDocumentQueries,
  { grant, refresh }: GrantSession,
) {
  return async (query: string, notebookId?: string, after?: string) => {
    if (notebookId && !grant.notebookIds.includes(notebookId)) {
      return null;
    }
    const page = await docs.list(
      grant.ownerId,
      notebookId ? [notebookId] : grant.notebookIds,
      after,
    );

    const notes = snippets(page.documents, query);
    await refresh("notes:read");
    return { notes, nextCursor: page.nextCursor };
  };
}
