import { expect, test } from "bun:test";
import {
  migrationUrl,
  requireLocalFixtureDatabase,
  withDatabase,
} from "../../apps/api/db/connection";
import { migrate } from "../../apps/api/db/migrate";
import { createProbe } from "../../apps/api/src/integrations/probe";
import { probeClient } from "../../apps/api/tests/probe-client";
import { startFixtureIssuer } from "../../apps/api/tests/probe-provider";
import { postgresProbe } from "../../packages/backend/src/modules/integrations/public";

test("OAuth PKCE authorizes the scoped MCP fixture and revocation ends access", async () => {
  const testDatabase =
    Bun.env.TEST_DATABASE_URL ?? new URL("/notebook_test", migrationUrl()).href;
  requireLocalFixtureDatabase(testDatabase, true);

  await withDatabase(testDatabase, async (db) => {
    await migrate(db);
    const service = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: () => new Response(null, { status: 503 }),
    });

    const resource = new URL("/mcp", service.url);
    const idp = await startFixtureIssuer(resource);
    const probe = createProbe(idp.config, postgresProbe(db));
    service.reload({ fetch: probe.app.fetch });
    try {
      const anonymous = await fetch(resource);
      expect(anonymous.status).toBe(401);
      expect(anonymous.headers.get("www-authenticate")).toContain("resource_metadata");
      const metadata = await fetch(
        new URL("/.well-known/oauth-protected-resource/mcp", resource),
      );
      expect(await metadata.json()).toMatchObject({
        resource: resource.href,
        authorization_servers: [idp.config.issuer.origin],
      });

      const readToken = await idp.issue("pages:read");
      const reader = await probeClient(resource, readToken);
      const writerToken = await idp.issue("pages:read notes:edit");
      const writer = await probeClient(resource, writerToken);

      try {
        const list = await reader.listTools();
        expect(list.tools.map((tool) => tool.name)).toEqual(["get_page_image"]);
        const ids = { notebookId: "geometry-lab", pageId: "geometry-page" };
        const initial = await reader.callTool({ name: "get_page_image", arguments: ids });
        const content = initial.structuredContent;
        if (!content || typeof content !== "object" || !("sourceRevision" in content)) {
          throw new Error("Missing fixture revision.");
        }
        const baseRevision = Number(content.sourceRevision);
        expect(baseRevision).toBeGreaterThan(0);
        expect(initial.content).toContainEqual(
          expect.objectContaining({ type: "image", mimeType: "image/png" }),
        );
        const args = {
          ...ids,
          baseRevision,
          operationId: crypto.randomUUID(),
          shape: "circle",
        };

        const operation = { name: "apply_page_operations", arguments: args };
        const updated = await writer.callTool(operation);
        expect(updated.structuredContent).toEqual({
          outcome: "committed",
          revision: baseRevision + 1,
        });
        expect((await writer.callTool(operation)).structuredContent).toEqual(
          updated.structuredContent,
        );
        const conflict = await writer.callTool({
          ...operation,
          arguments: { ...args, operationId: crypto.randomUUID() },
        });
        expect(conflict.structuredContent).toEqual({
          outcome: "conflict",
          revision: baseRevision + 1,
        });
        const stale = await reader.callTool({
          name: "get_page_image",
          arguments: { ...ids, revision: baseRevision },
        });
        expect(stale.isError).toBe(true);
        const wrongNotebook = await reader.callTool({
          name: "get_page_image",
          arguments: { ...ids, notebookId: "unassigned-notebook" },
        });
        expect(wrongNotebook.isError).toBe(true);
        await idp.revoke(writerToken);
        expect(
          (await fetch(resource, { headers: { Authorization: `Bearer ${writerToken}` } }))
            .status,
        ).toBe(401);
      } finally {
        await reader.close();
        await writer.close();
      }
    } finally {
      await probe.close();
      await idp.close();
      await service.stop(true);
    }
  });
}, 30_000);
