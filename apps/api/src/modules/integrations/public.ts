export { grantScopes } from "@caderno/api-contracts/grants";
export { currentGrant, notebookSamples } from "./adapters/grants";
export { memoryProbe } from "./adapters/memory";
export { postgresProbe } from "./adapters/postgres";
export { collectExports } from "./adapters/postgres-exports";
export type { GrantManagement } from "./application/manage-grants";
export type { NotebookAccess, NotebookServices } from "./composition";
export { createGrantManagement, createNotebookServices, grantStore } from "./composition";
export type {
  Grant,
  GrantScope,
  ManagementActor,
  Principal,
} from "./domain/grant";
export {
  type ProbeRepository,
  probeNotebookId,
  probePageId,
  type Shape,
  shapes,
} from "./domain/probe";
