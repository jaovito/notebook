import type { NotebookDocument } from "@notebook/document-model";
import {
  type PreparedSnapshot,
  packSnapshot,
  type SnapshotJob,
  type SnapshotReply,
} from "./snapshot";

interface Request {
  resolve: (snapshot: PreparedSnapshot) => void;
  reject: (error: Error) => void;
}

export class SnapshotWriter {
  private worker: Worker | undefined;
  private previous: NotebookDocument | undefined;
  private sequence = 0;
  private requests = new Map<number, Request>();

  constructor(
    private key: CryptoKey,
    private vaultId: string,
  ) {}

  private start() {
    const worker = new Worker(new URL("./snapshot.worker.ts", import.meta.url), {
      type: "module",
    });
    worker.onmessage = ({ data }: MessageEvent<SnapshotReply>) => {
      const request = this.requests.get(data.id);
      this.requests.delete(data.id);
      if ("error" in data) {
        request?.reject(new Error(data.error));
      } else {
        request?.resolve(data.snapshot);
      }
    };
    worker.onerror = () => this.close();
    worker.onmessageerror = () => this.close();
    this.worker = worker;
    return worker;
  }

  prepare(document: NotebookDocument, revision: number) {
    const worker = this.worker ?? this.start();
    const id = ++this.sequence;
    const job: SnapshotJob = {
      id,
      revision,
      key: this.key,
      vaultId: this.vaultId,
      input: packSnapshot(document, this.previous),
    };
    return new Promise<PreparedSnapshot>((resolve, reject) => {
      worker.postMessage(job);
      this.previous = document;
      this.requests.set(id, { resolve, reject });
    });
  }

  close() {
    this.worker?.terminate();
    this.worker = undefined;
    this.previous = undefined;
    for (const request of this.requests.values()) {
      request.reject(
        new Error("The local save worker stopped. Your edits are still in memory."),
      );
    }
    this.requests.clear();
  }
}
