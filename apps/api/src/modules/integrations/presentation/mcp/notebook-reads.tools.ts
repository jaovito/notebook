import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { NotebookAccess } from "../../application/services/notebook-access.service";
import { result } from "./tool.result";

const noteId = z.uuid();
const revision = z.number().int().min(1).max(2_147_483_647);
const annotations = { readOnlyHint: true, openWorldHint: false };
export function registerReads(server: McpServer, { queries, grant }: NotebookAccess) {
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
        const data = await queries.listNotebooks(after, limit);
        return data ? result(data) : missing();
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
      async ({ noteId, revision }) => {
        const data = await queries.get(noteId, revision);
        return data ? result(data) : missing();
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
      async ({ query, notebookId, after }) => {
        const data = await queries.search(query, notebookId, after);
        return data ? result(data) : missing();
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
        const data = await queries.history(noteId, before);
        return data ? result(data) : missing();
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
        const preview = await queries.pageImage(noteId, revision, pageId);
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
