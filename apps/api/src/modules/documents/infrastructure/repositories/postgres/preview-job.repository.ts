import type { SQL } from "bun";
import type { Envelope, ServerKeyring } from "../../../../identity/public";
import type {
  PreviewJobRepository,
  PreviewLease,
} from "../../../application/ports/repositories/preview-job.repository";
import { previewContext } from "../../crypto/preview-context.codec";
import { rendererVersion } from "../../jobs/preview-queue.settings";

export class PostgresPreviewJobRepository implements PreviewJobRepository {
  constructor(
    private readonly database: SQL,
    private readonly keys: ServerKeyring,
  ) {}

  async dispatch() {
    await this.database`
      WITH events AS (
        SELECT owner_id,document_id,revision,page_count,renderer FROM infra.outbox
        WHERE dispatched_at IS NULL ORDER BY created_at LIMIT 8 FOR UPDATE SKIP LOCKED
      ), dispatched AS (
        INSERT INTO infra.preview_jobs(owner_id,document_id,revision,renderer,page_index)
        SELECT owner_id,document_id,revision,renderer,i FROM events, LATERAL generate_series(0,page_count-1) i
        ON CONFLICT DO NOTHING
      )
      UPDATE infra.outbox o SET dispatched_at=clock_timestamp()
      FROM events e WHERE (o.owner_id,o.document_id,o.revision,o.renderer)=(e.owner_id,e.document_id,e.revision,e.renderer)
    `;
  }

  async status(ownerId: string) {
    const [row] = await this.database<
      {
        pending: number;
        running: number;
        dead: number;
        oldestWaitSeconds: number | null;
        lastSuccessfulRenderAt: Date | null;
      }[]
    >`
      WITH queue AS (
        SELECT j.state, o.created_at AS submitted, p.created_at AS completed
        FROM infra.preview_jobs j JOIN infra.outbox o USING(owner_id,document_id,revision,renderer)
        LEFT JOIN documents.previews p USING(job_id) WHERE j.owner_id=${ownerId}
      ), undispatched AS (
        SELECT coalesce(sum(page_count),0)::int AS pages, min(created_at) AS oldest
        FROM infra.outbox WHERE owner_id=${ownerId} AND dispatched_at IS NULL
      )
      SELECT (count(*) FILTER (WHERE state='ready')+(SELECT pages FROM undispatched))::int AS pending,
        (count(*) FILTER (WHERE state='running'))::int AS running,
        (count(*) FILTER (WHERE state='dead'))::int AS dead,
        floor(extract(epoch FROM (clock_timestamp()-least(min(submitted) FILTER(WHERE state='ready'),(SELECT oldest FROM undispatched)))))::int AS "oldestWaitSeconds",
        max(completed) AS "lastSuccessfulRenderAt" FROM queue
    `;
    if (!row) {
      throw new Error("Preview status unavailable.");
    }
    return {
      ...row,
      lastSuccessfulRenderAt: row.lastSuccessfulRenderAt?.toISOString() ?? null,
    };
  }

  async claim(): Promise<PreviewLease | null> {
    await this
      .database`UPDATE infra.preview_jobs SET state='dead', lease_token=NULL, lease_until=NULL
      WHERE state='running' AND lease_until<=clock_timestamp() AND attempts>=8`;
    const [job] = await this.database<PreviewLease[]>`
      WITH candidate AS (
        SELECT job_id FROM infra.preview_jobs WHERE attempts<8 AND
        ((state='ready' AND run_at<=clock_timestamp()) OR (state='running' AND lease_until<=clock_timestamp()))
        ORDER BY run_at,job_id LIMIT 1 FOR UPDATE SKIP LOCKED
      )
      UPDATE infra.preview_jobs j SET state='running', attempts=attempts+1, lease_token=gen_random_uuid(),
        lease_until=clock_timestamp()+interval '60 seconds' FROM candidate c WHERE j.job_id=c.job_id
      RETURNING j.job_id AS "jobId", j.owner_id AS "ownerId", j.document_id AS "documentId", j.revision, j.renderer, j.page_index AS "pageIndex", j.lease_token AS "leaseToken"
    `;
    return job ?? null;
  }

  async finish(job: PreviewLease, bytes: Uint8Array): Promise<boolean> {
    const context = previewContext(
      job.ownerId,
      job.documentId,
      job.revision,
      job.pageIndex,
      job.renderer,
    );

    const envelope = this.keys.encrypt(bytes, context);
    const inserted = await this.database`
      WITH confirmed AS (
        UPDATE infra.preview_jobs SET state='done',lease_token=NULL,lease_until=NULL
        WHERE job_id=${job.jobId} AND state='running' AND lease_token=${job.leaseToken} AND lease_until>clock_timestamp()
        RETURNING job_id
      )
      INSERT INTO documents.previews(job_id,envelope) SELECT job_id,${JSON.stringify(envelope)}::text::jsonb FROM confirmed RETURNING job_id
    `;
    return inserted.length === 1;
  }

  async renew(job: PreviewLease) {
    await this
      .database`UPDATE infra.preview_jobs SET lease_until=clock_timestamp()+interval '60 seconds'
          WHERE job_id=${job.jobId} AND lease_token=${job.leaseToken} AND lease_until>clock_timestamp()`;
  }

  async retry(job: PreviewLease) {
    await this.database`UPDATE infra.preview_jobs
        SET state=CASE WHEN attempts>=8 THEN 'dead' ELSE 'ready' END,
        run_at=clock_timestamp()+make_interval(secs=>least(900,5*power(2,attempts-1))::double precision),
        lease_token=NULL, lease_until=NULL
        WHERE job_id=${job.jobId} AND lease_token=${job.leaseToken} AND lease_until>clock_timestamp()`;
  }

  async readPage(ownerId: string, documentId: string, revision: number, index: number) {
    const [row] = await this.database<{ state: string; envelope: Envelope | null }[]>`
      SELECT j.state, p.envelope FROM infra.preview_jobs j LEFT JOIN documents.previews p USING(job_id)
      WHERE owner_id=${ownerId} AND document_id=${documentId} AND revision=${revision} AND page_index=${index} AND renderer=${rendererVersion}
    `;
    if (!row?.envelope) {
      return { status: row?.state === "dead" ? "failed" : "pending" } as const;
    }
    const bytes = this.keys.decrypt(
      row.envelope,
      previewContext(ownerId, documentId, revision, index, rendererVersion),
    );
    return { status: "ready", bytes } as const;
  }
}
