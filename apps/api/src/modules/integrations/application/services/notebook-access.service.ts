import type { GrantSession } from "../ports/grant-session.port";
import type { MutationDigest } from "../ports/mutation-digest.port";
import type {
  GrantedDocumentQueries,
  NotebookSamples,
} from "../ports/repositories/granted-document.repository";
import type { MutationRepository } from "../ports/repositories/mutation.repository";
import { addStudyFeedback } from "../use-cases/add-study-feedback.use-case";
import { appendNoteBlocks } from "../use-cases/append-note-blocks.use-case";
import { createNote } from "../use-cases/create-note.use-case";
import { editNoteBlocks } from "../use-cases/edit-note-blocks.use-case";
import { getMutationStatus } from "../use-cases/get-mutation-status.use-case";
import { getNote } from "../use-cases/get-note.use-case";
import { getPagePreview } from "../use-cases/get-page-preview.use-case";
import { listNoteRevisions } from "../use-cases/list-note-revisions.use-case";
import { listNotebooks } from "../use-cases/list-notebooks.use-case";
import { readNoteExport } from "../use-cases/read-note-export.use-case";
import { requestNoteExport } from "../use-cases/request-note-export.use-case";
import { searchNotes } from "../use-cases/search-notes.use-case";
import type { NotebookExportService } from "./notebook-export.service";
import { scopedMutations } from "./scoped-mutation.service";

interface NotebookResources {
  docs: GrantedDocumentQueries;
  mutations: MutationRepository;
  digest: MutationDigest;
  jobs: Pick<NotebookExportService, "request" | "load">;
  samples: NotebookSamples;
}

export function openNotebookAccess(
  { docs, mutations, digest, jobs, samples }: NotebookResources,
  session: GrantSession,
) {
  const mutationsService = scopedMutations(docs, mutations, session, digest);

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
      listNotebooks: listNotebooks(docs, session, samples),
      get: getNote(docs, session),
      search: searchNotes(docs, session),
      history: listNoteRevisions(docs, session),
      pageImage: getPagePreview(docs, session),
    },
  };
}

export type NotebookAccess = ReturnType<typeof openNotebookAccess>;
