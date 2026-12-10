export const probePageId = "geometry-page";
export const probeNotebookId = "geometry-lab";
export const shapes = ["triangle", "square", "circle"] as const;

export type Shape = (typeof shapes)[number];

export interface ProbePage {
  revision: number;
  shape: Shape;
}

export interface ProbeOperation {
  baseRevision: number;
  shape: Shape;
  operationId: string;
}

export interface Receipt extends ProbeOperation {
  revision: number;
}

export interface ProbeRepository {
  read(): Promise<ProbePage>;
  apply(operation: ProbeOperation): Promise<ProbeResult>;
}

export type ProbeResult =
  | { outcome: "committed"; revision: number }
  | { outcome: "conflict"; revision: number }
  | { outcome: "key-reused" };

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
