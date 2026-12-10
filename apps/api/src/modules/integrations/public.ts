export { type GrantScope, grantScopes } from "@notebook/api-contracts/grants";
export type { ManagementActor } from "./application/dtos/grant-management.dto";
export type { ProbeRepository } from "./application/ports/repositories/probe.repository";
export type { NotebookAccess } from "./application/services/notebook-access.service";
export type { GrantManagement, NotebookServices } from "./composition";
export {
  createGrantManagement,
  createNotebookServices,
  grantRoutes,
  grantStore,
  notebookMcp,
  notebookOAuth,
} from "./composition";
export type { Grant } from "./domain/entities/grant.entity";
export type { Principal } from "./domain/value-objects/principal.value-object";
export {
  probeNotebookId,
  probePageId,
  type Shape,
  shapes,
} from "./domain/value-objects/probe-state.value-object";
export { memoryProbe } from "./infrastructure/repositories/memory/probe.repository";
export { collectExports } from "./infrastructure/repositories/postgres/export.repository";
export {
  currentGrant,
  notebookSamples,
} from "./infrastructure/repositories/postgres/grant.repository";
export { collectOAuthState } from "./infrastructure/repositories/postgres/oauth-state.repository";
export { postgresProbe } from "./infrastructure/repositories/postgres/probe.repository";
export type { ProbeConfig } from "./presentation/mcp/bearer.auth";
export { createProbe } from "./presentation/mcp/probe.server";
