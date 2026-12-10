import { randomBytes } from "node:crypto";
import { rename, rm, stat, writeFile } from "node:fs/promises";
import { loadKeyring } from "../src/identity/config";
import { createDocuments, documentSchema } from "../src/modules/documents/public";
import { migrationUrl, withDatabase } from "./connection";
import { initializeLocalKeyring } from "./initialize-keyring";
import { migrate } from "./migrate";
import { provisionOwner } from "./provision-owner";

const login = "demo@example.test";
const accountFile = "/home/bun/demo-account.json";
const keyFile = "/home/bun/.notebook/keys.json";
const sample = documentSchema.parse({
  schemaVersion: 1,
  id: "139b68ff-83de-4993-828f-d494c3f2a268",
  notebookId: "5db249e9-9690-4f25-b45b-6326fcca0bfe",
  notebook: "Demo notebook",
  title: "Getting started",
  folder: "Practice",
  favorite: true,
  trashed: false,
  pages: [
    {
      id: "268ad063-bc11-40ad-bb7e-8e379e9cbfb1",
      title: "Practice page",
      strokes: [
        {
          id: "demo-underline",
          tool: "pen",
          color: "#245bb8",
          width: 2,
          points: [
            { x: 64, y: 110, pressure: 0.5 },
            { x: 240, y: 110, pressure: 0.7 },
          ],
        },
      ],
      texts: [
        {
          id: "demo-intro",
          x: 64,
          y: 72,
          text: "Welcome to the demo notebook. Add a note or draw on this page.",
        },
      ],
    },
  ],
});

export async function seedDemo() {
  const url = new URL(migrationUrl());
  if (
    Bun.env.NODE_ENV !== "development" ||
    Bun.env.NOTEBOOK_DEMO !== "1" ||
    url.hostname !== "db" ||
    url.pathname !== "/notebook_demo" ||
    url.search ||
    url.username !== "notebook_admin"
  ) {
    throw new Error(
      "Demo enrollment requires the isolated development Compose database.",
    );
  }

  await withDatabase(url.href, async (db) => {
    await migrate(db);
    await initializeLocalKeyring(db, keyFile);
    const keys = await loadKeyring({ NOTEBOOK_KEYRING_FILE: keyFile });
    if (!keys) {
      throw new Error("Demo keyring unavailable.");
    }
    const password = `${randomBytes(24).toString("base64url")}-Aa4!`;

    await provisionOwner(db, keys, { login, password }, async (secrets) => {
      const staging = `${accountFile}.${crypto.randomUUID()}`;

      try {
        await writeFile(
          staging,
          `${JSON.stringify({ login, password, ...secrets }, null, 2)}\n`,
          { flag: "wx", mode: 0o600 },
        );
        await rename(staging, accountFile);
      } finally {
        await rm(staging, { force: true });
      }
    });
    if (!(await stat(accountFile).catch(() => undefined))?.isFile()) {
      throw new Error(
        "Restore the original demo enrollment volume before reopening this demo.",
      );
    }
    const [row] = await db<
      { id: string }[]
    >`SELECT id FROM identity.owner_login WHERE login_key=${login}`;
    if (!row) {
      throw new Error("Demo owner unavailable.");
    }
    const documents = createDocuments(db, keys);
    if (await documents.read(row.id, sample.id)) {
      return;
    }
    const result = await documents.push(row.id, {
      expectedRevision: 0,
      operationId: "40e323b2-37cc-4877-96b4-ccad07ecae2d",
      document: sample,
    });
    if (result.outcome !== "committed") {
      throw new Error("Could not persist the sample notebook.");
    }
  });
}

if (import.meta.main) {
  await seedDemo();
}
