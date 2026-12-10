import { expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SQL } from "bun";
import { createBackup, restoreBackup } from "../../apps/api/db/backup/archive";
import { smallOutput } from "../../apps/api/db/backup/process";
import { migrationUrl, requireLocalFixtureDatabase } from "../../apps/api/db/connection";
import { migrate } from "../../apps/api/db/migrate";
import { provisionOwner } from "../../apps/api/db/provision-owner";
import { rewrapDatabase } from "../../apps/api/db/rotate-keyring";
import {
  createDocumentRoutes,
  createDocuments,
} from "../../apps/api/src/modules/documents/public";
import { ServerKeyring } from "../../apps/api/src/modules/identity/public";
import { postgresOAuthState } from "../../apps/api/src/modules/integrations/infrastructure/repositories/postgres/oauth-state.repository";
import { createDocument } from "../../packages/document-model/src/index";

import { samplePdf } from "./document-fixture";

async function fixtureKey(home: string, name: string) {
  const args = [
    "--homedir",
    home,
    "--batch",
    "--pinentry-mode",
    "loopback",
    "--passphrase",
    "",
    "--quick-generate-key",
    name,
    "future-default",
    "default",
    "1d",
  ];
  await smallOutput({ program: "gpg", args }, 65536);
  const listing = await smallOutput(
    {
      program: "gpg",
      args: [
        "--homedir",
        home,
        "--with-colons",
        "--fingerprint",
        "--list-secret-keys",
        name,
      ],
    },
    65536,
  );

  const match = /^fpr:::::::::([A-F0-9]+):/m.exec(listing);
  if (!match?.[1]) {
    throw new Error("Missing ephemeral test fingerprint.");
  }
  return match[1];
}

async function seedBackup(db: SQL, keys: ServerKeyring) {
  let oldCode = "";

  await provisionOwner(
    db,
    keys,
    {
      login: "restore-test@example.test",
      password: "Private backup integration fixture password 26!",
    },
    async (info) => {
      oldCode = info.recoveryCodes[0] ?? "";
    },
  );

  const [row] = await db<{ id: string }[]>`SELECT id FROM identity.owner_login`;
  if (!row) {
    throw new Error("No backup fixture owner.");
  }
  const owner = row.id;
  const doc = createDocument("Restored page", "Backup drill");
  const store = createDocuments(db, keys);
  const page = doc.pages[0];
  if (!page) {
    throw new Error("Missing backup page.");
  }
  page.pdfPageIndex = 0;
  page.texts.push({ id: "annotation", x: 12, y: 16, text: "Private PDF note" });
  doc.pdfAssetId = crypto.randomUUID();
  await store.assets.put(owner, doc.pdfAssetId, samplePdf());
  const op = { document: doc, expectedRevision: 0, operationId: crypto.randomUUID() };
  expect(await store.push(owner, op)).toEqual({ outcome: "committed", revision: 1 });
  const ready = await waitForPreview(store, owner, doc.id, 1, page.id, db);
  expect(ready.status).toBe("ready");
  doc.title = "Second revision";
  expect(
    await store.push(owner, {
      ...op,
      document: doc,
      operationId: crypto.randomUUID(),
      expectedRevision: 1,
    }),
  ).toEqual({ outcome: "committed", revision: 2 });
  const staged = crypto.randomUUID();
  const pdf = samplePdf();
  await store.assets.begin(
    owner,
    staged,
    new Bun.CryptoHasher("sha256").update(pdf).digest("hex"),
    pdf.byteLength,
  );
  await store.assets.upload(owner, staged, pdf);
  await db`INSERT INTO identity.sessions(digest,owner_id,auth_epoch) VALUES ('backup-session',${owner},1)`;
  await db`INSERT INTO identity.challenges(digest,owner_id,credential_version,auth_epoch,context_digest,purpose) VALUES ('backup-reset',${owner},1,1,'restore','reset')`;
  await db`INSERT INTO integrations.grants(owner_id,auth_epoch,issuer,subject,client_id,notebook_ids,scopes) VALUES (${owner},1,'https://issuer.test','test','fixture',ARRAY[${doc.id}::uuid],ARRAY['pages:read'])`;
  const oauth = postgresOAuthState(db, keys);
  const oauthGrant = crypto.randomUUID();

  await oauth("Grant").upsert(oauthGrant, { accountId: owner }, 3600);
  await oauth("RefreshToken").upsert(crypto.randomUUID(), { grantId: oauthGrant }, 3600);
  await db`INSERT INTO identity.login_guards(subject,failures,locked_until) VALUES ('test-owner',5,now()+interval '8 hours')`;
  return { owner, doc, oldCode };
}

