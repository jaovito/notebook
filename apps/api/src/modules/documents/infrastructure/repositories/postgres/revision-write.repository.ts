import type { SQL } from "bun";
import type { ServerKeyring } from "../../../../identity/public";
import type {
  Operation,
  PushResult,
} from "../../../application/dtos/commit-revision.dto";
import type {
  RevisionWriteOptions,
  RevisionWriteRepository,
  RevisionWriteTransaction,
} from "../../../application/ports/repositories/revision-write.repository";
import type { RevisionSource } from "../../../domain/entities/revision.entity";
import { jobChannel, rendererVersion } from "../../jobs/preview-queue.settings";
import { lockAsset } from "./pdf-asset.repository";
import { PostgresRevisionRepository } from "./revision.repository";
import { guardTimeline } from "./timeline.repository";

const encoder = new TextEncoder();

export class PostgresRevisionWriteRepository implements RevisionWriteRepository<SQL> {
  constructor(
    private readonly database: SQL,
    private readonly keys: ServerKeyring,
  ) {}

  async write(
    ownerId: string,
    operation: Operation,
    source: RevisionSource,
    options: RevisionWriteOptions<SQL>,
    commit: (
      transaction: RevisionWriteTransaction,
      digest: string,
    ) => Promise<PushResult>,
  ): Promise<PushResult> {
    const { document } = operation;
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
      if (options.timeline !== undefined) {
        await guardTimeline(tx, options.timeline);
      }
      await tx`INSERT INTO sync.change_clock(owner_id) VALUES (${ownerId}) ON CONFLICT DO NOTHING`;
      await tx`SELECT sequence FROM sync.change_clock WHERE owner_id=${ownerId} FOR UPDATE`;

      const transaction: RevisionWriteTransaction = {
        head: () =>
          new PostgresRevisionRepository(tx, this.keys).read(ownerId, document.id),
        authorize: (previous, proposed) =>
          options.guard ? options.guard(tx, previous, proposed) : Promise.resolve(true),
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
          await options.onAppend?.(tx, revision);
        },
      };

      return commit(transaction, digest);
    });

    if (result.outcome === "committed") {
      void this.database.notify(jobChannel).catch(() => undefined);
    }
    return result;
  }
}
