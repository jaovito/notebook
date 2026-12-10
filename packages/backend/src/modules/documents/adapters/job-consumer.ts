import type { SQL } from "bun";
import type { PreviewJobs } from "./jobs";
import { jobChannel } from "./preview-format";

export class JobConsumer {
  private stopped = true;
  private running: Promise<void> | undefined;
  private timer: ReturnType<typeof setInterval> | undefined;
  private subscription: Promise<SQL.ListenSubscription | undefined> | undefined;

  constructor(private readonly jobs: Pick<PreviewJobs, "dispatch" | "processOne">) {}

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
