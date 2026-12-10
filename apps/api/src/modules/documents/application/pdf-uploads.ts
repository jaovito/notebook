import {
  assetLimit,
  type FinalizeResult,
  InvalidPdf,
  type UploadState,
} from "../domain/pdf-asset";

interface PdfUploads {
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
}

export function pdfUploads(
  repository: PdfUploads,
  hash: (bytes: Uint8Array) => string,
  inspect: (bytes: Uint8Array<ArrayBuffer>) => Promise<number>,
) {
  async function upload(
    owner: string,
    id: string,
    bytes: Uint8Array<ArrayBuffer>,
    timeline?: string,
  ): Promise<UploadState> {
    if (
      bytes.byteLength === 0 ||
      bytes.byteLength > assetLimit ||
      new TextDecoder().decode(bytes.subarray(0, 5)) !== "%PDF-"
    ) {
      throw new InvalidPdf("Expected a PDF up to 50 MiB.");
    }
    const digest = hash(bytes);
    const state = await repository.uploadState(owner, id, digest, bytes.byteLength);
    if (state !== "pending") {
      return state;
    }
    let pages: number;

    try {
      pages = await inspect(bytes);
    } catch {
      throw new InvalidPdf("This PDF could not be opened.");
    }
    if (pages < 1 || pages > 500) {
      throw new InvalidPdf("PDFs must contain 1 to 500 pages.");
    }
    return repository.saveUpload(owner, id, bytes, digest, pages, timeline);
  }

  async function put(
    owner: string,
    id: string,
    bytes: Uint8Array<ArrayBuffer>,
    timeline?: string,
  ): Promise<"stored" | "duplicate" | "conflict"> {
    if (bytes.byteLength < 1 || bytes.byteLength > assetLimit) {
      throw new InvalidPdf("Expected a PDF up to 50 MiB.");
    }
    const state = await repository.begin(
      owner,
      id,
      hash(bytes),
      bytes.byteLength,
      timeline,
    );
    if (state === "conflict") {
      return "conflict";
    }
    if (state === "finalized") {
      return "duplicate";
    }
    const uploaded = await upload(owner, id, bytes, timeline);
    if (uploaded === "finalized") {
      return "duplicate";
    }
    if (uploaded !== "uploaded") {
      return "conflict";
    }
    const finalized = await repository.finalize(owner, id, timeline);
    return finalized === "stored" || finalized === "duplicate" ? finalized : "conflict";
  }

  return {
    begin: repository.begin.bind(repository),
    finalize: repository.finalize.bind(repository),
    upload,
    put,
  };
}
