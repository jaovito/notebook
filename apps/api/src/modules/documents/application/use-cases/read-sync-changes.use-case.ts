import type { TimelineRepository } from "../ports/repositories/timeline.repository";

export function readSyncChanges(
  repository: TimelineRepository,
  ownerId: string,
  cursor: string,
  timeline: string,
) {
  return repository.guardedRead(timeline, (records) => records.changes(ownerId, cursor));
}
