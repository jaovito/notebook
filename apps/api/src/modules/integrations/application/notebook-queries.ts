import type { GrantedDocuments, GrantSession, NoteRevision } from "./notebook-ports";

interface RevisionSummary {
  revision: number;
  source: "owner" | "mcp";
  createdAt: Date;
}

interface Queries extends GrantedDocuments {
  history(
    ownerId: string,
    noteId: string,
    before?: number,
  ): Promise<{ revisions: RevisionSummary[]; nextCursor: number | null }>;
  pagePreviewScoped(
    ownerId: string,
    id: string,
    books: readonly string[],
    revision: number,
    pageId: string,
  ): Promise<
    { status: "missing" | "failed" | "pending" } | { status: "ready"; bytes: Uint8Array }
  >;
}
export type NotebookSamples = (
  ownerId: string,
  ids?: readonly string[],
) => Promise<{ id: string; documentId: string }[]>;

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

export function notebookQueries(
  docs: Queries,
  samples: NotebookSamples,
  { grant, refresh }: GrantSession,
) {
  const owner = grant.ownerId;
  const books = grant.notebookIds;

  async function listNotebooks(after: string | undefined, limit: number) {
    const ids = books
      .filter((id) => !after || id > after)
      .sort()
      .slice(0, limit + 1);

    const notebooks = [];
    for (const sample of await samples(owner, ids.slice(0, limit))) {
      const record = await docs.readScoped(owner, sample.documentId, books);
      if (record) {
        notebooks.push({ id: sample.id, name: record.document.notebook });
      }
    }
    await refresh("notebooks:read");
    return { notebooks, nextCursor: ids.length > limit ? ids[limit - 1] : null };
  }

  async function get(noteId: string, revision?: number) {
    const record = await docs.readScoped(owner, noteId, books, revision);
    await refresh("notes:read");
    return record && !record.document.trashed
      ? { ...record, transcription: "unavailable" }
      : null;
  }

  async function search(query: string, notebookId?: string, after?: string) {
    if (notebookId && !books.includes(notebookId)) {
      return null;
    }
    const page = await docs.list(owner, notebookId ? [notebookId] : books, after);
    const notes = snippets(page.documents, query);
    await refresh("notes:read");
    return { notes, nextCursor: page.nextCursor };
  }

  async function history(noteId: string, before?: number) {
    if (!(await docs.readScoped(owner, noteId, books))) {
      return null;
    }
    const page = await docs.history(owner, noteId, before);
    const revisions = [];
    for (const item of page.revisions) {
      if (await docs.readScoped(owner, noteId, books, item.revision)) {
        revisions.push(item);
      }
    }
    await refresh("notes:read");
    return { revisions, nextCursor: revisions.length ? page.nextCursor : null };
  }

  async function pageImage(noteId: string, revision: number, pageId: string) {
    const preview = await docs.pagePreviewScoped(owner, noteId, books, revision, pageId);
    await refresh("pages:read");
    return preview;
  }
  return { listNotebooks, get, search, history, pageImage };
}
