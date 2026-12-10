import { documentSchema } from "@notebook/document-model";
import type { Envelope, ServerKeyring } from "../../../identity/public";
import type { Revision } from "../../domain/entities/revision.entity";

export interface RevisionRow {
  document_id: string;
  revision: number;
  envelope: Envelope;
}

const decoder = new TextDecoder();

export function decodeRevision(
  keys: ServerKeyring,
  ownerId: string,
  row: RevisionRow,
): Revision {
  const bytes = keys.decrypt(row.envelope, {
    ownerId,
    objectId: row.document_id,
    revision: row.revision,
    purpose: "document",
  });
  return {
    document: documentSchema.parse(JSON.parse(decoder.decode(bytes))),
    revision: row.revision,
  };
}
