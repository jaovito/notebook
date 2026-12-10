import type { ExportNotebook } from "./export-notebook";
import type { GrantedDocuments, GrantSession } from "./notebook-ports";

export function grantedExports(
  jobs: Pick<ExportNotebook, "request" | "load">,
  docs: Pick<GrantedDocuments, "readScoped">,
  { grant, principal, refresh }: GrantSession,
) {
  const scope = "notes:export";

  async function request(noteId: string, revision: number) {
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
    await refresh(scope);
    return job
      ? {
          jobId: job.id,
          status: job.state,
          sourceRevision: job.revision,
          expiresAt: job.expiresAt.toISOString(),
        }
      : null;
  }

  async function load(jobId: string, chunkIndex: number) {
    const artifact = await jobs.load(grant.id, jobId, chunkIndex);
    if (!artifact) {
      return null;
    }
    const { job, bytes } = artifact;
    await refresh(scope);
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
  }

  return { request, load };
}
