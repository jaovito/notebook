import type { GrantSession } from "../ports/grant-session.port";
import type { GrantedDocuments } from "../ports/repositories/granted-document.repository";
import type { NotebookExportService } from "../services/notebook-export.service";

export function requestNoteExport(
  jobs: Pick<NotebookExportService, "request">,
  docs: Pick<GrantedDocuments, "readScoped">,
  { grant, principal, refresh }: GrantSession,
) {
  return async (noteId: string, revision: number) => {
    const record = await docs.readScoped(
      grant.ownerId,
      noteId,
      grant.notebookIds,
      revision,
    );
    if (!record || record.document.trashed) {
      return null;
    }
    const job = await jobs.request(principal, grant.id, noteId, revision);
    await refresh("notes:export");
    return job
      ? {
          jobId: job.id,
          status: job.state,
          sourceRevision: job.revision,
          expiresAt: job.expiresAt.toISOString(),
        }
      : null;
  };
}
