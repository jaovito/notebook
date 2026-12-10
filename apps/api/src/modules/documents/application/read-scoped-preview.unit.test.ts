import { expect, test } from "bun:test";
import { createDocument } from "@caderno/document-model";
import { readScopedPreview } from "./read-scoped-preview";

test("a note moved out of scope during preview lookup hides the result", async () => {
  const document = createDocument("Page preview", "Private");
  const revision = { document, revision: 3 };
  let visible = true;
  const read = readScopedPreview(
    { readScoped: async () => (visible ? revision : null) },
    {
      async read() {
        visible = false;
        return { status: "ready", bytes: new Uint8Array([42]) };
      },
    },
  );

  expect(await read("owner", document.id, [document.id], 3, "page")).toEqual({
    status: "missing",
  });
});
