import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { NotebookAccess } from "../../application/services/notebook-access.service";
import { result } from "./tool.result";

const name = z.string().trim().min(1).max(180);
const text = z.string().min(1).max(32000);
const revision = z.number().int().min(1).max(2147483646);
const reference = {
  operationId: z.uuid(),
  noteId: z.uuid(),
  baseRevision: revision,
  pageId: z.string().min(1).max(128),
};

const block = z.strictObject({
  text,
  x: z.number().min(0).max(768),
  y: z.number().min(0).max(1024),
});

const annotations = {
  openWorldHint: false,
  idempotentHint: true,
  destructiveHint: false,
};

function commandResult(
  outcome: Awaited<ReturnType<NotebookAccess["commands"]["create"]>>,
) {
  return outcome
    ? result(outcome, outcome.outcome === "conflict")
    : result({ error: "unavailable" }, true);
}

export function registerWrites(server: McpServer, access: NotebookAccess) {
  const { grant, commands } = access;
  if (grant.scopes.includes("notes:create")) {
    server.registerTool(
      "create_note",
      {
        description:
          "Create a note in a granted notebook with stable note and operation IDs.",
        annotations,
        inputSchema: z.strictObject({
          notebookId: z.uuid(),
          noteId: z.uuid(),
          operationId: z.uuid(),
          title: name,
          body: text.optional(),
        }),
      },
      async (input) => commandResult(await commands.create(input)),
    );
  }
  if (grant.scopes.includes("notes:append")) {
    server.registerTool(
      "append_note_blocks",
      {
        description: "Append typed blocks to a page at the expected revision.",
        annotations,
        inputSchema: z.strictObject({
          ...reference,
          blocks: z.array(block).min(1).max(12),
        }),
      },
      async (input) => commandResult(await commands.append(input)),
    );
    server.registerTool(
      "add_study_feedback",
      {
        description:
          "Append a separate feedback page without altering existing study material.",
        annotations,
        inputSchema: z.strictObject({
          noteId: z.uuid(),
          operationId: z.uuid(),
          baseRevision: revision,
          feedback: text,
        }),
      },
      async (input) => commandResult(await commands.feedback(input)),
    );
  }
  if (grant.scopes.includes("notes:edit")) {
    server.registerTool(
      "apply_page_operations",
      {
        description:
          "Replace specified typed blocks without modifying PDF content or handwriting.",
        annotations: { ...annotations, destructiveHint: true },
        inputSchema: z.strictObject({
          ...reference,
          edits: z
            .array(z.strictObject({ blockId: z.string().min(1).max(128), text }))
            .min(1)
            .max(12),
        }),
      },
      async (input) => commandResult(await commands.edit(input)),
    );
  }
  const writeScope = grant.scopes.find((scope) =>
    ["notes:create", "notes:append", "notes:edit"].includes(scope),
  );
  if (writeScope) {
    server.registerTool(
      "get_operation_status",
      {
        description:
          "Check the committed revision of an operation made under this grant.",
        inputSchema: z.strictObject({ operationId: z.uuid() }),
        annotations: { readOnlyHint: true, openWorldHint: false },
      },
      async ({ operationId }) => commandResult(await commands.status(operationId)),
    );
  }
}
