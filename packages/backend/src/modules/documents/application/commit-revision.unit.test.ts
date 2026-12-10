import { expect, test } from "bun:test";
import { createDocument } from "@caderno/document-model";
import { commitRevision, type RevisionWriteTransaction } from "./commit-revision";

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

  const result = await commitRevision(
    transaction,
    { expectedRevision: 0, operationId: "original-operation", document },
    "mcp",
    "original",
  );

  expect(result).toEqual({ outcome: "forbidden" });
  expect(reached).toEqual([]);
});
