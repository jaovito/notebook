import type {
  PreviewJobRepository,
  PreviewLease,
} from "../../application/ports/repositories/preview-job.repository";

export class PreviewWorker {
  private nextCleanup = 0;

  constructor(
    private readonly jobs: PreviewJobRepository,
    private readonly render: (job: PreviewLease) => Promise<Uint8Array>,
    private readonly collectExpired: () => Promise<void>,
  ) {}

  async dispatch() {
    if (Date.now() >= this.nextCleanup) {
      await this.collectExpired();
      this.nextCleanup = Date.now() + 15 * 60 * 1000;
    }
    await this.jobs.dispatch();
  }

  async processOne() {
    const job = await this.jobs.claim();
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
        await this.jobs.renew(job);
      } catch {
        /* Completion still requires a live lease in PostgreSQL. */
      } finally {
        renewing = false;
      }
    }, 15000);

    try {
      const bytes = await this.render(job);
      await this.jobs.finish(job, bytes);
    } catch {
      await this.jobs.retry(job);
    } finally {
      clearInterval(heartbeat);
    }
    return true;
  }
}
