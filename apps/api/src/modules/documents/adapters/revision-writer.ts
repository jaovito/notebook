import { documentSchema, type NotebookDocument } from "@caderno/document-model";
import type { SQL } from "bun";
import type { ServerKeyring } from "../../identity/public";
import {
  commitRevision,
  type RevisionWriteTransaction,
} from "../application/commit-revision";
import type { Operation, PushResult, RevisionSource } from "../domain/revision";
import { lockAsset } from "./assets";
import { jobChannel, rendererVersion } from "./preview-format";
import { Records } from "./records";
import { guardTimeline } from "./timeline";

export type WriteGuard = (
  tx: SQL,
  previous: NotebookDocument | null,
  proposed: NotebookDocument,
) => Promise<boolean>;

const encoder = new TextEncoder();

export class RevisionWriter {
  constructor(
    private readonly database: SQL,
    private readonly keys: ServerKeyring,
    private readonly expectedTimeline?: string,
  ) {}

  async push(
    ownerId: string,
    operation: Operation,
    source: RevisionSource = "owner",
    guard?: WriteGuard,
    onAppend?: (tx: SQL, revision: number) => Promise<void>,
  ): Promise<PushResult> {
    const document = documentSchema.parse(operation.document);
    if (source === "mcp" && !guard) {
      return { outcome: "forbidden" };
    }
    const { expectedRevision, operationId } = operation;
    const body = JSON.stringify(document);
    const digest = new Bun.CryptoHasher("sha256")
      .update(JSON.stringify([source, expectedRevision, body]))
      .digest("hex");

    const revision = expectedRevision + 1;
    const envelope = this.keys.encrypt(encoder.encode(body), {
      ownerId,
      objectId: document.id,
      revision,
      purpose: "document",
    });

    const result = await this.database.begin(async (tx) => {
      if (this.expectedTimeline !== undefined) {
        await guardTimeline(tx, this.expectedTimeline);
      }
      await tx`INSERT INTO sync.change_clock(owner_id) VALUES (${ownerId}) ON CONFLICT DO NOTHING`;
      await tx`SELECT sequence FROM sync.change_clock WHERE owner_id=${ownerId} FOR UPDATE`;

      const transaction: RevisionWriteTransaction = {
        head: () => new Records(tx, this.keys).read(ownerId, document.id),
        authorize: (previous, proposed) =>
          guard ? guard(tx, previous, proposed) : Promise.resolve(true),
        async receipt() {
          const [receipt] = await tx<{ digest: string; revision: number }[]>`
            SELECT request_digest AS digest,revision FROM documents.revisions WHERE owner_id=${ownerId} AND operation_id=${operationId}
          `;
          return receipt;
        },
        async assetPageCount(assetId) {
          await lockAsset(tx, ownerId, assetId);
          const [asset] = await tx<{ page_count: number }[]>`
            SELECT page_count FROM assets.pdfs WHERE owner_id=${ownerId} AND asset_id=${assetId}
          `;
          return asset?.page_count ?? null;
        },
        async append() {
          const notebookId = document.notebookId ?? document.id;
          await tx`
            WITH allocated AS (UPDATE sync.change_clock SET sequence=sequence+1 WHERE owner_id=${ownerId} RETURNING sequence)
            INSERT INTO documents.revisions(owner_id, document_id, revision, sequence, notebook_id, operation_id, request_digest, source, pdf_asset_id, envelope)
            SELECT ${ownerId}, ${document.id}, ${revision}, sequence, ${notebookId}, ${operationId}, ${digest}, ${source}, ${document.pdfAssetId ?? null}, ${JSON.stringify(envelope)}::text::jsonb FROM allocated
          `;
          if (!document.trashed) {
            await tx`INSERT INTO infra.outbox(owner_id,document_id,revision,page_count,renderer)
              VALUES (${ownerId},${document.id},${revision},${document.pages.length},${rendererVersion})`;
          }
          await onAppend?.(tx, revision);
        },
      };

      return commitRevision(transaction, { ...operation, document }, source, digest);
    });

    if (result.outcome === "committed") {
      void this.database.notify(jobChannel).catch(() => undefined);
    }
    return result;
  }
}
