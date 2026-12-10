export { maximumPdfBytes as assetLimit } from "@caderno/document-model/render";
export class InvalidPdf extends Error {}
export type UploadState = "pending" | "uploaded" | "finalized" | "conflict" | "missing";
export type FinalizeResult = "stored" | "duplicate" | "missing" | "incomplete";
