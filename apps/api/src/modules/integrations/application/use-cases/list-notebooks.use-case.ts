import type { GrantSession } from "../ports/grant-session.port";
import type {
  GrantedDocumentQueries,
  NotebookSamples,
} from "../ports/repositories/granted-document.repository";

export function listNotebooks(
  docs: GrantedDocumentQueries,
  { grant, refresh }: GrantSession,
  samples: NotebookSamples,
) {
  return async (after: string | undefined, limit: number) => {
    const ids = grant.notebookIds
      .filter((id) => !after || id > after)
      .sort()
      .slice(0, limit + 1);

    const notebooks = [];
    for (const sample of await samples(grant.ownerId, ids.slice(0, limit))) {
      const record = await docs.readScoped(
        grant.ownerId,
        sample.documentId,
        grant.notebookIds,
      );
      if (record) {
        notebooks.push({ id: sample.id, name: record.document.notebook });
      }
    }
    await refresh("notebooks:read");
    return { notebooks, nextCursor: ids.length > limit ? ids[limit - 1] : null };
  };
}
