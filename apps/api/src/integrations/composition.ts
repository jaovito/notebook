import type { Documents } from "@caderno/backend/documents";
import type { ServerKeyring } from "@caderno/backend/identity";
import {
  createGrantManagement,
  createNotebookServices,
  type ManagementActor,
} from "@caderno/backend/integrations";
import type { SQL } from "bun";
import { createGrantRoutes } from "./http/grant-routes";
import { createNotebookMcp } from "./mcp/notebook-server";
import type { ProbeConfig } from "./probe-auth";

export function grantRoutes(
  db: SQL,
  docs: Documents,
  authorize: (request: Request, write: boolean) => Promise<ManagementActor | null>,
  provider?: { issuer: string; clientId: string },
) {
  return createGrantRoutes(createGrantManagement(db, docs), authorize, provider);
}

export function notebookMcp(
  config: ProbeConfig,
  db: SQL,
  docs: Documents,
  keys: ServerKeyring,
) {
  return createNotebookMcp(config, createNotebookServices(db, docs, keys));
}
