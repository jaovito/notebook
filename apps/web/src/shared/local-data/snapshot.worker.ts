import { documentSchema, type NotebookDocument } from "@notebook/document-model";
import {
  prepareSnapshot,
  type SnapshotJob,
  type SnapshotReply,
  unpackSnapshot,
} from "./snapshot";

let previous: NotebookDocument | undefined;
self.onmessage = async ({ data }: MessageEvent<SnapshotJob>) => {
  try {
    previous = unpackSnapshot(data.input, previous);
    const document = documentSchema.parse(previous);
    const snapshot = await prepareSnapshot(
      data.key,
      data.vaultId,
      document,
      data.revision,
    );

    const reply: SnapshotReply = { id: data.id, snapshot };
    self.postMessage(reply, {
      transfer: [snapshot.row.envelope.ciphertext, snapshot.pending.envelope.ciphertext],
    });
  } catch (error) {
    const reply: SnapshotReply = {
      id: data.id,
      error:
        error instanceof Error
          ? error.message
          : "Could not prepare the encrypted snapshot.",
    };
    self.postMessage(reply);
  }
};
