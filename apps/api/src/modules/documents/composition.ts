import type { SQL } from "bun";
import type { ServerKeyring } from "../identity/public";
import type { Operation } from "./application/dtos/commit-revision.dto";
import type { PdfAssetRepository } from "./application/ports/repositories/pdf-asset.repository";
import type { PreviewJobRepository } from "./application/ports/repositories/preview-job.repository";
import type { RevisionRepository } from "./application/ports/repositories/revision.repository";
import type { RevisionWriteGuard } from "./application/ports/repositories/revision-write.repository";
import { commitRevision } from "./application/use-cases/commit-revision.use-case";
import { commitSyncBatch } from "./application/use-cases/commit-sync-batch.use-case";
import { readPagePreview } from "./application/use-cases/read-page-preview.use-case";
import { readPdfAsset } from "./application/use-cases/read-pdf-asset.use-case";
import { readScopedPreview } from "./application/use-cases/read-scoped-preview.use-case";
import { readSyncBase } from "./application/use-cases/read-sync-base.use-case";
import { readSyncChanges } from "./application/use-cases/read-sync-changes.use-case";
import { renderPagePreview } from "./application/use-cases/render-page-preview.use-case";
import { stagePdfUpload } from "./application/use-cases/stage-pdf-upload.use-case";
import { storePdf } from "./application/use-cases/store-pdf.use-case";
import type { RevisionSource } from "./domain/entities/revision.entity";
import { assetDigest } from "./infrastructure/crypto/content-digest.adapter";
import { PreviewListener } from "./infrastructure/jobs/preview-listener.worker";
import { rendererVersion } from "./infrastructure/jobs/preview-queue.settings";
import { PreviewWorker } from "./infrastructure/jobs/preview-queue.worker";
import { renderPreview } from "./infrastructure/pdf/page-preview.renderer";
import { inspectPdf } from "./infrastructure/pdf/pdf.adapter";
import { PostgresPdfAssetRepository } from "./infrastructure/repositories/postgres/pdf-asset.repository";
import { PostgresPreviewJobRepository } from "./infrastructure/repositories/postgres/preview-job.repository";
import { PostgresRevisionRepository } from "./infrastructure/repositories/postgres/revision.repository";
import { PostgresRevisionWriteRepository } from "./infrastructure/repositories/postgres/revision-write.repository";
import {
  postgresTimelineRepository,
  readTimeline,
} from "./infrastructure/repositories/postgres/timeline.repository";

export type WriteGuard = RevisionWriteGuard<SQL>;

export function createPreviewWorker(
  jobs: PreviewJobRepository,
  records: RevisionRepository,
  assets: PdfAssetRepository,
) {
  const render = renderPagePreview(records, assets, {
    render: renderPreview,
    version: rendererVersion,
  });
  return new PreviewWorker(jobs, render, () => assets.collectExpired());
}

export function createDocuments(database: SQL, keys: ServerKeyring) {
  const bindReaders = (connection: SQL) => ({
    records: new PostgresRevisionRepository(connection, keys),
    assets: new PostgresPdfAssetRepository(connection, keys),
  });

  const { records, assets } = bindReaders(database);
  const writer = new PostgresRevisionWriteRepository(database, keys);
  const jobs = new PostgresPreviewJobRepository(database, keys);
  const timeline = postgresTimelineRepository(database, bindReaders);

  const consumer = new PreviewListener(createPreviewWorker(jobs, records, assets));
  const preview = readPagePreview(records, jobs);
  const upload = stagePdfUpload(assets, { digest: assetDigest, pageCount: inspectPdf });
  const syncWrite = (owner: string, operation: Operation, expected: string) =>
    commitRevision(writer, owner, operation, "owner", { timeline: expected });

  return {
    ...timeline,
    timeline: () => readTimeline(database),
    syncWrite,
    syncBatch: commitSyncBatch(syncWrite),
    syncBase: readSyncBase.bind(null, timeline),
    syncChanges: readSyncChanges.bind(null, timeline),
    readAsset: readPdfAsset.bind(null, timeline, assets),
    read: records.read.bind(records),
    readScoped: records.readScoped.bind(records),
    pagePreviewScoped: readScopedPreview(records, preview),
    list: records.list.bind(records),
    push: (
      ownerId: string,
      operation: Operation,
      source: RevisionSource = "owner",
      guard?: WriteGuard,
      onAppend?: (tx: SQL, revision: number) => Promise<void>,
    ) => commitRevision(writer, ownerId, operation, source, { guard, onAppend }),
    changes: records.changes.bind(records),
    history: records.history.bind(records),
    pagePreview: preview,
    assets: {
      begin: assets.begin.bind(assets),
      finalize: assets.finalize.bind(assets),
      upload,
      put: storePdf(assets, assetDigest, upload),
      get: assets.get.bind(assets),
      collectExpired: assets.collectExpired.bind(assets),
    },
    status: jobs.status.bind(jobs),
    start: (listener: SQL = database) => consumer.start(listener),
    close: () => consumer.close(),
  };
}
export type Documents = ReturnType<typeof createDocuments>;
