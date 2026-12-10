export {
  currentGrant,
  type GrantScope,
  grantScopes,
  grantStore,
  type ManagementActor,
  notebookSamples,
  type Principal,
} from "./adapters/grants";
export { memoryProbe } from "./adapters/memory";
export { postgresProbe } from "./adapters/postgres";
export {
  type ProbeRepository,
  probeNotebookId,
  probePageId,
  type Shape,
  shapes,
} from "./domain/probe";
