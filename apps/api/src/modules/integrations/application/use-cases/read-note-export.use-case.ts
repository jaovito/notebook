import type { GrantSession } from "../ports/grant-session.port";
import type { GrantedDocuments } from "../ports/repositories/granted-document.repository";
import type { NotebookExportService } from "../services/notebook-export.service";

export function readNoteExport(
  jobs: Pick<NotebookExportService, "load">,
  docs: Pick<GrantedDocuments, "readScoped">,
  { grant, refresh }: GrantSession,
) {
  return async (jobId: string, chunkIndex: number) => {
    const artifact = await jobs.load(grant.id, jobId, chunkIndex);
    if (!artifact) {
      return null;
    }
    const { job, bytes } = artifact;
    await refresh("notes:export");
    if (
      job.expiresAt.getTime() <= Date.now() ||
      !(await docs.readScoped(
        grant.ownerId,
        job.documentId,
        grant.notebookIds,
        job.revision,
      ))
    ) {
      return null;
    }
    return {
      metadata: {
        jobId,
        status: job.state,
        sourceRevision: job.revision,
        expiresAt: job.expiresAt.toISOString(),
        contentType: "application/json",
        chunkCount: job.chunkCount,
        byteLength: job.totalBytes,
        sha256: job.digest,
      },
      bytes,
    };
  };
}
