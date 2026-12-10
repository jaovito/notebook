import type { TimelineRepository } from "../ports/repositories/timeline.repository";

export function readSyncBase(
  repository: TimelineRepository,
  ownerId: string,
  id: string,
  at: number,
  timeline: string,
) {
  return repository.guardedRead(timeline, (records) => records.read(ownerId, id, at));
}
