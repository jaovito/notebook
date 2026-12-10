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

export type ProbeResult =
  | { outcome: "committed"; revision: number }
  | { outcome: "conflict"; revision: number }
  | { outcome: "key-reused" };
