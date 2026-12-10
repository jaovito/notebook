import type { SQL } from "bun";
import type { Documents } from "../documents/public";
import type { ServerKeyring } from "../identity/public";
import type { GrantSession } from "./application/ports/grant-session.port";
import { NotebookExportService } from "./application/services/notebook-export.service";
import { scopedMutations } from "./application/services/scoped-mutation.service";
import { addStudyFeedback } from "./application/use-cases/add-study-feedback.use-case";
import { appendNoteBlocks } from "./application/use-cases/append-note-blocks.use-case";
import { createGrant } from "./application/use-cases/create-grant.use-case";
import { createNote } from "./application/use-cases/create-note.use-case";
import { editNoteBlocks } from "./application/use-cases/edit-note-blocks.use-case";
import { getMutationStatus } from "./application/use-cases/get-mutation-status.use-case";
import { getNote } from "./application/use-cases/get-note.use-case";
import { getPagePreview } from "./application/use-cases/get-page-preview.use-case";
import { listGrants } from "./application/use-cases/list-grants.use-case";
import { listNoteRevisions } from "./application/use-cases/list-note-revisions.use-case";
import { listNotebooks } from "./application/use-cases/list-notebooks.use-case";
import { readNoteExport } from "./application/use-cases/read-note-export.use-case";
import { requestNoteExport } from "./application/use-cases/request-note-export.use-case";
import { revokeGrant } from "./application/use-cases/revoke-grant.use-case";
import { searchNotes } from "./application/use-cases/search-notes.use-case";
import { digestMutation } from "./infrastructure/crypto/mutation-digest.adapter";
import { ExportWorker } from "./infrastructure/jobs/export.worker";
import { PostgresExports } from "./infrastructure/repositories/postgres/export.repository";
import {
  grantAccess,
  postgresGrants,
} from "./infrastructure/repositories/postgres/grant.repository";
import { postgresMutations } from "./infrastructure/repositories/postgres/mutation.repository";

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
    open(session: GrantSession) {
      const mutationsService = scopedMutations(docs, mutations, session, digestMutation);

      return {
        grant: session.grant,
        exports: {
          request: requestNoteExport(jobs, docs, session),
          load: readNoteExport(jobs, docs, session),
        },
        commands: {
          create: createNote(docs, session.grant, mutationsService),
          append: appendNoteBlocks(mutationsService),
          feedback: addStudyFeedback(mutationsService),
          edit: editNoteBlocks(mutationsService),
          status: getMutationStatus(mutations, session.grant.ownerId, mutationsService),
        },
        queries: {
          listNotebooks: listNotebooks(docs, session, access.samples),
          get: getNote(docs, session),
          search: searchNotes(docs, session),
          history: listNoteRevisions(docs, session),
          pageImage: getPagePreview(docs, session),
        },
      };
    },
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
export type NotebookAccess = ReturnType<NotebookServices["open"]>;

export type GrantManagement = ReturnType<typeof createGrantManagement>;
