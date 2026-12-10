import type { Documents } from "@caderno/backend/documents";
import type { Envelope, ServerKeyring } from "@caderno/backend/identity";
import { currentGrant, type Principal } from "@caderno/backend/integrations";
import type { SQL } from "bun";

const chunkSize = 256 * 1024;
interface ExportJob {
  id: string;
  owner_id: string;
  document_id: string;
  grant_id: string;
  revision: number;
  state: "pending" | "running" | "ready" | "failed";
  expires_at: Date;
  digest: string | null;
  total_bytes: number | null;
  chunk_count: number | null;
  lease: string | null;
}

export function exportContext(
  job: Pick<ExportJob, "owner_id" | "id" | "revision">,
  index: number,
) {
  return {
    purpose: "asset" as const,
    ownerId: job.owner_id,
    objectId: `mcp-export/${job.id}/${index}`,
    revision: job.revision,
  };
}
async function permission(tx: SQL, job: ExportJob) {
  const [row] = await tx<{ notebook_ids: string[]; head_revision: number }[]>`
    SELECT g.notebook_ids,h.revision AS head_revision FROM integrations.grants g
    JOIN identity.accounts a ON a.id=g.owner_id
    JOIN documents.revisions src ON src.owner_id=g.owner_id AND src.document_id=${job.document_id} AND src.revision=${job.revision}
    JOIN LATERAL (SELECT revision,notebook_id FROM documents.revisions WHERE owner_id=g.owner_id AND document_id=src.document_id ORDER BY revision DESC LIMIT 1) h ON true
    WHERE g.id=${job.grant_id} AND g.owner_id=${job.owner_id} AND g.revoked_at IS NULL AND g.auth_epoch=a.auth_epoch AND a.status='active'
      AND 'notes:export'=ANY(g.scopes) AND src.notebook_id=ANY(g.notebook_ids) AND h.notebook_id=ANY(g.notebook_ids)`;
  return row;
}

export async function collectExports(db: SQL) {
  await db`DELETE FROM integrations.exports WHERE id IN (
    SELECT e.id FROM integrations.exports e JOIN integrations.grants g ON g.id=e.grant_id JOIN identity.accounts a ON a.id=g.owner_id
    WHERE e.expires_at<=clock_timestamp() OR g.revoked_at IS NOT NULL OR a.auth_epoch<>g.auth_epoch LIMIT 16 FOR UPDATE OF e SKIP LOCKED)`;
}

export class ExportJobs {
  private timer: ReturnType<typeof setInterval> | undefined;
  private running: Promise<void> | undefined;
  constructor(
    private readonly db: SQL,
    private readonly docs: Documents,
    private readonly keys: ServerKeyring,
  ) {}
  start() {
    if (this.timer) {
      return;
    }
    const wake = () => {
      if (!this.running) {
        this.running = this.process()
          .catch(() => {
            console.error("Export processing unavailable.");
          })
          .finally(() => {
            this.running = undefined;
          });
      }
    };
    this.timer = setInterval(wake, 1500);
    wake();
  }
  async close() {
    clearInterval(this.timer);
    this.timer = undefined;
    await this.running;
  }

