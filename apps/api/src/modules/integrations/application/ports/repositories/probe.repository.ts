import type {
  ProbeOperation,
  ProbePage,
  ProbeResult,
} from "../../../domain/value-objects/probe-state.value-object";

export interface ProbeRepository {
  read(): Promise<ProbePage>;
  apply(operation: ProbeOperation): Promise<ProbeResult>;
}
