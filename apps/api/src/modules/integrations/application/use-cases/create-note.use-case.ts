import { type NotebookDocument, studyTextOrigin } from "@notebook/document-model";
import type { Grant } from "../../domain/entities/grant.entity";
import type { GrantedDocuments } from "../ports/repositories/granted-document.repository";
import type { ScopedMutations } from "../services/scoped-mutation.service";

export function createNote(
  docs: GrantedDocuments,
  grant: Grant,
  { publish }: Pick<ScopedMutations, "publish">,
) {
  return async (input: {
    notebookId: string;
    noteId: string;
    operationId: string;
    title: string;
    body?: string | undefined;
  }) => {
    if (!grant.notebookIds.includes(input.notebookId)) {
      return null;
    }
    const sample = await docs.list(grant.ownerId, [input.notebookId]);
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
            ? [
                {
                  id: input.operationId,
                  ...studyTextOrigin,
                  text: input.body,
                  wrap: true,
                },
              ]
            : [],
        },
      ],
    };
    return publish("notes:create", input.operationId, 0, note, input);
  };
}
