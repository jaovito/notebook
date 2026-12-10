import { maximumPdfPages } from "./render";

interface PdfMetadata {
  numPages: number;
  isPureXfa: boolean;
  getPermissions(): Promise<ReadonlySet<number> | null>;
  getFieldObjects(): Promise<{ size: number } | null>;
  getSignatures(): Promise<readonly unknown[] | null>;
  hasJSActions(): Promise<boolean>;
  getAttachments(): Promise<{ size: number } | null>;
}
export async function requireStaticPdf(doc: PdfMetadata) {
  if (doc.numPages < 1 || doc.numPages > maximumPdfPages) {
    throw new Error(`PDF files must contain between 1 and ${maximumPdfPages} pages.`);
  }
  const [permissions, fields, signatures, scripts, attachments] = await Promise.all([
    doc.getPermissions(),
    doc.getFieldObjects(),
    doc.getSignatures(),
    doc.hasJSActions(),
    doc.getAttachments(),
  ]);
  if (
    permissions ||
    signatures?.length ||
    fields?.size ||
    doc.isPureXfa ||
    scripts ||
    attachments?.size
  ) {
    throw new Error(
      "Choose a static PDF without encryption, signatures, forms, scripts, or attachments.",
    );
  }
}
