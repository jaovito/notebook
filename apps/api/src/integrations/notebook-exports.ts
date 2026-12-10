import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { ExportJobs } from "./export-jobs";
import { type NotebookAccess, result } from "./notebook-access";

export function registerExports(
  server: McpServer,
  access: NotebookAccess,
  jobs: ExportJobs,
) {
  const { docs, grant, principal, refresh } = access;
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
      const record = await docs.readScoped(
        grant.ownerId,
        noteId,
        grant.notebookIds,
        revision,
      );
      if (!record || record.document.trashed) {
        return unavailable();
      }
      const job = await jobs.request(principal, grant.id, noteId, revision);
      await refresh(scope);
      return job
        ? result({
            jobId: job.id,
            status: job.state,
            sourceRevision: job.revision,
            expiresAt: job.expires_at.toISOString(),
          })
        : unavailable();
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
      const artifact = await jobs.load(grant.id, jobId, chunkIndex);
      if (!artifact) {
        return unavailable();
      }
      const { job, bytes } = artifact;
      await refresh(scope);
      if (
        job.expires_at.getTime() <= Date.now() ||
        !(await docs.readScoped(
          grant.ownerId,
          job.document_id,
          grant.notebookIds,
          job.revision,
        ))
      ) {
        return unavailable();
      }
      const metadata = {
        jobId,
        status: job.state,
        sourceRevision: job.revision,
        expiresAt: job.expires_at.toISOString(),
        contentType: "application/json",
        chunkCount: job.chunk_count,
        byteLength: job.total_bytes,
        sha256: job.digest,
      };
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