  async request(
    principal: Principal,
    grantId: string,
    documentId: string,
    revision: number,
  ) {
    return this.db.begin(async (tx) => {
      await tx`SELECT pg_advisory_xact_lock(hashtextextended(${grantId},11))`;
      const grant = await currentGrant(tx, principal, true);
      if (!grant || grant.id !== grantId || !grant.scopes.includes("notes:export")) {
        return null;
      }
      await tx`SELECT sequence FROM sync.change_clock WHERE owner_id=${grant.ownerId} FOR SHARE`;
      const [permitted] =
        await tx`SELECT 1 FROM documents.revisions exact WHERE exact.owner_id=${grant.ownerId} AND exact.document_id=${documentId} AND exact.revision=${revision}
        AND exact.notebook_id=ANY(${tx.array(grant.notebookIds, "UUID")}) AND (SELECT head.notebook_id FROM documents.revisions head WHERE head.owner_id=exact.owner_id AND head.document_id=exact.document_id ORDER BY revision DESC LIMIT 1)=ANY(${tx.array(grant.notebookIds, "UUID")})`;
      if (!permitted) {
        return null;
      }
      const [existing] = await tx<
        ExportJob[]
      >`SELECT * FROM integrations.exports WHERE grant_id=${grantId} AND document_id=${documentId} AND revision=${revision} AND expires_at>clock_timestamp()`;
      if (existing) {
        return existing;
      }
      await tx`DELETE FROM integrations.exports WHERE grant_id=${grantId} AND expires_at<=clock_timestamp()`;
      const [created] = await tx<
        ExportJob[]
      >`INSERT INTO integrations.exports(owner_id,grant_id,document_id,revision)
        SELECT ${grant.ownerId},${grantId},${documentId},${revision} WHERE (SELECT count(*) FROM integrations.exports WHERE grant_id=${grantId})<8 RETURNING *`;
      return created ?? null;
    });
  }
  async load(grantId: string, id: string, index: number) {
    const [job] = await this.db<
      ExportJob[]
    >`SELECT * FROM integrations.exports WHERE grant_id=${grantId} AND id=${id} AND expires_at>clock_timestamp()`;
    if (!job) {
      return null;
    }
    const scope = await permission(this.db, job);
    if (
      !scope ||
      !(await this.docs.readScoped(
        job.owner_id,
        job.document_id,
        scope.notebook_ids,
        job.revision,
      ))
    ) {
      return null;
    }
    if (job.state !== "ready") {
      return { job, bytes: null };
    }
    const [chunk] = await this.db<
      { envelope: Envelope }[]
    >`SELECT c.envelope FROM integrations.export_chunks c JOIN integrations.exports e ON e.id=c.job_id WHERE c.job_id=${id} AND c.chunk_index=${index} AND e.expires_at>clock_timestamp()`;
    if (!chunk) {
      return null;
    }
    return { job, bytes: this.keys.decrypt(chunk.envelope, exportContext(job, index)) };
  }
  async process() {
    await collectExports(this.db);
    await this
      .db`UPDATE integrations.exports SET state='failed',lease=NULL,lease_until=NULL WHERE state='running' AND attempts>=3 AND lease_until<=clock_timestamp()`;
    const [job] = await this.db<
      ExportJob[]
    >`UPDATE integrations.exports SET lease=gen_random_uuid(),lease_until=clock_timestamp()+interval '60 seconds',attempts=attempts+1,state='running'
      WHERE id=(SELECT id FROM integrations.exports WHERE expires_at>clock_timestamp() AND attempts<3 AND (state='pending' OR (state='running' AND lease_until<clock_timestamp())) ORDER BY expires_at LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING *`;
    if (!job) {
      return;
    }
    try {
      await this.render(job);
    } catch {
      await this
        .db`UPDATE integrations.exports SET state=CASE WHEN attempts>=3 THEN 'failed' ELSE 'pending' END,lease=NULL,lease_until=NULL WHERE id=${job.id} AND lease=${job.lease}`;
    }
  }
  private async render(job: ExportJob) {
    const scope = await permission(this.db, job);
    const record =
      scope &&
      (await this.docs.readScoped(
        job.owner_id,
        job.document_id,
        scope.notebook_ids,
        job.revision,
      ));
    if (!record || record.document.trashed) {
      throw new Error("Export source unavailable.");
    }
    const sourceId = record.document.pdfAssetId;
    const pdf = sourceId ? await this.docs.assets.get(job.owner_id, sourceId) : null;
    if (sourceId && !pdf) {
      throw new Error("Export attachment unavailable.");
    }
    const bytes = Buffer.from(
      JSON.stringify({
        format: 1,
        document: record.document,
        originalPdf: pdf ? Buffer.from(pdf).toString("base64") : undefined,
      }),
    );

    const count = Math.ceil(bytes.length / chunkSize);
    const digest = new Bun.CryptoHasher("sha256").update(bytes).digest("hex");

    await this.db.begin(async (tx) => {
      await tx`SELECT sequence FROM sync.change_clock WHERE owner_id=${job.owner_id} FOR SHARE`;
      await tx`SELECT g.id FROM integrations.grants g JOIN identity.accounts a ON a.id=g.owner_id WHERE g.id=${job.grant_id} FOR SHARE OF g,a`;
      const latest = await permission(tx, job);
      if (!latest || latest.head_revision !== scope.head_revision) {
        throw new Error("Export authorization changed.");
      }
      const [claimed] =
        await tx`SELECT 1 FROM integrations.exports WHERE id=${job.id} AND lease=${job.lease} AND lease_until>clock_timestamp() AND expires_at>clock_timestamp() FOR UPDATE`;
      if (!claimed) {
        return;
      }
      for (let index = 0; index < count; index++) {
        const envelope = this.keys.encrypt(
          bytes.subarray(index * chunkSize, (index + 1) * chunkSize),
          exportContext(job, index),
        );
        await tx`INSERT INTO integrations.export_chunks(job_id,chunk_index,envelope) VALUES(${job.id},${index},${JSON.stringify(envelope)}::text::jsonb)`;
      }
      await tx`UPDATE integrations.exports SET lease=NULL,lease_until=NULL,state='ready',digest=${digest},chunk_count=${count},total_bytes=${bytes.length} WHERE id=${job.id}`;
    });
  }
}
