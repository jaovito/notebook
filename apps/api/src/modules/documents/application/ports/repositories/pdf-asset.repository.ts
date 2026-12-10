export type UploadState = "pending" | "uploaded" | "finalized" | "conflict" | "missing";
export type FinalizeResult = "stored" | "duplicate" | "missing" | "incomplete";

export interface PdfAssetRepository {
  begin(
    owner: string,
    id: string,
    digest: string,
    bytes: number,
    timeline?: string,
  ): Promise<Exclude<UploadState, "missing">>;
  uploadState(
    owner: string,
    id: string,
    digest: string,
    byteLength: number,
  ): Promise<UploadState>;
  saveUpload(
    owner: string,
    id: string,
    bytes: Uint8Array<ArrayBuffer>,
    digest: string,
    pages: number,
    timeline?: string,
  ): Promise<UploadState>;
  finalize(owner: string, id: string, timeline?: string): Promise<FinalizeResult>;
  get(ownerId: string, id: string): Promise<Uint8Array<ArrayBuffer> | null>;
  collectExpired(): Promise<void>;
}
