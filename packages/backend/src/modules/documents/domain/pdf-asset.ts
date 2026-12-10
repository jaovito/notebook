export const assetLimit = 50 * 1024 * 1024;
export class InvalidPdf extends Error {}
export type UploadState = "pending" | "uploaded" | "finalized" | "conflict" | "missing";
export type FinalizeResult = "stored" | "duplicate" | "missing" | "incomplete";