async function verifyAccess(
  db: SQL,
  output: string,
  fixture: Awaited<ReturnType<typeof seedBackup>>,
) {
  const [row] = await db`SELECT
    (SELECT auth_epoch::text FROM identity.accounts WHERE id=${fixture.owner}) epoch,
    (SELECT count(*) FROM identity.sessions)::int sessions,
    (SELECT count(*) FROM identity.challenges)::int challenges,
    (SELECT count(*) FROM integrations.grants WHERE revoked_at IS NULL)::int grants,
    (SELECT count(*) FROM integrations.oauth_state)::int oauth_states,
    (SELECT count(*) FROM identity.recovery_codes)::int codes,
    (SELECT count(*) FROM identity.login_guards WHERE locked_until>now())::int locks`;
  expect({ ...row }).toEqual({
    epoch: "2",
    sessions: 0,
    challenges: 0,
    grants: 0,
    oauth_states: 0,
    codes: 8,
    locks: 1,
  });
  const credentials = JSON.parse(await readFile(join(output, "enrollment.json"), "utf8"));
  expect(credentials.recoveryCodes).not.toContain(fixture.oldCode);
  expect(credentials.totpUri).toStartWith("otpauth://");
  expect((await stat(join(output, "enrollment.json"))).mode & 0o777).toBe(0o600);
}
async function verifyContent(
  db: SQL,
  output: string,
  fixture: Awaited<ReturnType<typeof seedBackup>>,
) {
  const keys = new ServerKeyring(
    JSON.parse(await readFile(join(output, "keys.json"), "utf8")),
  );
  expect(keys.activeKeyId).toBe("v2");
  const docs = createDocuments(db, keys);
  expect((await docs.read(fixture.owner, fixture.doc.id, 2))?.document).toEqual(
    fixture.doc,
  );
  const page = fixture.doc.pages[0];
  if (!page) {
    throw new Error("Missing restored page.");
  }
  if (!fixture.doc.pdfAssetId) {
    throw new Error("Missing PDF asset.");
  }
  expect(await docs.assets.get(fixture.owner, fixture.doc.pdfAssetId)).toEqual(
    samplePdf(),
  );
  expect((await docs.pagePreview(fixture.owner, fixture.doc.id, 1, page.id)).status).toBe(
    "ready",
  );
  expect((await docs.pagePreview(fixture.owner, fixture.doc.id, 2, page.id)).status).toBe(
    "pending",
  );
  const preview = await waitForPreview(
    docs,
    fixture.owner,
    fixture.doc.id,
    2,
    page.id,
    db,
  );
  expect(preview.status).toBe("ready");
  if (preview.status === "ready") {
    expect(preview.bytes.slice(0, 4)).toEqual(new Uint8Array([137, 80, 78, 71]));
  }
}

async function waitForPreview(
  docs: ReturnType<typeof createDocuments>,
  owner: string,
  id: string,
  revision: number,
  pageId: string,
  db: SQL,
) {
  docs.start(db);
  try {
    const expire = Date.now() + 10000;
    let preview = await docs.pagePreview(owner, id, revision, pageId);
    while (preview.status === "pending" && Date.now() < expire) {
      await Bun.sleep(100);
      preview = await docs.pagePreview(owner, id, revision, pageId);
    }
    return preview;
  } finally {
    await docs.close();
  }
}

async function advanceBranch(
  db: SQL,
  keys: ServerKeyring,
  fixture: Awaited<ReturnType<typeof seedBackup>>,
  title: string,
) {
  const docs = createDocuments(db, keys);
  const result = await docs.push(fixture.owner, {
    expectedRevision: 2,
    operationId: crypto.randomUUID(),
    document: { ...fixture.doc, title },
  });
  expect(result).toEqual({ outcome: "committed", revision: 3 });
  const feed = await docs.changes(fixture.owner, "0");
  return { timeline: await docs.timeline(), cursor: feed.cursor };
}

