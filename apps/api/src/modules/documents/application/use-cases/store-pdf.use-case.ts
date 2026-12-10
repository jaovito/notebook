import { requirePdfSize } from "../../domain/policies/pdf-upload.policy";
import type { PdfContent } from "../ports/pdf-content.port";
import type {
  PdfAssetRepository,
  UploadState,
} from "../ports/repositories/pdf-asset.repository";

export function storePdf(
  repository: Pick<PdfAssetRepository, "begin" | "finalize">,
  digest: PdfContent["digest"],
  upload: (
    owner: string,
    id: string,
    bytes: Uint8Array<ArrayBuffer>,
    timeline?: string,
  ) => Promise<UploadState>,
) {
  return async (
    owner: string,
    id: string,
    bytes: Uint8Array<ArrayBuffer>,
    timeline?: string,
  ): Promise<"stored" | "duplicate" | "conflict"> => {
    requirePdfSize(bytes);
    const state = await repository.begin(
      owner,
      id,
      digest(bytes),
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
  };
}
