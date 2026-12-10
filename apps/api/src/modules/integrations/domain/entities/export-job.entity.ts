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
