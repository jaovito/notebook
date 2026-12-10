import {
  evaluateOperation,
  type ProbeOperation,
  type ProbePage,
  type ProbeRepository,
  type Receipt,
} from "../domain/probe";

export function memoryProbe(): ProbeRepository {
  let page: ProbePage = { revision: 1, shape: "triangle" };
  const receipts = new Map<string, Receipt>();

  return {
    read() {
      return Promise.resolve({ ...page });
    },
    apply(operation: ProbeOperation) {
      const previous = receipts.get(operation.operationId);
      const result = evaluateOperation(page, previous, operation);

      if (result.outcome === "committed" && !previous) {
        page = { revision: result.revision, shape: operation.shape };
        receipts.set(operation.operationId, { ...operation, revision: result.revision });
      }

      return Promise.resolve(result);
    },
  };
}
