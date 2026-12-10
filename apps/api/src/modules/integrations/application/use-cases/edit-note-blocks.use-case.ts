import {
  type BlockEdit,
  replaceText,
  updatePage,
} from "../../domain/policies/note-edit.policy";
import type { NoteReference } from "../dtos/note-mutation.dto";
import type { ScopedMutations } from "../services/scoped-mutation.service";

export function editNoteBlocks({ change }: Pick<ScopedMutations, "change">) {
  return async (input: NoteReference & { pageId: string; edits: BlockEdit[] }) =>
    change("notes:edit", input, (note) =>
      updatePage(note, input.pageId, (page) => replaceText(page, input.edits)),
    );
}
