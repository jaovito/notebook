import type { NotebookExportService } from "../../application/services/notebook-export.service";

export class ExportWorker {
  private timer: ReturnType<typeof setInterval> | undefined;
  private running: Promise<void> | undefined;

  constructor(private readonly exports: Pick<NotebookExportService, "process">) {}

  start() {
    if (this.timer) {
      return;
    }
    const wake = () => {
      if (!this.running) {
        this.running = this.exports
          .process()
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
}
