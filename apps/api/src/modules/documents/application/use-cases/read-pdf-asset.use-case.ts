import type { PdfAssetRepository } from "../ports/repositories/pdf-asset.repository";
import type { TimelineRepository } from "../ports/repositories/timeline.repository";

export function readPdfAsset(
  repository: TimelineRepository,
  assets: Pick<PdfAssetRepository, "get">,
  ownerId: string,
  id: string,
  timeline?: string,
) {
  return timeline
    ? repository.guardedRead(timeline, (_, reader) => reader.get(ownerId, id))
    : assets.get(ownerId, id);
}
