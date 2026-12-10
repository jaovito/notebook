import { expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { provisionOwner } from "../../apps/api/db/provision-owner";
import { createHealthApp } from "../../apps/api/src/health";
import { digest } from "../../apps/api/src/identity/factors";
import { browserAuth } from "../../apps/api/src/identity/routes";
import { createIdentity } from "../../apps/api/src/identity/service";
import { grantRoutes } from "../../apps/api/src/integrations/grant-routes";
import { notebookMcp } from "../../apps/api/src/integrations/notebook-mcp";
import { probeClient } from "../../apps/api/tests/probe-client";
import { startFixtureIssuer } from "../../apps/api/tests/probe-provider";
import { temporaryDatabase } from "../../apps/api/tests/temporary-database";
import { testFactor } from "../../apps/api/tests/test-factor";
import { createDocuments } from "../../packages/backend/src/modules/documents/public";
import { ServerKeyring } from "../../packages/backend/src/modules/identity/public";
import { grantScopes } from "../../packages/backend/src/modules/integrations/public";
import { createDocument } from "../../packages/document-model/src/index";
import { samplePdf } from "./document-fixture";
import { exerciseExports } from "./mcp-export-assertions";
import { startNotebookProxy } from "./mcp-proxy";

test("notebook MCP checks consent, revision, refresh age and scope on live OAuth calls", async () => {
  await temporaryDatabase(async (admin, db) => {
    const keys = new ServerKeyring({
      activeKeyId: "v1",
      keys: { v1: randomBytes(32).toString("base64") },
    });

    const password = "Isolated notebook fixture passphrase!";
    const login = "owner@unit.test";
    let uri = "";

    await provisionOwner(admin, keys, { login, password }, async (secrets) => {
      uri = secrets.totpUri;
    });

    const identity = await createIdentity(db, keys);

    const challenge = await identity.login(login, password, "127.0.0.1", "fixture");
    const actor = await identity.verify(
      challenge ?? "",
      testFactor(uri, Date.now() - 30000),
      "127.0.0.1",
      "fixture",
    );
    if (!actor) {
      throw new Error("Fixture owner authentication failed.");
    }
    const docs = createDocuments(db, keys);
    docs.start(db);
    const note = createDocument("Geometry", "Geometry notebook");
    note.pdfAssetId = crypto.randomUUID();
    const firstPage = note.pages[0];
    if (!firstPage) {
      throw new Error("Missing first page.");
    }
    firstPage.pdfPageIndex = 0;
    firstPage.strokes = [
      {
        id: "ink",
        tool: "pen",
        color: "#000",
        width: 4,
        points: [{ x: 64, y: 32, pressure: 0.5 }],
      },
    ];
    await docs.assets.put(actor.ownerId, note.pdfAssetId, samplePdf());
    const hidden = createDocument("Private material", "Other notebook");
    for (const document of [note, hidden]) {
      await docs.push(actor.ownerId, {
        document,
        operationId: crypto.randomUUID(),
        expectedRevision: 0,
      });
    }
    const service = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: () => new Response(null, { status: 503 }),
    });

    const proxy = await startNotebookProxy(service.url);
    const origin = proxy.url.origin;
    const browser = browserAuth(identity, keys, origin, "127.0.0.1");
    const resource = new URL("/mcp", proxy.url);
    const issuer = await startFixtureIssuer(resource);
    const { owner: subject, ...provider } = issuer.config;
    const mcp = notebookMcp(provider, db, docs, keys);
    const grants = grantRoutes(db, docs, browser.management, {
      issuer: issuer.config.issuer.origin,
      clientId: issuer.config.clientId,
    });

    const api = createHealthApp(async () => {});
    api.route("/v1/auth", browser.app);
    api.route("/v1/integrations/grants", grants);
    api.route("/", mcp.app);
    service.reload({
      fetch: (req, listener) =>
        api.fetch(req, { peerAddress: listener.requestIP(req)?.address }),
    });
    const grantPath = (path: string) =>
      new URL(`/api/v1/integrations/grants${path === "/" ? "" : path}`, proxy.url);

    let cookie = `__Host-session=${actor.sessionToken}`;
    let csrf = actor.csrfToken;
    const post = (path: string, body: object) =>
      fetch(grantPath(path), {
        method: "POST",
        headers: {
          Cookie: cookie,
          Origin: origin,
          "X-CSRF-Token": csrf,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
      });

    const input = {
      subject,
      notebookIds: [note.id],
      scopes: [...grantScopes],
    };

    try {
      await admin`UPDATE identity.sessions SET verified_at=now()-interval '1 hour' WHERE digest=${digest(actor.sessionToken)}`;
      expect((await post("/", input)).status).toBe(403);
      const reauth = await fetch(new URL("/api/v1/auth/reauth", proxy.url), {
        method: "POST",
        headers: {
          Cookie: cookie,
          Origin: origin,
          "Content-Type": "application/json",
          "X-CSRF-Token": csrf,
        },
        body: JSON.stringify({ password, code: testFactor(uri) }),
      });
      expect(reauth.status).toBe(200);
      expect(await identity.session(actor.sessionToken)).toBeUndefined();
      cookie = reauth.headers.getSetCookie()[0]?.split(";")[0] ?? "";
      const refreshed = (await reauth.json()) as { csrfToken: string };
      csrf = refreshed.csrfToken;
      const granted = await post("/", input);
      expect(granted.status).toBe(201);
      const { id } = (await granted.json()) as { id: string };
      const list = await fetch(grantPath("/"), { headers: { Cookie: cookie } });
      expect(await list.json()).toMatchObject({
        available: true,
        grants: [{ id, notebookIds: [note.id] }],
      });
      await Bun.sleep(1050);
      const token = await issuer.issue(grantScopes.join(" "));
      const readOnly = await issuer.issue("pages:read");
      const client = await probeClient(resource, token);
      const reader = await probeClient(resource, readOnly);

      try {
        expect((await reader.listTools()).tools.map((t) => t.name)).toEqual([
          "get_page_image",
        ]);
        const hiddenResult = await client.callTool({
          name: "get_note",
          arguments: { noteId: hidden.id },
        });
        expect(hiddenResult.structuredContent).toEqual({ error: "unavailable" });
        const readImage = () =>
          client.callTool({
            name: "get_page_image",
            arguments: { noteId: note.id, pageId: note.pages[0]?.id, revision: 1 },
          });

        let image = await readImage();
        for (
          let attempt = 0;
          attempt < 40 && !image.content.some((block) => block.type === "image");
          attempt++
        ) {
          await Bun.sleep(150);
          image = await readImage();
        }
        expect(image.structuredContent).toMatchObject({
          sourceRevision: 1,
          renderedRevision: 1,
          status: "ready",
        });
        expect(image.content).toContainEqual(
          expect.objectContaining({ type: "image", mimeType: "image/png" }),
        );
        const args = {
          noteId: note.id,
          operationId: crypto.randomUUID(),
          baseRevision: 1,
          pageId: note.pages[0]?.id,
          blocks: [{ text: "Solve for x", x: 40, y: 80 }],
        };

        const append = () =>
          client.callTool({ name: "append_note_blocks", arguments: args });

        const wrote = await append();
        expect(wrote.structuredContent).toMatchObject({
          outcome: "committed",
          revision: 2,
        });
        expect((await append()).structuredContent).toEqual(wrote.structuredContent);
        const onlyCreate = await probeClient(
          resource,
          await issuer.issue("notes:create"),
        );

        try {
          const status = await onlyCreate.callTool({
            name: "get_operation_status",
            arguments: { operationId: args.operationId },
          });
          expect(status.structuredContent).toEqual({ error: "unavailable" });
        } finally {
          await onlyCreate.close();
        }
        expect(
          (
            await client.callTool({
              name: "append_note_blocks",
              arguments: { ...args, operationId: crypto.randomUUID() },
            })
          ).structuredContent,
        ).toMatchObject({ outcome: "conflict", currentRevision: 2 });
        const exportId = await exerciseExports(client, admin, note);
        const after = await docs.read(actor.ownerId, note.id);
        expect(after?.document.pages[0]?.texts).toHaveLength(1);
        const moved = await docs.push(actor.ownerId, {
          operationId: crypto.randomUUID(),
          expectedRevision: 2,
          document: { ...note, notebookId: hidden.id, notebook: hidden.notebook },
        });
        expect(moved.outcome).toBe("committed");
        expect(
          (await client.callTool({ name: "get_export", arguments: { jobId: exportId } }))
            .structuredContent,
        ).toEqual({ error: "unavailable" });
        expect(
          (
            await client.callTool({
              name: "get_note",
              arguments: { noteId: note.id, revision: 1 },
            })
          ).structuredContent,
        ).toEqual({ error: "unavailable" });
        expect((await post(`/${id}/revoke`, {})).status).toBe(204);
        const revoked = await fetch(resource, {
          headers: { Authorization: `Bearer ${token}` },
        });
        expect(revoked.status).toBe(401);
        expect((await post("/", { ...input, notebookIds: [hidden.id] })).status).toBe(
          201,
        );
        expect(
          (await fetch(resource, { headers: { Authorization: `Bearer ${token}` } }))
            .status,
        ).toBe(401);
        await Bun.sleep(1050);
        const replacement = await issuer.issue("notes:export");
        const fresh = await probeClient(resource, replacement);
        expect(
          (await fresh.callTool({ name: "get_export", arguments: { jobId: exportId } }))
            .structuredContent,
        ).toEqual({ error: "unavailable" });
        await fresh.close();
        await admin`UPDATE identity.accounts SET auth_epoch=auth_epoch+1 WHERE id=${actor.ownerId}`;
        expect(
          (await fetch(resource, { headers: { Authorization: `Bearer ${replacement}` } }))
            .status,
        ).toBe(401);
      } finally {
        await client.close();
        await reader.close();
      }
    } finally {
      await mcp.close();
      await issuer.close();
      await proxy.close();
      await service.stop(true);
      await docs.close();
    }
  });
}, 30_000);
