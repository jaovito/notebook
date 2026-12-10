import { expect, test } from "bun:test";
import { createDocument } from "@notebook/document-model";
import type { RevisionWriteTransaction } from "../ports/repositories/revision-write.repository";
import { applyRevision } from "./commit-revision.use-case";

test("a rejected write guard hides earlier receipts and performs no writes", async () => {
  const document = createDocument("Note", "Private");
  const reached: string[] = [];
  const transaction: RevisionWriteTransaction = {
    head: async () => ({ document, revision: 2 }),
    authorize: async () => false,
    async receipt() {
      reached.push("receipt");
      return { digest: "original", revision: 1 };
    },
    async assetPageCount() {
      reached.push("asset");
      return null;
    },
    async append() {
      reached.push("append");
    },
  };

  const result = await applyRevision(
    transaction,
    { expectedRevision: 0, operationId: "original-operation", document },
    "mcp",
    "original",
  );

  expect(result).toEqual({ outcome: "forbidden" });
  expect(reached).toEqual([]);
});
