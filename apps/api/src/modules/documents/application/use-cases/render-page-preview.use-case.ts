import type { PreviewRenderer } from "../ports/preview-renderer.port";
import type { PdfAssetRepository } from "../ports/repositories/pdf-asset.repository";
import type { PreviewLease } from "../ports/repositories/preview-job.repository";
import type { RevisionRepository } from "../ports/repositories/revision.repository";

export function renderPagePreview(
  records: Pick<RevisionRepository, "read">,
  assets: Pick<PdfAssetRepository, "get">,
  renderer: PreviewRenderer,
) {
  return async (job: PreviewLease) => {
    const revision = await records.read(job.ownerId, job.documentId, job.revision);
    const document = revision?.document;
    const page = document?.pages[job.pageIndex];
    if (!document || !page || job.renderer !== renderer.version) {
      throw new Error("Unsupported preview source.");
    }
    const pdf =
      page.pdfPageIndex !== undefined && document.pdfAssetId
        ? await assets.get(job.ownerId, document.pdfAssetId)
        : null;
    return renderer.render(page, pdf);
  };
}
