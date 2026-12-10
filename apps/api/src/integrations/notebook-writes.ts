import type { Revision } from "@caderno/backend/documents";
import { currentGrant, type GrantScope } from "@caderno/backend/integrations";
import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { type NotebookAccess, result } from "./notebook-access";

type Note = Revision["document"];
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

const missing = () => result({ error: "unavailable" }, true);

export function registerWrites(server: McpServer, access: NotebookAccess) {
  const { db, docs, grant, principal, refresh, confirmToken } = access;
  const owner = grant.ownerId;
  const allowed = (note: Note) =>
    !note.trashed && grant.notebookIds.includes(note.notebookId ?? note.id);
  async function publish(
    scope: GrantScope,
    operationId: string,
    base: number,
    document: Note,
    request: unknown,
  ) {
    if (!allowed(document)) {
      return missing();
    }
    const requestDigest = new Bun.CryptoHasher("sha256")
      .update(JSON.stringify([scope, request]))
      .digest("hex");

    const [receipt] = await db<
      {
        grant_id: string;
        request_digest: string;
        revision: number;
        document_id: string;
        required_scope: string | null;
      }[]
    >`SELECT grant_id,request_digest,revision,document_id,required_scope FROM integrations.mutations WHERE owner_id=${owner} AND operation_id=${operationId}`;
    if (receipt) {
      if (
        receipt.grant_id !== grant.id ||
        receipt.required_scope !== scope ||
        receipt.request_digest !== requestDigest ||
        !(await docs.readScoped(
          owner,
          receipt.document_id,
          grant.notebookIds,
          receipt.revision,
        ))
      ) {
        return missing();
      }
      await refresh(scope);
      return result({
        outcome: "committed",
        noteId: receipt.document_id,
        revision: receipt.revision,
        operationId,
      });
    }
    await refresh(scope);
    const wrote = await docs.push(
      owner,
      { operationId, expectedRevision: base, document },
      "mcp",
      async (tx, previous, proposed) => {
        const live = await currentGrant(tx, principal, true);
        const [mismatch] =
          await tx`SELECT 1 FROM integrations.mutations WHERE owner_id=${owner} AND operation_id=${operationId} AND (grant_id<>${grant.id} OR request_digest<>${requestDigest} OR required_scope IS DISTINCT FROM ${scope})`;
        return Boolean(
          !mismatch &&
            live?.id === grant.id &&
            live.scopes.includes(scope) &&
            allowed(proposed) &&
            (!previous || allowed(previous)),
        );
      },
      async (tx, number) => {
        await confirmToken(scope);
        await tx`INSERT INTO integrations.mutations(owner_id,operation_id,grant_id,request_digest,document_id,revision,required_scope)
        VALUES (${owner},${operationId},${grant.id},${requestDigest},${document.id},${number},${scope})`;
      },
    );
    await refresh(scope);
    if (wrote.outcome === "conflict") {
      return result(
        { outcome: "conflict", currentRevision: wrote.current?.revision ?? 0 },
        true,
      );
    }
    if (wrote.outcome !== "committed") {
      return missing();
    }
    return result({
      outcome: "committed",
      noteId: document.id,
      revision: wrote.revision,
      operationId,
    });
  }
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
      async (input) => {
        if (!grant.notebookIds.includes(input.notebookId)) {
          return missing();
        }
        const sample = await docs.list(owner, [input.notebookId]);
        const book = sample.documents[0]?.document.notebook;
        if (!book) {
          return missing();
        }
        const note: Note = {
          schemaVersion: 1,
          id: input.noteId,
          notebookId: input.notebookId,
          notebook: book,
          title: input.title,
          favorite: false,
          trashed: false,
          pages: [
            {
              id: input.operationId,
              title: "Page 1",
              strokes: [],
              texts: input.body
                ? [{ id: input.operationId, x: 40, y: 64, text: input.body }]
                : [],
            },
          ],
        };
        return publish("notes:create", input.operationId, 0, note, input);
      },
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
      async (input) => {
        const record = await docs.readScoped(
          owner,
          input.noteId,
          grant.notebookIds,
          input.baseRevision,
        );

        const page = record?.document.pages.find((p) => p.id === input.pageId);
        if (!record || !page) {
          return missing();
        }
        page.texts.push(
          ...input.blocks.map((b, index) => ({
            ...b,
            id: `${input.operationId}-${index}`,
          })),
        );

        return publish(
          "notes:append",
          input.operationId,
          input.baseRevision,
          record.document,
          input,
        );
      },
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
      async (input) => {
        const record = await docs.readScoped(
          owner,
          input.noteId,
          grant.notebookIds,
          input.baseRevision,
        );
        if (!record) {
          return missing();
        }
        record.document.pages.push({
          id: input.operationId,
          title: "Study feedback",
          strokes: [],
          texts: [{ id: input.operationId, x: 40, y: 64, text: input.feedback }],
        });

        return publish(
          "notes:append",
          input.operationId,
          input.baseRevision,
          record.document,
          input,
        );
      },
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
      async (input) => {
        const record = await docs.readScoped(
          owner,
          input.noteId,
          grant.notebookIds,
          input.baseRevision,
        );

        const page = record?.document.pages.find((p) => p.id === input.pageId);
        if (!record || !page) {
          return missing();
        }
        for (const edit of input.edits) {
          const target = page.texts.find((b) => b.id === edit.blockId);
          if (!target) {
            return missing();
          }
          target.text = edit.text;
        }
        return publish(
          "notes:edit",
          input.operationId,
          input.baseRevision,
          record.document,
          input,
        );
      },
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
      async ({ operationId }) => {
        const [receipt] = await db<
          { document_id: string; revision: number; required_scope: string | null }[]
        >`SELECT document_id,revision,required_scope FROM integrations.mutations WHERE owner_id=${owner} AND operation_id=${operationId} AND grant_id=${grant.id}`;
        if (
          !receipt?.required_scope ||
          !grant.scopes.includes(receipt.required_scope) ||
          !(await docs.readScoped(
            owner,
            receipt.document_id,
            grant.notebookIds,
            receipt.revision,
          ))
        ) {
          return missing();
        }
        await refresh(receipt.required_scope);
        return result({
          outcome: "committed",
          noteId: receipt.document_id,
          revision: receipt.revision,
          operationId,
        });
      },
    );
  }
}
