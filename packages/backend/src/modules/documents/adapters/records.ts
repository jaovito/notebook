import { documentSchema, type NotebookDocument } from "@caderno/document-model";
import type { SQL } from "bun";
import type { Envelope, ServerKeyring } from "../../identity/public";
import { lockAsset } from "./assets";

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export const rendererVersion = 1;
export const jobChannel = "notebook_preview_jobs";
export interface Operation {
  operationId: string;
  expectedRevision: number;
  document: NotebookDocument;
}
export interface Revision {
  document: NotebookDocument;
  revision: number;
}
interface RevisionRow {
  document_id: string;
  revision: number;
  envelope: Envelope;
}
interface ChangeRow extends RevisionRow {
  cursor: string;
}
export type WriteGuard = (
  tx: SQL,
  previous: NotebookDocument | null,
  proposed: NotebookDocument,
) => Promise<boolean>;
export type PushResult =
  | { outcome: "committed"; revision: number }
  | { outcome: "conflict"; current: Revision | null }
  | {
      outcome: "idempotency_reuse" | "invalid_asset" | "forbidden" | "immutable_notebook";
    };

export class Records {
  constructor(
    private readonly database: SQL,
    private readonly keys: ServerKeyring,
    private readonly beforeWrite?: (tx: SQL) => Promise<unknown>,
  ) {}

  private decode(ownerId: string, row: RevisionRow): Revision {
    const bytes = this.keys.decrypt(row.envelope, {
      ownerId,
      objectId: row.document_id,
      revision: row.revision,
      purpose: "document",
    });

    return {
      document: documentSchema.parse(JSON.parse(decoder.decode(bytes))),
      revision: row.revision,
    };
  }

  async read(ownerId: string, id: string, at?: number): Promise<Revision | null> {
    const filter =
      at === undefined ? this.database`` : this.database`AND revision = ${at}`;

    const [row] = await this.database<RevisionRow[]>`
      SELECT document_id, revision, envelope FROM documents.revisions
      WHERE owner_id = ${ownerId} AND document_id = ${id} ${filter}
      ORDER BY revision DESC LIMIT 1
    `;

    return row ? this.decode(ownerId, row) : null;
  }

  async readScoped(
    ownerId: string,
    id: string,
    notebookIds: readonly string[],
    at?: number,
  ): Promise<Revision | null> {
    if (!notebookIds.length) {
      return null;
    }
    const scope = this.database.array([...notebookIds], "UUID");
    const where = at === undefined ? this.database`` : this.database`AND revision=${at}`;
    const [row] = await this.database<RevisionRow[]>`
      WITH head AS (SELECT notebook_id FROM documents.revisions WHERE owner_id=${ownerId} AND document_id=${id} ORDER BY revision DESC LIMIT 1)
      SELECT document_id,revision,envelope FROM documents.revisions WHERE owner_id=${ownerId} AND document_id=${id}
      AND (SELECT notebook_id FROM head)=ANY(${scope}) AND notebook_id=ANY(${scope}) ${where} ORDER BY revision DESC LIMIT 1
    `;
    return row ? this.decode(ownerId, row) : null;
  }

  async changes(ownerId: string, cursor: string) {
    const pageSize = 16;
    const rows = await this.database<ChangeRow[]>`
      SELECT document_id, revision, envelope, sequence::text AS cursor
      FROM documents.revisions WHERE owner_id = ${ownerId} AND sequence > ${cursor}::bigint
      ORDER BY sequence LIMIT ${pageSize + 1}
    `;
    const page = rows.slice(0, pageSize);
    return {
      cursor: page.at(-1)?.cursor ?? cursor,
      changes: page.map((row) => this.decode(ownerId, row)),
      hasMore: rows.length > pageSize,
    };
  }

  async list(ownerId: string, notebookIds?: readonly string[], afterId?: string) {
    if (notebookIds?.length === 0) {
      return { documents: [], nextCursor: null };
    }
    const scope = notebookIds
      ? this
          .database`AND notebook_id = ANY(${this.database.array([...notebookIds], "UUID")})`
      : this.database``;

    const after = afterId ? this.database`AND document_id > ${afterId}` : this.database``;
    const rows = await this.database<RevisionRow[]>`
      SELECT document_id,revision,envelope FROM (SELECT DISTINCT ON (document_id) document_id,revision,envelope,notebook_id
      FROM documents.revisions WHERE owner_id=${ownerId} ${after} ORDER BY document_id,revision DESC) heads
      WHERE true ${scope} ORDER BY document_id LIMIT 17
    `;
    const page = rows.slice(0, 16);
    return {
      documents: page.map((row) => this.decode(ownerId, row)),
      nextCursor: rows.length > 16 ? (page.at(-1)?.document_id ?? null) : null,
    };
  }

