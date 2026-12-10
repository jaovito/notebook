import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { NotebookAccess } from "../../application/services/notebook-access.service";
import { result } from "./tool.result";

export function registerExports(server: McpServer, access: NotebookAccess) {
  const { exports, grant } = access;
  const scope = "notes:export";
  if (!grant.scopes.includes(scope)) {
    return;
  }
  const unavailable = () => result({ error: "unavailable" }, true);

  server.registerTool(
    "export_note",
    {
      description:
        "Prepare an expiring editable notebook JSON copy of a granted revision, including its original PDF and ink. Poll get_export.",
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      inputSchema: z.strictObject({
        noteId: z.uuid(),
        revision: z.number().int().min(1).max(2147483647),
        format: z.literal("editable-json").default("editable-json"),
      }),
    },
    async ({ noteId, revision }) => {
      const job = await exports.request(noteId, revision);
      return job ? result(job) : unavailable();
    },
  );
  server.registerTool(
    "get_export",
    {
      description:
        "Poll an export and read one binary chunk. Concatenate decoded chunks in index order, then verify the SHA-256 digest before importing the JSON file.",
      annotations: { readOnlyHint: true, openWorldHint: false },
      inputSchema: z.strictObject({
        jobId: z.uuid(),
        chunkIndex: z.number().int().min(0).max(1024).default(0),
      }),
    },
    async ({ jobId, chunkIndex }) => {
      const artifact = await exports.load(jobId, chunkIndex);
      if (!artifact) {
        return unavailable();
      }
      const { metadata, bytes } = artifact;
      if (!bytes) {
        return result(metadata);
      }
      return {
        structuredContent: { ...metadata, chunkIndex },
        content: [
          {
            type: "resource",
            resource: {
              uri: `notebook-export://artifact/${jobId}/${chunkIndex}`,
              mimeType: "application/octet-stream",
              blob: Buffer.from(bytes).toString("base64"),
            },
          },
        ],
      };
    },
  );
}
