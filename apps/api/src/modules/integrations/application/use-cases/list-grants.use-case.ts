import type { GrantRepository } from "../ports/repositories/grant.repository";
import type {
  NotebookSamples,
  NoteRevision,
} from "../ports/repositories/granted-document.repository";

export function listGrants(
  repository: Pick<GrantRepository, "list">,
  samples: NotebookSamples,
  docs: { read(ownerId: string, id: string): Promise<NoteRevision | null> },
) {
  return async (ownerId: string) => {
    const notebooks = [];
    for (const sample of await samples(ownerId)) {
      const record = await docs.read(ownerId, sample.documentId);
      if (record) {
        notebooks.push({ id: sample.id, name: record.document.notebook });
      }
    }
    return { notebooks, grants: await repository.list(ownerId) };
  };
}
