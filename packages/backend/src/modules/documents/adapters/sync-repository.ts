import type { SQL } from "bun";
import type { ServerKeyring } from "../../identity/public";
import type { TimelineRepository } from "../application/synchronization";
import { PdfAssets } from "./assets";
import { Records } from "./records";
import { RevisionWriter } from "./revision-writer";
import { guardTimeline } from "./timeline";

export function postgresSyncRepository(
  database: SQL,
  keys: ServerKeyring,
): TimelineRepository {
  return {
    syncWrite: (ownerId, operation, expected) =>
      new RevisionWriter(database, keys, expected).push(ownerId, operation),
    guardedRead: (expected, read) =>
      database.begin(async (tx) => {
        await guardTimeline(tx, expected);
        return read(new Records(tx, keys), new PdfAssets(tx, keys));
      }),
  };
}
