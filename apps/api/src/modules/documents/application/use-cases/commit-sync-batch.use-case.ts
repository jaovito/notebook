import type { Operation, PushResult } from "../dtos/commit-revision.dto";

export function commitSyncBatch(
  syncWrite: (
    ownerId: string,
    operation: Operation,
    expected: string,
  ) => Promise<PushResult>,
) {
  return async (ownerId: string, operations: Operation[], timeline: string) => {
    const results = [];
    for (const operation of operations) {
      const result = await syncWrite(ownerId, operation, timeline);
      results.push({ operationId: operation.operationId, ...result });
    }
    return results;
  };
}
