import type { NotebookDocument } from "@notebook/document-model";

export class DocumentSaveQueue {
  private waiting = new Map<string, { document: NotebookDocument; queuedAt: number }>();
  private scheduled: ReturnType<typeof setTimeout> | undefined;
  private running: Promise<void> | undefined;

  constructor(
    private persist: (document: NotebookDocument, queuedAt: number) => Promise<void>,
  ) {}

  enqueue(document: NotebookDocument) {
    const queuedAt = this.waiting.get(document.id)?.queuedAt ?? performance.now();
    this.waiting.set(document.id, { document, queuedAt });
    if (this.scheduled === undefined && !this.running) {
      // A fixed window lets input paint first without postponing a busy writer indefinitely.
      this.scheduled = setTimeout(() => void this.flush(), 32);
    }
  }

  flush() {
    clearTimeout(this.scheduled);
    this.scheduled = undefined;
    if (this.running) {
      return this.running;
    }
    if (!this.waiting.size) {
      return Promise.resolve();
    }
    this.running = this.drain();
    return this.running;
  }

  private async drain() {
    try {
      for (const [id, { document, queuedAt }] of this.waiting) {
        this.waiting.delete(id);
        await this.persist(document, queuedAt);
      }
    } finally {
      this.running = undefined;
    }
  }
}
