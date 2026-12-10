import type { Revision } from "../../domain/entities/revision.entity";
import type { Operation, PushResult } from "../dtos/commit-revision.dto";
import type {
  PdfAssetRepository,
  UploadState,
} from "./repositories/pdf-asset.repository";
import type {
  PagePreview,
  PreviewJobRepository,
} from "./repositories/preview-job.repository";
import type { RevisionRepository } from "./repositories/revision.repository";

interface AssetOperations extends Pick<PdfAssetRepository, "begin" | "finalize"> {
  upload(
    ownerId: string,
    id: string,
    bytes: Uint8Array<ArrayBuffer>,
    timeline?: string,
  ): Promise<UploadState>;
  put(
    ownerId: string,
    id: string,
    bytes: Uint8Array<ArrayBuffer>,
    timeline?: string,
  ): Promise<"stored" | "duplicate" | "conflict">;
}

export interface DocumentOperations extends Pick<RevisionRepository, "read" | "history"> {
  timeline(): Promise<string>;
  syncBase(
    ownerId: string,
    id: string,
    revision: number,
    timeline: string,
  ): Promise<Revision | null>;
  syncChanges(
    ownerId: string,
    cursor: string,
    timeline: string,
  ): ReturnType<RevisionRepository["changes"]>;
  syncWrite(ownerId: string, operation: Operation, timeline: string): Promise<PushResult>;
  syncBatch(
    ownerId: string,
    operations: Operation[],
    timeline: string,
  ): Promise<(PushResult & { operationId: string })[]>;
  readAsset(
    ownerId: string,
    id: string,
    timeline?: string,
  ): ReturnType<PdfAssetRepository["get"]>;
  pagePreview(
    ownerId: string,
    id: string,
    revision: number,
    pageId: string,
  ): Promise<PagePreview>;
  status: PreviewJobRepository["status"];
  assets: AssetOperations;
}
