import type { NotebookDocument } from "@caderno/document-model";
import { type BlockEdit, replaceText, updatePage } from "../domain/note-edit";
import type {
  GrantedDocuments,
  GrantSession,
  MutationRepository,
} from "./notebook-ports";
import { scopedMutations } from "./publish-mutation";

interface NoteReference {
  operationId: string;
  noteId: string;
  baseRevision: number;
}
export function notebookCommands(
  docs: GrantedDocuments,
  repository: MutationRepository,
  session: GrantSession,
) {
  const { grant } = session;
  const owner = grant.ownerId;
  const { publish, status } = scopedMutations(docs, repository, session);
  async function create(input: {
    notebookId: string;
    noteId: string;
    operationId: string;
    title: string;
    body?: string | undefined;
  }) {
    if (!grant.notebookIds.includes(input.notebookId)) {
      return null;
    }
    const sample = await docs.list(owner, [input.notebookId]);
    const book = sample.documents[0]?.document.notebook;
    if (!book) {
      return null;
    }
    const note: NotebookDocument = {
      schemaVersion: 1,
      id: input.noteId,
      notebookId: input.notebookId,
      notebook: book,
      title: input.title,
      favorite: false,
      trashed: false,
      pages: [
        {
          id: input.operationId,
          title: "Page 1",
          strokes: [],
          texts: input.body
            ? [{ id: input.operationId, x: 40, y: 64, text: input.body }]
            : [],
        },
      ],
    };
    return publish("notes:create", input.operationId, 0, note, input);
  }
  async function append(
    input: NoteReference & {
      pageId: string;
      blocks: { x: number; y: number; text: string }[];
    },
  ) {
    return change("notes:append", input, (note) =>
      updatePage(note, input.pageId, (page) => ({
        ...page,
        texts: [
          ...page.texts,
          ...input.blocks.map((block, index) => ({
            ...block,
            id: `${input.operationId}-${index}`,
          })),
        ],
      })),
    );
  }

  async function feedback(input: NoteReference & { feedback: string }) {
    return change("notes:append", input, (note) => ({
      ...note,
      pages: [
        ...note.pages,
        {
          id: input.operationId,
          title: "Study feedback",
          strokes: [],
          texts: [{ id: input.operationId, x: 40, y: 64, text: input.feedback }],
        },
      ],
    }));
  }

  async function edit(input: NoteReference & { pageId: string; edits: BlockEdit[] }) {
    return change("notes:edit", input, (note) =>
      updatePage(note, input.pageId, (page) => replaceText(page, input.edits)),
    );
  }

  async function change(
    scope: "notes:append" | "notes:edit",
    input: NoteReference,
    apply: (note: NotebookDocument) => NotebookDocument | null,
  ) {
    const record = await docs.readScoped(
      owner,
      input.noteId,
      grant.notebookIds,
      input.baseRevision,
    );

    const proposed = record && apply(record.document);
    return proposed
      ? publish(scope, input.operationId, input.baseRevision, proposed, input)
      : null;
  }

  return { create, append, feedback, edit, status };
}
