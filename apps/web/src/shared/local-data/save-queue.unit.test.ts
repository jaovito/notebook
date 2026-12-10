import { expect, test } from "bun:test";
import { createDocument, type NotebookDocument } from "@notebook/document-model";
import { DocumentSaveQueue } from "./save-queue";

test("a blocked write coalesces intervening edits and keeps other documents in order", async () => {
  const first = createDocument("First", "Notebook");
  const second = createDocument("Second", "Notebook");
  const final = { ...first, title: "Latest pen-up" };
  const gate = Promise.withResolvers<void>();
  const writes: NotebookDocument[] = [];
  const queue = new DocumentSaveQueue(async (document) => {
    writes.push(document);
    await gate.promise;
  });
  queue.enqueue(first);
  const flushed = queue.flush();
  queue.enqueue(second);
  queue.enqueue({ ...first, title: "Middle of the burst" });
  queue.enqueue(final);
  expect(queue.flush()).toBe(flushed);
  expect(writes).toEqual([first]);
  gate.resolve();
  await flushed;
  expect(writes).toEqual([first, second, final]);
});

test("a lifecycle flush commits the latest queued edit before the scheduled turn", async () => {
  const first = createDocument("First", "Notebook");
  const second = { ...first, title: "Second" };
  const writes: NotebookDocument[] = [];
  const queue = new DocumentSaveQueue((document) => {
    writes.push(document);
    return Promise.resolve();
  });
  queue.enqueue(first);
  queue.enqueue(second);
  expect(writes).toBeEmpty();
  await queue.flush();
  await queue.flush();
  expect(writes).toEqual([second]);
});
