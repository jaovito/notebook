import type { SQL } from "bun";
import type { PdfAssetRepository } from "../../../application/ports/repositories/pdf-asset.repository";
import type { RevisionRepository } from "../../../application/ports/repositories/revision.repository";
import type { TimelineRepository } from "../../../application/ports/repositories/timeline.repository";
import { TimelineChanged } from "../../../domain/errors/timeline-changed.error";

export async function readTimeline(db: SQL) {
  const [row] = await db<{ id: string }[]>`SELECT id FROM sync.timeline WHERE singleton`;
  if (!row) {
    throw new Error("The sync timeline is unavailable.");
  }
  return row.id;
}

export async function guardTimeline(tx: SQL, expected: string) {
  // Restore promotion holds the exclusive counterpart until the new history commits.
  await tx`SELECT pg_advisory_xact_lock_shared(106759,3)`;
  if ((await readTimeline(tx)) !== expected) {
    throw new TimelineChanged("The server history changed.");
  }
  return true;
}

export async function rotateTimeline(tx: SQL) {
  await tx`SELECT pg_advisory_xact_lock(106759,3)`;
  await tx`UPDATE sync.timeline SET id=gen_random_uuid() WHERE singleton`;
}

export function postgresTimelineRepository(
  database: SQL,
  bindReaders: (tx: SQL) => {
    records: RevisionRepository;
    assets: PdfAssetRepository;
  },
): TimelineRepository {
  return {
    guardedRead: (expected, read) =>
      database.begin(async (tx) => {
        await guardTimeline(tx, expected);
        const { records, assets } = bindReaders(tx);
        return read(records, assets);
      }),
  };
}
