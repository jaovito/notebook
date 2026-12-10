export interface ExportJob {
  id: string;
  ownerId: string;
  documentId: string;
  grantId: string;
  revision: number;
  state: "pending" | "running" | "ready" | "failed";
  expiresAt: Date;
  digest: string | null;
  totalBytes: number | null;
  chunkCount: number | null;
  lease: string | null;
}

export function exportContext(
  job: Pick<ExportJob, "ownerId" | "id" | "revision">,
  index: number,
) {
  return {
    purpose: "asset" as const,
    ownerId: job.ownerId,
    objectId: `mcp-export/${job.id}/${index}`,
    revision: job.revision,
  };
}
