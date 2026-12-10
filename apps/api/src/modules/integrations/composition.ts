import type { SQL } from "bun";
import type { Documents } from "../documents/public";
import type { ServerKeyring } from "../identity/public";
import type { ManagementActor } from "./application/dtos/grant-management.dto";
import type { GrantSession } from "./application/ports/grant-session.port";
import { openNotebookAccess } from "./application/services/notebook-access.service";
import { NotebookExportService } from "./application/services/notebook-export.service";
import { createGrant } from "./application/use-cases/create-grant.use-case";
import { listGrants } from "./application/use-cases/list-grants.use-case";
import { revokeGrant } from "./application/use-cases/revoke-grant.use-case";
import { digestMutation } from "./infrastructure/crypto/mutation-digest.adapter";
import { ExportWorker } from "./infrastructure/jobs/export.worker";
import { PostgresExports } from "./infrastructure/repositories/postgres/export.repository";
import {
  grantAccess,
  postgresGrants,
} from "./infrastructure/repositories/postgres/grant.repository";
import { postgresMutations } from "./infrastructure/repositories/postgres/mutation.repository";
import { createGrantRoutes } from "./presentation/http/grants.routes";
import type { ProbeConfig } from "./presentation/mcp/bearer.auth";
import { createNotebookMcp } from "./presentation/mcp/notebook.server";

export class ExportJobs extends NotebookExportService {
  private readonly worker: ExportWorker;

  constructor(db: SQL, docs: Documents, keys: ServerKeyring) {
    super(new PostgresExports(db, keys), docs, {
      get: (ownerId, assetId) => docs.assets.get(ownerId, assetId),
      encode: (document, pdf) =>
        Buffer.from(
          JSON.stringify({
            format: 1,
            document,
            originalPdf: pdf ? Buffer.from(pdf).toString("base64") : undefined,
          }),
        ),
    });
    this.worker = new ExportWorker(this);
  }

  start() {
    this.worker.start();
  }

  close() {
    return this.worker.close();
  }
}

export function createNotebookServices(db: SQL, docs: Documents, keys: ServerKeyring) {
  const access = grantAccess(db);
  const mutations = postgresMutations(db, docs);
  const jobs = new ExportJobs(db, docs, keys);
  return {
    audit: access.audit,
    currentGrant: access.current,
    jobs,
    open: (session: GrantSession) =>
      openNotebookAccess(
        { docs, mutations, digest: digestMutation, jobs, samples: access.samples },
        session,
      ),
  };
}

export function grantStore(db: SQL) {
  const repository = postgresGrants(db);
  return {
    create: createGrant(repository),
    revoke: revokeGrant(repository),
    list: repository.list,
  };
}

export function createGrantManagement(db: SQL, docs: Documents) {
  const grants = grantStore(db);
  return { ...grants, list: listGrants(grants, grantAccess(db).samples, docs) };
}

export type NotebookServices = ReturnType<typeof createNotebookServices>;

export type GrantManagement = ReturnType<typeof createGrantManagement>;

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
