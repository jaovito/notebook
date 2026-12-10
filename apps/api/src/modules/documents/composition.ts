import type { SQL } from "bun";
import type { ServerKeyring } from "../identity/public";
import { assetDigest, PdfAssets } from "./adapters/assets";
import { JobConsumer } from "./adapters/job-consumer";
import { PreviewJobs } from "./adapters/jobs";
import { inspectPdf } from "./adapters/pdf";
import { Records } from "./adapters/records";
import { RevisionWriter } from "./adapters/revision-writer";
import { postgresSyncRepository } from "./adapters/sync-repository";
import { readTimeline } from "./adapters/timeline";
import { pdfUploads } from "./application/pdf-uploads";
import { readScopedPreview } from "./application/read-scoped-preview";
import { synchronizeDocuments } from "./application/synchronization";

export function createDocuments(database: SQL, keys: ServerKeyring) {
  const records = new Records(database, keys);
  const writer = new RevisionWriter(database, keys);
  const assets = new PdfAssets(database, keys);
  const jobs = new PreviewJobs(database, keys, records, assets);
  const consumer = new JobConsumer(jobs);
  const timeline = postgresSyncRepository(database, keys);
  return {
    ...timeline,
    ...synchronizeDocuments(timeline, assets),
    timeline: () => readTimeline(database),
    read: records.read.bind(records),
    readScoped: records.readScoped.bind(records),
    pagePreviewScoped: readScopedPreview(records, jobs),
    list: records.list.bind(records),
    push: writer.push.bind(writer),
    changes: records.changes.bind(records),
    history: records.history.bind(records),
    pagePreview: jobs.read.bind(jobs),
    assets: {
      ...pdfUploads(assets, assetDigest, inspectPdf),
      get: assets.get.bind(assets),
      collectExpired: assets.collectExpired.bind(assets),
    },
    status: jobs.status.bind(jobs),
    start: (listener: SQL = database) => consumer.start(listener),
    close: () => consumer.close(),
  };
}
export type Documents = ReturnType<typeof createDocuments>;
