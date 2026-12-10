import { updatePage } from "../../domain/policies/note-edit.policy";
import type { NoteReference } from "../dtos/note-mutation.dto";
import type { ScopedMutations } from "../services/scoped-mutation.service";

export function appendNoteBlocks({ change }: Pick<ScopedMutations, "change">) {
  return async (
    input: NoteReference & {
      pageId: string;
      blocks: { x: number; y: number; text: string }[];
    },
  ) =>
    change("notes:append", input, (note) =>
      updatePage(note, input.pageId, (page) => ({
        ...page,
        texts: [
          ...page.texts,
          ...input.blocks.map((block, index) => ({
            ...block,
            id: `${input.operationId}-${index}`,
            wrap: true as const,
          })),
        ],
      })),
    );
}
