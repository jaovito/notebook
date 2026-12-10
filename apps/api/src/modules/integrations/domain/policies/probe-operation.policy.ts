import type {
  ProbeOperation,
  ProbePage,
  ProbeResult,
  Receipt,
} from "../value-objects/probe-state.value-object";

export function evaluateOperation(
  current: ProbePage,
  previous: Receipt | undefined,
  operation: ProbeOperation,
): ProbeResult {
  if (previous) {
    if (
      previous.baseRevision !== operation.baseRevision ||
      previous.shape !== operation.shape
    ) {
      return { outcome: "key-reused" };
    }

    return { outcome: "committed", revision: previous.revision };
  }

  if (current.revision !== operation.baseRevision) {
    return { outcome: "conflict", revision: current.revision };
  }

  return { outcome: "committed", revision: current.revision + 1 };
}
