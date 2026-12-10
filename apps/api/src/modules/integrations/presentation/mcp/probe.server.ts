import { type AuthInfo, createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { ProbeRepository } from "../../application/ports/repositories/probe.repository";
import {
  probeNotebookId,
  probePageId,
  shapes,
} from "../../domain/value-objects/probe-state.value-object";
import { type ProbeConfig, probeAuthenticator } from "./bearer.auth";
import { protectedResource } from "./protected.resource";

const revision = z.number().int().min(1).max(2147483646);
const identifiers = {
  notebookId: z.literal(probeNotebookId),
  pageId: z.literal(probePageId),
};

function probeServer(repository: ProbeRepository, auth: AuthInfo | undefined) {
  const server = new McpServer({ name: "notebook-geometry-probe", version: "0.1.0" });

  server.registerTool(
    "get_page_image",
    {
      description:
        "Read the synthetic geometry fixture. Omit revision to request the current image.",
      inputSchema: z.strictObject({ ...identifiers, revision: revision.optional() }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async (request) => {
      const page = await repository.read();

      if (request.revision !== undefined && request.revision !== page.revision) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: `Revision unavailable. Current revision: ${page.revision}`,
            },
          ],
        };
      }

      const bytes = await Bun.file(
        new URL(`./fixtures/${page.shape}.png`, import.meta.url),
      ).arrayBuffer();

      return {
        structuredContent: {
          sourceRevision: page.revision,
          renderedRevision: page.revision,
          shape: page.shape,
        },
        content: [
          { type: "text", text: `Synthetic geometry page, revision ${page.revision}.` },
          {
            type: "image",
            mimeType: "image/png",
            data: Buffer.from(bytes).toString("base64"),
          },
        ],
      };
    },
  );

  if (auth?.scopes.includes("notes:edit")) {
    server.registerTool(
      "apply_page_operations",
      {
        description:
          "Replace the geometry fixture with a predefined shape in a new revision.",
        inputSchema: z.strictObject({
          ...identifiers,
          baseRevision: revision,
          operationId: z.uuid(),
          shape: z.enum(shapes),
        }),
        annotations: {
          readOnlyHint: false,
          destructiveHint: true,
          idempotentHint: true,
          openWorldHint: false,
        },
      },
      async (request) => {
        const result = await repository.apply(request);
        return {
          isError: result.outcome !== "committed",
          structuredContent: result,
          content: [{ type: "text", text: JSON.stringify(result) }],
        };
      },
    );
  }

  return server;
}

export function createProbe(config: ProbeConfig, repository: ProbeRepository) {
  const authenticate = probeAuthenticator(config);
  const handler = createMcpHandler(({ authInfo }) => probeServer(repository, authInfo), {
    maxRequestBodySize: 16_384,
    maxSubscriptions: 0,
  });

  const app = protectedResource(
    config,
    ["pages:read", "notes:edit"],
    "Notebook geometry interoperability fixture",
    async (request) => {
      const authInfo = await authenticate(request);

      if (authInfo instanceof Response) {
        return authInfo;
      }

      return handler.fetch(request, { authInfo });
    },
  );

  return { app, close: handler.close };
}
