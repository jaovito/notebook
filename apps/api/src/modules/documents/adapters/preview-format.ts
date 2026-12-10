export const rendererVersion = 1;
export const jobChannel = "notebook_preview_jobs";

export function previewContext(
  ownerId: string,
  documentId: string,
  revision: number,
  pageIndex: number,
  renderer: number,
) {
  return {
    ownerId,
    objectId: JSON.stringify(["preview", documentId, pageIndex, renderer]),
    revision,
    purpose: "asset" as const,
  };
}
