export interface PdfContent {
  digest(bytes: Uint8Array): string;
  pageCount(bytes: Uint8Array<ArrayBuffer>): Promise<number>;
}
