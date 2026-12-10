import { expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { challengeBody, csrfBody } from "../../apps/api/tests/identity-responses";
import { testFactor } from "../../apps/api/tests/test-factor";
import { hashOptions } from "../../packages/backend/src/modules/identity/public";
import { createDocument } from "../../packages/document-model/src/index";
import { cookiePair, ownerCredentials, withBrowserApi } from "./browser-api-fixture";

test("live HTTP enforces owner MFA, document access, CSRF, request schemas and session expiry", async () => {
  await withBrowserApi(async ({ admin, documents, owner, preauth, get, post }) => {
    const regular = {
      login: "fixture-reader@example.test",
      password: randomBytes(32).toString("base64url"),
    };

    const otherId = crypto.randomUUID();
    const hash = await Bun.password.hash(regular.password, hashOptions);
    await admin`INSERT INTO identity.accounts(id,login_key) VALUES (${otherId},${regular.login})`;
    await admin`INSERT INTO identity.credentials(owner_id,password_phc) VALUES (${otherId},${hash})`;
    const privateNote = createDocument("Reader's private notes", "Reading");
    await documents.push(otherId, {
      operationId: crypto.randomUUID(),
      document: privateNote,
      expectedRevision: 0,
    });
    const denied = await post("/auth/login", regular, preauth);
    expect(denied.status).toBe(401);
    expect(await denied.json()).toEqual({ error: "authentication_denied" });
    const begin = await post("/auth/login", ownerCredentials(owner), preauth);
    expect(begin.status).toBe(200);
    expect((await get("/sync/timeline", preauth)).status).toBe(401);
    const { challenge } = challengeBody.parse(await begin.json());
    const verified = await post(
      "/auth/verify",
      { challenge, code: testFactor(owner.uri) },
      preauth,
    );
    expect(verified.status).toBe(200);
    const session = {
      cookie: cookiePair(verified, "__Host-session"),
      csrf: csrfBody.parse(await verified.json()).csrfToken,
    };

    const timeline = await get("/sync/timeline", session);
    expect(timeline.status).toBe(200);
    const stamp = (await timeline.json()) as { timeline: string };
    const headers = { "X-Sync-Timeline": stamp.timeline };
    const document = createDocument("O'Brien's reading notes", "SQL lessons");
    const page = document.pages[0];
    if (!page) {
      throw new Error("Missing fixture page.");
    }
    page.texts.push({
      id: "example",
      x: 10,
      y: 20,
      text: "SELECT title FROM reading_list",
    });
    const operation = { operationId: crypto.randomUUID(), expectedRevision: 0, document };
    const write = (body: object, csrf = session.csrf) =>
      post("/sync/operations", body, { ...session, csrf }, headers);
    expect((await write(operation, "")).status).toBe(403);
    expect(
      (await write({ ...operation, expectedRevision: "first edition" })).status,
    ).toBe(400);
    const path = `/documents/${document.id}`;
    expect((await get(path, session)).status).toBe(404);
    const created = await write(operation);
    expect(created.status).toBe(200);
    expect(await created.json()).toEqual({ revision: 1 });
    const saved = await get(path, session);
    expect(saved.status).toBe(200);
    expect(await saved.json()).toMatchObject({ revision: 1, document });
    expect((await get(`/documents/${privateNote.id}`, session)).status).toBe(404);
    expect((await get(path)).status).toBe(401);
    expect((await get("/documents/reading-list", session)).status).toBe(400);

    await admin`UPDATE identity.sessions SET expires_at=now()-interval '1 second'`;
    expect((await get("/auth/session", session)).status).toBe(401);
    expect((await get(path, session)).status).toBe(401);
    expect(
      (
        await write({
          ...operation,
          expectedRevision: 1,
          operationId: crypto.randomUUID(),
        })
      ).status,
    ).toBe(401);
    const [revisions] = await admin<
      { count: number }[]
    >`SELECT count(*)::int AS count FROM documents.revisions WHERE document_id=${document.id}`;
    expect(revisions?.count).toBe(1);
  });
}, 30000);

test("live login admission counts the last available request and accepts a retry after window expiry", async () => {
  await withBrowserApi(async ({ admin, preauth, owner, post }) => {
    const login = () => post("/auth/login", ownerCredentials(owner), preauth);
    expect((await login()).status).toBe(200);
    // Begin near the end of the real PostgreSQL window and let its clock expire naturally.
    const [boundary] = await admin<{ bucket: string; expires_at: Date }[]>`
      UPDATE identity.admission SET requests=19, expires_at=now()+interval '4 seconds'
      WHERE bucket LIKE 'ip.%' RETURNING bucket, expires_at`;
    if (!boundary) {
      throw new Error("Missing address admission window.");
    }
    expect((await login()).status).toBe(200);
    const limited = await login();
    expect(limited.status).toBe(401);
    expect(await limited.json()).toEqual({ error: "authentication_denied" });
    const requests = async () => {
      const [row] = await admin<
        { requests: number }[]
      >`SELECT requests FROM identity.admission WHERE bucket=${boundary.bucket}`;
      return row?.requests;
    };
    expect(await requests()).toBe(20);
    await Bun.sleep(Math.max(0, boundary.expires_at.getTime() - Date.now()) + 100);
    const reopened = await login();
    expect(reopened.status).toBe(200);
    expect(challengeBody.parse(await reopened.json()).challenge).toHaveLength(43);
    expect(await requests()).toBe(1);
  });
}, 30000);
