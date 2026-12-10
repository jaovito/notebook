import type { PdfAssetRepository } from "./pdf-asset.repository";
import type { RevisionRepository } from "./revision.repository";

export interface TimelineRepository {
  guardedRead<T>(
    expected: string,
    read: (
      records: Pick<RevisionRepository, "read" | "changes">,
      assets: Pick<PdfAssetRepository, "get">,
    ) => Promise<T>,
  ): Promise<T>;
}
