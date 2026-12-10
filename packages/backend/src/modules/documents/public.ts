import type { SQL } from "bun";
import type { ServerKeyring } from "../identity/public";
import { PdfAssets } from "./adapters/assets";
import { JobConsumer, PreviewJobs } from "./adapters/jobs";
import { type Operation, Records } from "./adapters/records";
import { guardTimeline, readTimeline } from "./adapters/timeline";

export { documentSchema } from "@caderno/document-model";
export { assetLimit, InvalidPdf } from "./adapters/assets";
export { previewContext } from "./adapters/jobs";
export type { Operation, Revision, WriteGuard } from "./adapters/records";
export { rotateTimeline, TimelineChanged } from "./adapters/timeline";

export function createDocuments(database: SQL, keys: ServerKeyring) {
  const records = new Records(database, keys);
  const assets = new PdfAssets(database, keys);
  const jobs = new PreviewJobs(database, keys, records, assets);
  const consumer = new JobConsumer(jobs);
  return {
    timeline: () => readTimeline(database),
    syncWrite: (ownerId: string, operation: Operation, expected: string) =>
      new Records(database, keys, (tx) => guardTimeline(tx, expected)).push(
        ownerId,
        operation,
      ),
    guardedRead: <T>(
      expected: string,
      read: (
        records: Pick<Records, "read" | "changes">,
        assets: Pick<PdfAssets, "get">,
      ) => Promise<T>,
    ) =>
      database.begin(async (tx) => {
        await guardTimeline(tx, expected);
        return read(new Records(tx, keys), new PdfAssets(tx, keys));
      }),
    read: records.read.bind(records),
    readScoped: records.readScoped.bind(records),
    async pagePreviewScoped(
      ownerId: string,
      id: string,
      notebookIds: readonly string[],
      revision: number,
      pageId: string,
    ) {
      if (!(await records.readScoped(ownerId, id, notebookIds, revision))) {
        return { status: "missing" } as const;
      }
      const preview = await jobs.read(ownerId, id, revision, pageId);
      return (await records.readScoped(ownerId, id, notebookIds, revision))
        ? preview
        : ({ status: "missing" } as const);
    },
    list: records.list.bind(records),
    push: records.push.bind(records),
    changes: records.changes.bind(records),
    history: records.history.bind(records),
    pagePreview: jobs.read.bind(jobs),
    assets,
    status: jobs.status.bind(jobs),
    start: (listener: SQL = database) => consumer.start(listener),
    close: () => consumer.close(),
  };
}
export type Documents = ReturnType<typeof createDocuments>;
