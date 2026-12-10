export interface PreviewLease {
  jobId: string;
  ownerId: string;
  documentId: string;
  revision: number;
  renderer: number;
  pageIndex: number;
  leaseToken: string;
}

export type PagePreview =
  | { status: "missing" | "pending" | "failed" }
  | { status: "ready"; bytes: Uint8Array };
export interface PreviewQueueStatus {
  pending: number;
  running: number;
  dead: number;
  oldestWaitSeconds: number | null;
  lastSuccessfulRenderAt: string | null;
}

export interface PreviewJobRepository {
  dispatch(): Promise<void>;
  status(ownerId: string): Promise<PreviewQueueStatus>;
  claim(): Promise<PreviewLease | null>;
  renew(job: PreviewLease): Promise<void>;
  retry(job: PreviewLease): Promise<void>;
  finish(job: PreviewLease, bytes: Uint8Array): Promise<boolean>;
  readPage(
    ownerId: string,
    documentId: string,
    revision: number,
    index: number,
  ): Promise<PagePreview>;
}
