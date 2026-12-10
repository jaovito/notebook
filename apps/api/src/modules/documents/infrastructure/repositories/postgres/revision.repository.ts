import type { SQL } from "bun";
import type { ServerKeyring } from "../../../../identity/public";
import type { RevisionRepository } from "../../../application/ports/repositories/revision.repository";
import type { Revision, RevisionSource } from "../../../domain/entities/revision.entity";
import { decodeRevision, type RevisionRow } from "../../crypto/revision.codec";

interface ChangeRow extends RevisionRow {
  cursor: string;
}

export class PostgresRevisionRepository implements RevisionRepository {
  constructor(
    private readonly database: SQL,
    private readonly keys: ServerKeyring,
  ) {}

  async read(ownerId: string, id: string, at?: number): Promise<Revision | null> {
    const filter =
      at === undefined ? this.database`` : this.database`AND revision = ${at}`;

    const [row] = await this.database<RevisionRow[]>`
      SELECT document_id, revision, envelope FROM documents.revisions
      WHERE owner_id = ${ownerId} AND document_id = ${id} ${filter}
      ORDER BY revision DESC LIMIT 1
    `;

    return row ? decodeRevision(this.keys, ownerId, row) : null;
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
    return row ? decodeRevision(this.keys, ownerId, row) : null;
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
      changes: page.map((row) => decodeRevision(this.keys, ownerId, row)),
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
      documents: page.map((row) => decodeRevision(this.keys, ownerId, row)),
      nextCursor: rows.length > 16 ? (page.at(-1)?.document_id ?? null) : null,
    };
  }

  async history(ownerId: string, documentId: string, before?: number) {
    const bound =
      before === undefined ? this.database`` : this.database`AND revision < ${before}`;

    const rows = await this.database<
      { revision: number; source: RevisionSource; createdAt: Date }[]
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
}
