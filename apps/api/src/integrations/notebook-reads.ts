import type { Revision } from "@caderno/backend/documents";
import { notebookSamples } from "@caderno/backend/integrations";
import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { type NotebookAccess, result } from "./notebook-access";

const noteId = z.uuid();
const revision = z.number().int().min(1).max(2_147_483_647);
const annotations = { readOnlyHint: true, openWorldHint: false };
function snippets(records: Revision[], query: string) {
  const needle = query.toLowerCase();
  const notes = [];
  for (const { document, revision } of records) {
    if (document.trashed) {
      continue;
    }
    const body = [
      document.title,
      ...document.pages.flatMap((page) => page.texts.map((block) => block.text)),
    ].join("\n");

    const index = body.toLowerCase().indexOf(needle);
    if (index !== -1) {
      notes.push({
        id: document.id,
        title: document.title,
        revision,
        snippet: body.slice(Math.max(0, index - 30), index + 150),
      });
    }
  }
  return notes;
}

export function registerReads(
  server: McpServer,
  { db, docs, grant, refresh }: NotebookAccess,
) {
  const owner = grant.ownerId;
  const books = grant.notebookIds;
  const missing = () => result({ error: "unavailable" }, true);
  if (grant.scopes.includes("notebooks:read")) {
    server.registerTool(
      "list_notebooks",
      {
        description: "List permitted notebooks in ID order.",
        annotations,
        inputSchema: z.strictObject({
          after: z.uuid().optional(),
          limit: z.number().int().min(1).max(100).default(25),
        }),
      },
      async ({ after, limit }) => {
        const ids = books
          .filter((id) => !after || id > after)
          .sort()
          .slice(0, limit + 1);

        const samples = await notebookSamples(db, owner, ids.slice(0, limit));
        const notebooks = [];
        for (const sample of samples) {
          const record = await docs.readScoped(owner, sample.documentId, books);
          if (record) {
            notebooks.push({ id: sample.id, name: record.document.notebook });
          }
        }
        await refresh("notebooks:read");
        return result({
          notebooks,
          nextCursor: ids.length > limit ? ids[limit - 1] : null,
        });
      },
    );
  }
  if (grant.scopes.includes("notes:read")) {
    server.registerTool(
      "get_note",
      {
        description: "Read an authorized note and its page structure at a revision.",
        annotations,
        inputSchema: z.strictObject({ noteId, revision: revision.optional() }),
      },
      async (input) => {
        const record = await docs.readScoped(owner, input.noteId, books, input.revision);
        await refresh("notes:read");
        return record && !record.document.trashed
          ? result({ ...record, transcription: "unavailable" })
          : missing();
      },
    );
    server.registerTool(
      "search_notes",
      {
        description:
          "Search a page of authorized notes by title and typed text. Continue with nextCursor.",
        annotations,
        inputSchema: z.strictObject({
          notebookId: z.uuid().optional(),
          query: z.string().max(128),
          after: z.uuid().optional(),
        }),
      },
      async ({ notebookId, query, after }) => {
        if (notebookId && !books.includes(notebookId)) {
          return missing();
        }
        const page = await docs.list(owner, notebookId ? [notebookId] : books, after);
        const notes = snippets(page.documents, query);
        await refresh("notes:read");
        return result({ notes, nextCursor: page.nextCursor });
      },
    );
    server.registerTool(
      "list_note_revisions",
      {
        description: "List permitted revisions, newest first.",
        annotations,
        inputSchema: z.strictObject({ noteId, before: revision.optional() }),
      },
      async ({ noteId, before }) => {
        if (!(await docs.readScoped(owner, noteId, books))) {
          return missing();
        }
        const page = await docs.history(owner, noteId, before);
        const revisions = [];
        for (const item of page.revisions) {
          if (await docs.readScoped(owner, noteId, books, item.revision)) {
            revisions.push(item);
          }
        }
        await refresh("notes:read");
        return result({
          revisions,
          nextCursor: revisions.length ? page.nextCursor : null,
        });
      },
    );
  }
  if (grant.scopes.includes("pages:read")) {
    server.registerTool(
      "get_page_image",
      {
        description:
          "Read the rendered PNG for this exact authorized revision or its pending status.",
        annotations,
        inputSchema: z.strictObject({
          noteId,
          pageId: z.string().min(1).max(128),
          revision,
        }),
      },
      async ({ noteId, pageId, revision }) => {
        const preview = await docs.pagePreviewScoped(
          owner,
          noteId,
          books,
          revision,
          pageId,
        );
        await refresh("pages:read");
        if (preview.status === "missing") {
          return missing();
        }
        if (preview.status !== "ready") {
          return result({
            status: preview.status,
            sourceRevision: revision,
            renderedRevision: null,
          });
        }
        return {
          structuredContent: {
            status: "ready",
            sourceRevision: revision,
            renderedRevision: revision,
          },
          content: [
            {
              type: "image",
              mimeType: "image/png",
              data: Buffer.from(preview.bytes).toString("base64"),
            },
          ],
        };
      },
    );
  }
}
