import type { SQL } from "bun";
import type { Documents } from "../documents/public";
import type { ServerKeyring } from "../identity/public";
import { ExportWorker } from "./adapters/export-worker";
import { grantAccess, postgresGrants } from "./adapters/grants";
import { PostgresExports } from "./adapters/postgres-exports";
import { postgresMutations } from "./adapters/postgres-mutations";
import { ExportNotebook } from "./application/export-notebook";
import { grantedExports } from "./application/granted-exports";
import { grantCommands, manageGrants } from "./application/manage-grants";
import { notebookCommands } from "./application/notebook-commands";
import type { GrantSession } from "./application/notebook-ports";
import { notebookQueries } from "./application/notebook-queries";

export class ExportJobs extends ExportNotebook {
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
    open(session: GrantSession) {
      return {
        grant: session.grant,
        exports: grantedExports(jobs, docs, session),
        commands: notebookCommands(docs, mutations, session),
        queries: notebookQueries(docs, access.samples, session),
      };
    },
  };
}

export function grantStore(db: SQL) {
  return grantCommands(postgresGrants(db));
}

export function createGrantManagement(db: SQL, docs: Documents) {
  return manageGrants(grantStore(db), grantAccess(db).samples, docs);
}

export type NotebookServices = ReturnType<typeof createNotebookServices>;
export type NotebookAccess = ReturnType<NotebookServices["open"]>;
