import { documentSchema } from "@notebook/document-model";
import { maximumPdfBytes } from "@notebook/document-model/render";
import { z } from "zod";

export const documentIdentifier = z.uuid();
export const revisionNumber = z.number().int().min(1).max(2_147_483_647);
export const revisionQuery = z
  .string()
  .regex(/^[1-9]\d{0,9}$/)
  .transform(Number)
  .pipe(revisionNumber);
export const changeCursor = z
  .string()
  .refine(
    (value) =>
      /^(?:0|[1-9]\d{0,18})$/.test(value) && BigInt(value) <= 9_223_372_036_854_775_807n,
  );

export const syncTimeline = z.object({ ownerId: documentIdentifier, timeline: z.uuid() });
export const documentRevision = z.object({
  document: documentSchema,
  revision: revisionNumber,
});
export const changeFeed = z.object({
  cursor: changeCursor,
  changes: z.array(documentRevision),
  hasMore: z.boolean(),
});

export const syncOperation = z.strictObject({
  operationId: z.uuid(),
  expectedRevision: z.number().int().min(0).max(2_147_483_646),
  document: documentSchema,
});

export const committedRevision = z.object({ revision: revisionNumber });
export const mutationConflict = z.union([
  documentRevision,
  z.object({ document: z.null(), revision: z.literal(0) }),
  z.object({ error: z.enum(["idempotency_reuse", "immutable_notebook"]) }),
]);

export const batchRequest = z.strictObject({
  operations: z.array(syncOperation).min(1).max(16),
});
export const batchResponse = z.object({
  results: z.array(
    z.discriminatedUnion("outcome", [
      z.object({
        operationId: z.uuid(),
        outcome: z.literal("committed"),
        revision: revisionNumber,
      }),
      z.object({
        operationId: z.uuid(),
        outcome: z.literal("conflict"),
        current: documentRevision.nullable(),
      }),
      z.object({
        operationId: z.uuid(),
        outcome: z.enum([
          "idempotency_reuse",
          "invalid_asset",
          "forbidden",
          "immutable_notebook",
        ]),
      }),
    ]),
  ),
});

const historyItem = z.object({
  revision: revisionNumber,
  source: z.enum(["owner", "mcp"]),
  createdAt: z.iso.datetime(),
});

export const documentHistory = z.object({
  revisions: z.array(historyItem),
  nextCursor: revisionNumber.nullable(),
});

const count = z.number().int().nonnegative();
export const queueStatus = z.object({
  pending: count,
  running: count,
  dead: count,
  oldestWaitSeconds: count.nullable(),
  lastSuccessfulRenderAt: z.iso.datetime().nullable(),
});

export const previewPending = z.object({ status: z.literal("pending") });
export const uploadIntent = z.strictObject({
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  byteLength: z.number().int().min(1).max(maximumPdfBytes),
});

export const uploadStatus = z.object({
  status: z.enum(["pending", "uploaded", "finalized", "conflict"]),
});
export const storedAsset = z.object({ id: z.uuid() });

export type DocumentRevision = z.infer<typeof documentRevision>;
export type ChangeFeed = z.infer<typeof changeFeed>;
export type SyncOperation = z.infer<typeof syncOperation>;
export type DocumentHistory = z.infer<typeof documentHistory>;
export type BatchResponse = z.infer<typeof batchResponse>;
export type CommittedRevision = z.infer<typeof committedRevision>;
export type MutationConflict = z.infer<typeof mutationConflict>;
export type PreviewPending = z.infer<typeof previewPending>;
export type QueueStatus = z.infer<typeof queueStatus>;
export type StoredAsset = z.infer<typeof storedAsset>;
export type SyncTimeline = z.infer<typeof syncTimeline>;
export type UploadStatus = z.infer<typeof uploadStatus>;
