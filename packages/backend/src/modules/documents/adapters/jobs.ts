import type { NotebookPage } from "@caderno/document-model";
import type { SQL } from "bun";
import type { Envelope, ServerKeyring } from "../../identity/public";
import type { PdfAssets } from "./assets";
import { jobChannel, type Records, rendererVersion } from "./records";
import { renderPreview } from "./render";

export interface PreviewJob {
  job_id: string;
  owner_id: string;
  document_id: string;
  revision: number;
  renderer: number;
  page_index: number;
  lease_token: string;
}
export function previewContext(
  ownerId: string,
  documentId: string,
  revision: number,
  pageIndex: number,
  renderer: number,
) {
  return {
    ownerId,
    objectId: JSON.stringify(["preview", documentId, pageIndex, renderer]),
    revision,
    purpose: "asset" as const,
  };
}

export class PreviewJobs {
  constructor(
    private readonly database: SQL,
    private readonly keys: ServerKeyring,
    private readonly records: Records,
    private readonly assets: PdfAssets,
  ) {}

  private nextCleanup = 0;
  async dispatch() {
    if (Date.now() >= this.nextCleanup) {
      await this.assets.collectExpired();
      this.nextCleanup = Date.now() + 15 * 60 * 1000;
    }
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

  async claim(): Promise<PreviewJob | null> {
    await this
      .database`UPDATE infra.preview_jobs SET state='dead', lease_token=NULL, lease_until=NULL
      WHERE state='running' AND lease_until<=clock_timestamp() AND attempts>=8`;
    const [job] = await this.database<PreviewJob[]>`
      WITH candidate AS (
        SELECT job_id FROM infra.preview_jobs WHERE attempts<8 AND
        ((state='ready' AND run_at<=clock_timestamp()) OR (state='running' AND lease_until<=clock_timestamp()))
        ORDER BY run_at,job_id LIMIT 1 FOR UPDATE SKIP LOCKED
      )
      UPDATE infra.preview_jobs j SET state='running', attempts=attempts+1, lease_token=gen_random_uuid(),
        lease_until=clock_timestamp()+interval '60 seconds' FROM candidate c WHERE j.job_id=c.job_id
      RETURNING j.job_id,j.owner_id,j.document_id,j.revision,j.renderer,j.page_index,j.lease_token
    `;
    return job ?? null;
  }

  async finish(job: PreviewJob, bytes: Uint8Array): Promise<boolean> {
    const context = previewContext(
      job.owner_id,
      job.document_id,
      job.revision,
      job.page_index,
      job.renderer,
    );

    const envelope = this.keys.encrypt(bytes, context);
    const inserted = await this.database`
      WITH confirmed AS (
        UPDATE infra.preview_jobs SET state='done',lease_token=NULL,lease_until=NULL
        WHERE job_id=${job.job_id} AND state='running' AND lease_token=${job.lease_token} AND lease_until>clock_timestamp()
        RETURNING job_id
      )
      INSERT INTO documents.previews(job_id,envelope) SELECT job_id,${JSON.stringify(envelope)}::text::jsonb FROM confirmed RETURNING job_id
    `;
    return inserted.length === 1;
  }

  private async attempt(job: PreviewJob) {
    const document = (
      await this.records.read(job.owner_id, job.document_id, job.revision)
    )?.document;

    const page: NotebookPage | undefined = document?.pages[job.page_index];
    if (!document || !page || job.renderer !== rendererVersion) {
      throw new Error("Unsupported preview source.");
    }
    const pdf =
      page.pdfPageIndex !== undefined && document.pdfAssetId
        ? await this.assets.get(job.owner_id, document.pdfAssetId)
        : null;

    const bytes = await renderPreview(page, pdf);
    await this.finish(job, bytes);
  }

  async processOne() {
    const job = await this.claim();
    if (!job) {
      return false;
    }
    let renewing = false;

    const heartbeat = setInterval(async () => {
      if (renewing) {
        return;
      }
      renewing = true;
      try {
        await this
          .database`UPDATE infra.preview_jobs SET lease_until=clock_timestamp()+interval '60 seconds'
          WHERE job_id=${job.job_id} AND lease_token=${job.lease_token} AND lease_until>clock_timestamp()`;
      } catch {
        /* Completion still requires a live lease in PostgreSQL. */
      } finally {
        renewing = false;
      }
    }, 15000);

    try {
      await this.attempt(job);
    } catch {
      await this.database`UPDATE infra.preview_jobs
        SET state=CASE WHEN attempts>=8 THEN 'dead' ELSE 'ready' END,
        run_at=clock_timestamp()+make_interval(secs=>least(900,5*power(2,attempts-1))::double precision),
        lease_token=NULL, lease_until=NULL
        WHERE job_id=${job.job_id} AND lease_token=${job.lease_token} AND lease_until>clock_timestamp()`;
    } finally {
      clearInterval(heartbeat);
    }
    return true;
  }

  async read(ownerId: string, documentId: string, revision: number, pageId: string) {
    const source = await this.records.read(ownerId, documentId, revision);
    const index = source?.document.pages.findIndex((page) => page.id === pageId) ?? -1;
    if (index < 0 || source?.document.trashed) {
      return { status: "missing" } as const;
    }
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

export class JobConsumer {
  private stopped = true;
  private running: Promise<void> | undefined;
  private timer: ReturnType<typeof setInterval> | undefined;
  private subscription: Promise<SQL.ListenSubscription | undefined> | undefined;

  constructor(private readonly jobs: PreviewJobs) {}

  start(listener: SQL) {
    if (!this.stopped) {
      return;
    }
    this.stopped = false;
    const wake = () => {
      if (!this.stopped && !this.running) {
        this.running = this.drain()
          .catch(() => {
            console.error("Background preview queue unavailable.");
          })
          .finally(() => {
            this.running = undefined;
          });
      }
    };
    this.timer = setInterval(wake, 5000);
    this.subscription = listener.listen(jobChannel, wake, wake).catch(() => undefined);
    wake();
  }

  private async drain() {
    await this.jobs.dispatch();
    while (!this.stopped && (await this.jobs.processOne())) {
      // The next claim starts after the previous render releases its CPU and memory.
    }
  }

  async close() {
    this.stopped = true;
    clearInterval(this.timer);
    await (await this.subscription)?.unlisten();
    await this.running;
  }
}