async function verifyDivergentHistory(
  target: SQL,
  keys: ServerKeyring,
  fixture: Awaited<ReturnType<typeof seedBackup>>,
  old: { timeline: string; cursor: string },
) {
  const docs = createDocuments(target, keys);
  const fork = await advanceBranch(
    target,
    keys,
    fixture,
    "Independent edit after promotion",
  );
  expect(fork.cursor).toBe(old.cursor);
  expect(fork.timeline).not.toBe(old.timeline);
  const app = createDocumentRoutes(docs, async () => fixture.owner);
  const stamp = await app.request("/sync/timeline");
  expect(await stamp.json()).toEqual({ ownerId: fixture.owner, timeline: fork.timeline });
  const headers = { "X-Sync-Timeline": old.timeline, "Content-Type": "application/json" };
  const op = {
    expectedRevision: 3,
    operationId: crypto.randomUUID(),
    document: { ...fixture.doc, title: "Unsent device edit" },
  };

  const write = await app.request("/sync/operations", {
    method: "POST",
    headers,
    body: JSON.stringify(op),
  });
  expect(write.status).toBe(412);
  expect(await write.json()).toEqual({ error: "timeline_changed" });
  expect(
    (await app.request(`/sync/changes?after=${old.cursor}`, { headers })).status,
  ).toBe(412);
  expect((await app.request("/sync/changes")).status).toBe(428);
  expect((await docs.read(fixture.owner, fixture.doc.id))?.document.title).toBe(
    "Independent edit after promotion",
  );
  const latest = await app.request("/sync/changes?after=0", {
    headers: { "X-Sync-Timeline": fork.timeline },
  });
  expect(latest.status).toBe(200);
  expect(await latest.json()).toMatchObject({ cursor: old.cursor });
}

test("signed encrypted PostgreSQL and keyring backups restore into an isolated database with fresh access", async () => {
  const url = new URL(
    Bun.env.TEST_DATABASE_URL ?? new URL("/notebook_test", migrationUrl()).href,
  );
  requireLocalFixtureDatabase(url.href, true);
  const directory = await mkdtemp(join(tmpdir(), "notebook-backup-drill-"));
  const home = join(directory, "gpg");
  await mkdir(home, { mode: 0o700 });
  const admin = new SQL(url.href, { max: 1 });
  const source = `notebook_drill_${crypto.randomUUID().replaceAll("-", "")}`;

  let restoredName: string | undefined;
  let created = false;

  try {
    const signer = await fixtureKey(home, "Data recipient <data@example.test>");
    const keyRecipient = await fixtureKey(home, "Key recipient <keys@example.test>");
    await admin`CREATE DATABASE ${admin(source)}`.simple();
    created = true;

    const sourceUrl = new URL(url);
    sourceUrl.pathname = `/${source}`;

    const db = new SQL(sourceUrl.href, { max: 3 });
    const config = {
      activeKeyId: "v1",
      keys: { v1: randomBytes(32).toString("base64") },
    };

    const rotated = {
      activeKeyId: "v2",
      indexKeyId: "v1",
      keys: { ...config.keys, v2: randomBytes(32).toString("base64") },
    };

    const operator = { url: sourceUrl, signer, gnupgHome: home, compose: true };
    const fixture = await (async () => {
      try {
        await migrate(db);
        const data = await seedBackup(db, new ServerKeyring(config));
        const keyring = new ServerKeyring(rotated);
        expect(await rewrapDatabase(db, keyring)).toBe(16);
        expect(await rewrapDatabase(db, keyring)).toBe(0);
        return data;
      } finally {
        await db.close();
      }
    })();

    const files = await createBackup({
      ...operator,
      keyRecipient,
      dataRecipient: signer,
      dataRoot: join(directory, "data"),
      keyRoot: join(directory, "keys"),
      getKeys: () => Promise.resolve(JSON.stringify(rotated)),
    });

    const live = new SQL(sourceUrl.href, { max: 2 });
    const prior = await advanceBranch(
      live,
      new ServerKeyring(rotated),
      fixture,
      "Acknowledged device edit after the backup",
    ).finally(() => live.close());

    const restore = {
      ...operator,
      url,
      archivePath: files.archive,
      packetPath: files.packet,
      outputRoot: join(directory, "restore"),
    };
    await expect(restoreBackup({ ...restore, signer: keyRecipient })).rejects.toThrow(
      "signature",
    );
    const result = await restoreBackup(restore);
    restoredName = result.name;

    const restored = new URL(url);
    restored.pathname = `/${result.name}`;

    const target = new SQL(restored.href, { max: 4 });

    try {
      await verifyAccess(target, result.output, fixture);
      await verifyContent(target, result.output, fixture);
      await verifyDivergentHistory(target, new ServerKeyring(rotated), fixture, prior);
    } finally {
      await target.close();
    }
  } finally {
    if (restoredName) {
      await admin`DROP DATABASE ${admin(restoredName)}`.simple();
    }
    if (created) {
      await admin`DROP DATABASE ${admin(source)}`.simple();
    }
    await admin.close();
    await smallOutput(
      { program: "gpgconf", args: ["--homedir", home, "--kill", "all"] },
      65536,
    );
    await rm(directory, { recursive: true, force: true });
  }
}, 60000);
