import type { Operation, PushResult, Revision } from "../domain/revision";

interface SyncRecords {
  read(ownerId: string, id: string, at?: number): Promise<Revision | null>;
  changes(
    ownerId: string,
    cursor: string,
  ): Promise<{
    cursor: string;
    changes: Revision[];
    hasMore: boolean;
  }>;
}

interface AssetReader {
  get(ownerId: string, id: string): Promise<Uint8Array<ArrayBuffer> | null>;
}

export interface TimelineRepository {
  guardedRead<T>(
    expected: string,
    read: (records: SyncRecords, assets: AssetReader) => Promise<T>,
  ): Promise<T>;
  syncWrite(ownerId: string, operation: Operation, expected: string): Promise<PushResult>;
}

export function synchronizeDocuments(
  repository: TimelineRepository,
  assets: AssetReader,
) {
  return {
    syncBase: (ownerId: string, id: string, at: number, timeline: string) =>
      repository.guardedRead(timeline, (records) => records.read(ownerId, id, at)),
    syncChanges: (ownerId: string, cursor: string, timeline: string) =>
      repository.guardedRead(timeline, (records) => records.changes(ownerId, cursor)),
    readAsset: (ownerId: string, id: string, timeline?: string) =>
      timeline
        ? repository.guardedRead(timeline, (_, reader) => reader.get(ownerId, id))
        : assets.get(ownerId, id),
    async syncBatch(ownerId: string, operations: Operation[], timeline: string) {
      const results = [];
      for (const operation of operations) {
        const result = await repository.syncWrite(ownerId, operation, timeline);
        results.push({ operationId: operation.operationId, ...result });
      }
      return results;
    },
  };
}
