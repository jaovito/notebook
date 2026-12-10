import type { ProbeRepository } from "../../../application/ports/repositories/probe.repository";
import { evaluateOperation } from "../../../domain/policies/probe-operation.policy";
import type {
  ProbeOperation,
  ProbePage,
  Receipt,
} from "../../../domain/value-objects/probe-state.value-object";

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
