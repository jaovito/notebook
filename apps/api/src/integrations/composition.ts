import type { SQL } from "bun";
import type { Documents } from "../modules/documents/public";
import type { ServerKeyring } from "../modules/identity/public";
import {
  createGrantManagement,
  createNotebookServices,
  type ManagementActor,
} from "../modules/integrations/public";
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
