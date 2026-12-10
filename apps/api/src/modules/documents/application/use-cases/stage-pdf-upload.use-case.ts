import { InvalidPdf } from "../../domain/errors/invalid-pdf.error";
import {
  requirePageCount,
  requirePdfHeader,
} from "../../domain/policies/pdf-upload.policy";
import type { PdfContent } from "../ports/pdf-content.port";
import type {
  PdfAssetRepository,
  UploadState,
} from "../ports/repositories/pdf-asset.repository";

export function stagePdfUpload(
  repository: Pick<PdfAssetRepository, "uploadState" | "saveUpload">,
  content: PdfContent,
) {
  return async (
    owner: string,
    id: string,
    bytes: Uint8Array<ArrayBuffer>,
    timeline?: string,
  ): Promise<UploadState> => {
    requirePdfHeader(bytes);
    const digest = content.digest(bytes);
    const state = await repository.uploadState(owner, id, digest, bytes.byteLength);
    if (state !== "pending") {
      return state;
    }
    let pages: number;

    try {
      pages = await content.pageCount(bytes);
    } catch {
      throw new InvalidPdf("This PDF could not be opened.");
    }
    requirePageCount(pages);
    return repository.saveUpload(owner, id, bytes, digest, pages, timeline);
  };
}
