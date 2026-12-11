import { studyTextOrigin } from "@notebook/document-model";
import type { NoteReference } from "../dtos/note-mutation.dto";
import type { ScopedMutations } from "../services/scoped-mutation.service";

export function addStudyFeedback({ change }: Pick<ScopedMutations, "change">) {
  return async (input: NoteReference & { feedback: string }) =>
    change("notes:append", input, (note) => ({
      ...note,
      pages: [
        ...note.pages,
        {
          id: input.operationId,
          title: "Study feedback",
          strokes: [],
          texts: [
            {
              id: input.operationId,
              ...studyTextOrigin,
              text: input.feedback,
              wrap: true,
            },
          ],
        },
      ],
    }));
}