  async history(ownerId: string, documentId: string, before?: number) {
    const bound =
      before === undefined ? this.database`` : this.database`AND revision < ${before}`;

    const rows = await this.database<
      { revision: number; source: "owner" | "mcp"; createdAt: Date }[]
    >`
      SELECT revision,source,created_at AS "createdAt" FROM documents.revisions
      WHERE owner_id=${ownerId} AND document_id=${documentId} ${bound} ORDER BY revision DESC LIMIT 33
    `;

    const revisions = rows.slice(0, 32);
    return {
      revisions,
      nextCursor: rows.length > 32 ? (revisions.at(-1)?.revision ?? null) : null,
    };
  }

  private async validAsset(tx: SQL, ownerId: string, document: NotebookDocument) {
    const indexes = document.pages.flatMap((page) =>
      page.pdfPageIndex === undefined ? [] : [page.pdfPageIndex],
    );
    if (!document.pdfAssetId) {
      return indexes.length === 0;
    }
    await lockAsset(tx, ownerId, document.pdfAssetId);
    const [asset] = await tx<
      { page_count: number }[]
    >`SELECT page_count FROM assets.pdfs WHERE owner_id=${ownerId} AND asset_id=${document.pdfAssetId}`;
    return asset !== undefined && indexes.every((index) => index < asset.page_count);
  }

  private async previousResult(
    tx: SQL,
    ownerId: string,
    operation: Operation,
    digest: string,
    previous: Revision | null,
    source: "owner" | "mcp",
  ): Promise<PushResult | null> {
    const old = previous?.document;
    if (
      source === "mcp" &&
      old &&
      (old.notebookId ?? old.id) !==
        (operation.document.notebookId ?? operation.document.id)
    ) {
      return { outcome: "immutable_notebook" };
    }
    const [receipt] = await tx<{ request_digest: string; revision: number }[]>`
      SELECT request_digest,revision FROM documents.revisions WHERE owner_id=${ownerId} AND operation_id=${operation.operationId}
    `;
    if (receipt) {
      return receipt.request_digest === digest
        ? { outcome: "committed", revision: receipt.revision }
        : { outcome: "idempotency_reuse" };
    }
    if ((previous?.revision ?? 0) !== operation.expectedRevision) {
      return { outcome: "conflict", current: previous };
    }
    return null;
  }

  async push(
    ownerId: string,
    operation: Operation,
    source: "owner" | "mcp" = "owner",
    guard?: WriteGuard,
    afterCommit?: (tx: SQL, revision: number) => Promise<void>,
  ): Promise<PushResult> {
    const { expectedRevision, operationId } = operation;
    const document = documentSchema.parse(operation.document);
    if (source === "mcp" && !guard) {
      return { outcome: "forbidden" };
    }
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

    const result = await this.database.begin(async (tx): Promise<PushResult> => {
      await this.beforeWrite?.(tx);
      await tx`INSERT INTO sync.change_clock(owner_id) VALUES (${ownerId}) ON CONFLICT DO NOTHING`;
      await tx`SELECT sequence FROM sync.change_clock WHERE owner_id=${ownerId} FOR UPDATE`;
      const [head] = await tx<RevisionRow[]>`
        SELECT revision, document_id, envelope FROM documents.revisions
        WHERE owner_id=${ownerId} AND document_id=${document.id} ORDER BY revision DESC LIMIT 1
      `;
      const previous = head ? this.decode(ownerId, head) : null;
      if (guard && !(await guard(tx, previous?.document ?? null, document))) {
        return { outcome: "forbidden" };
      }
      const notebookId = document.notebookId ?? document.id;
      const prior = await this.previousResult(
        tx,
        ownerId,
        operation,
        digest,
        previous,
        source,
      );
      if (prior) {
        return prior;
      }
      if (!(await this.validAsset(tx, ownerId, document))) {
        return { outcome: "invalid_asset" };
      }
      await tx`
        WITH allocated AS (UPDATE sync.change_clock SET sequence=sequence+1 WHERE owner_id=${ownerId} RETURNING sequence)
        INSERT INTO documents.revisions(owner_id, document_id, revision, sequence, notebook_id, operation_id, request_digest, source, pdf_asset_id, envelope)
        SELECT ${ownerId}, ${document.id}, ${revision}, sequence, ${notebookId}, ${operationId}, ${digest}, ${source}, ${document.pdfAssetId ?? null}, ${JSON.stringify(envelope)}::text::jsonb FROM allocated
      `;
      if (!document.trashed) {
        await tx`INSERT INTO infra.outbox(owner_id,document_id,revision,page_count,renderer)
                 VALUES (${ownerId},${document.id},${revision},${document.pages.length},${rendererVersion})`;
      }
      await afterCommit?.(tx, revision);
      return { outcome: "committed", revision };
    });

    if (result.outcome === "committed") {
      void this.database.notify(jobChannel).catch(() => undefined);
    }
    return result;
  }
}
