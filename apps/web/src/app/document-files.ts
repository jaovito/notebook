import {
  createDocument,
  createPage,
  documentSchema,
  type NotebookDocument,
} from "@notebook/document-model";
import type { Vault } from "@shared/local-data";

function saveFile(name: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name.replace(/[\\/]/g, "-");
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 5000);
}
export async function importFile(
  file: File,
  vault: Vault,
  notebook: string,
): Promise<NotebookDocument> {
  const originalPdf =
    file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");

  const limit = originalPdf ? 50 : 80;
  if (file.size > limit * 1024 * 1024) {
    throw new Error(`File exceeds the ${limit} MiB limit.`);
  }
  if (originalPdf) {
    const { loadPdf } = await import("@features/pdf");
    const bytes = new Uint8Array(await file.arrayBuffer());
    const pdf = await loadPdf(bytes);

    try {
      const item = createDocument(
        file.name.replace(/\.pdf$/i, "").slice(0, 180) || "Imported PDF",
        notebook,
      );
      item.pdfAssetId = crypto.randomUUID();
      item.pages = Array.from({ length: pdf.pageCount }, (_, index) => ({
        ...createPage(`Page ${index + 1}`),
        pdfPageIndex: index,
      }));
      await vault.putAsset(item.pdfAssetId, bytes);
      return item;
    } finally {
      await pdf.destroy();
    }
  }
  return importEditable(await file.text(), vault);
}
async function importEditable(json: string, vault: Vault) {
  const parsed: unknown = JSON.parse(json);
  const packed = parsed && typeof parsed === "object" && "document" in parsed;
  if (packed && (!("format" in parsed) || parsed.format !== 1)) {
    throw new Error("Unsupported editable copy version.");
  }
  const item = documentSchema.parse(packed ? parsed.document : parsed);
  if (item.pdfAssetId) {
    if (!packed || !("originalPdf" in parsed) || typeof parsed.originalPdf !== "string") {
      throw new Error("This editable copy is missing its original PDF.");
    }
    const data = Uint8Array.from(atob(parsed.originalPdf), (ch) => ch.charCodeAt(0));
    const { loadPdf } = await import("@features/pdf");
    const pdf = await loadPdf(data);

    try {
      if (
        item.pages.some(
          (page) => page.pdfPageIndex !== undefined && page.pdfPageIndex >= pdf.pageCount,
        )
      ) {
        throw new Error("This copy refers to an unknown PDF page.");
      }
      const id = crypto.randomUUID();
      await vault.putAsset(id, data);
      item.pdfAssetId = id;
    } finally {
      await pdf.destroy();
    }
  }
  return { ...item, id: crypto.randomUUID(), trashed: false };
}
function base64(data: Uint8Array) {
  const chunks: string[] = [];
  for (let from = 0; from < data.length; from += 0x6000) {
    chunks.push(btoa(String.fromCharCode(...data.subarray(from, from + 0x6000))));
  }
  return chunks.join("");
}
export async function exportEditable(item: NotebookDocument, vault: Vault) {
  const originalPdf = item.pdfAssetId
    ? base64(await vault.readAsset(item.pdfAssetId))
    : undefined;
  saveFile(
    `${item.title}.notebook.json`,
    new Blob([JSON.stringify({ format: 1, document: item, originalPdf })], {
      type: "application/json",
    }),
  );
}
export async function exportDocumentPdf(item: NotebookDocument, vault: Vault) {
  const { exportAnnotated } = await import("@features/pdf");
  const bytes = await exportAnnotated(
    item.pdfAssetId ? await vault.readAsset(item.pdfAssetId) : undefined,
    item.pages,
  );
  saveFile(
    `${item.title}.pdf`,
    new Blob([new Uint8Array(bytes)], { type: "application/pdf" }),
  );
}
