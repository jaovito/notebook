import { assetLimit, documentSchema } from "@caderno/backend/documents";
import { z } from "zod";

export const identifier = z.uuid();
const revisionNumber = z.number().int().min(1).max(2_147_483_647);
export const operation = z.strictObject({
  operationId: identifier,
  expectedRevision: z.number().int().min(0).max(2_147_483_646),
  document: documentSchema,
});

export function revision(raw: string | undefined) {
  if (!raw || !/^[1-9]\d{0,9}$/.test(raw)) {
    return undefined;
  }
  return revisionNumber.safeParse(Number(raw)).data;
}

export const operationBatch = z.strictObject({
  operations: z.array(operation).min(1).max(16),
});
export const uploadIntent = z.strictObject({
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  byteLength: z.number().int().min(1).max(assetLimit),
});

export function validCursor(raw: string) {
  return /^(?:0|[1-9]\d{0,18})$/.test(raw) && BigInt(raw) <= 9223372036854775807n;
}
