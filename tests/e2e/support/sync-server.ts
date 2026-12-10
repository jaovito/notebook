import { randomBytes } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SQL } from "bun";
import {
  migrationUrl,
  requireLocalFixtureDatabase,
} from "../../../apps/api/db/connection";
import { migrate } from "../../../apps/api/db/migrate";
import { provisionOwner } from "../../../apps/api/db/provision-owner";
import { appRolePassword } from "../../../apps/api/src/config/environment";
import { createDocumentRoutes } from "../../../apps/api/src/documents/routes";
import { createHealthApp } from "../../../apps/api/src/health";
import { browserAuth } from "../../../apps/api/src/identity/routes";
import { createIdentity } from "../../../apps/api/src/identity/service";
import { grantRoutes } from "../../../apps/api/src/integrations/grant-routes";
import {
  createDocuments,
  rotateTimeline,
} from "../../../packages/backend/src/modules/documents/public";
import { ServerKeyring } from "../../../packages/backend/src/modules/identity/public";

interface ServerFixture {
  origin: string;
  owner: { login: string; password: string; uri: string };
  loseNextAcknowledgement: () => void;
  writeAttempts: string[];
  startPreviews: () => void;
  rotateTimeline: () => Promise<void>;
  close: () => Promise<void>;
}

async function testCertificate() {
  const directory = await mkdtemp(join(tmpdir(), "notebook-browser-tls-"));
  const cert = join(directory, "localhost.pem");
  const key = join(directory, "localhost.key");

  try {
    const result = Bun.spawnSync(
      [
        "openssl",
        "req",
        "-x509",
        "-newkey",
        "rsa:2048",
        "-nodes",
        "-days",
        "1",
        "-subj",
        "/CN=localhost",
        "-addext",
        "subjectAltName=DNS:localhost",
        "-keyout",
        key,
        "-out",
        cert,
      ],
      { stdout: "ignore", stderr: "ignore" },
    );
    if (!result.success) {
      throw new Error("OpenSSL could not create the isolated loopback certificate.");
    }
    return { cert: await readFile(cert), key: await readFile(key) };
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

export function publicShell(upstream: string | undefined) {
  const target = new URL(upstream ?? "");
  if (
    !["127.0.0.1", "localhost", "[::1]"].includes(target.hostname) ||
    !["http:", "https:"].includes(target.protocol)
  ) {
    throw new Error("The E2E shell must run on loopback.");
  }
  return (request: Request) => {
    const path = new URL(request.url).pathname;
    if (request.method !== "GET" || path.startsWith("/api/")) {
      return new Response(null, { status: 404 });
    }
    const url = new URL(target.origin);
    url.pathname = path;
    return fetch(url, { redirect: "error", headers: { "Accept-Encoding": "identity" } });
  };
}

export async function isolatedSyncServer(
  upstream: string | undefined,
  secureLoopback: boolean,
): Promise<ServerFixture> {
  const shell = publicShell(upstream);
  const url = new URL(
    Bun.env.TEST_DATABASE_URL ?? new URL("/notebook_test", migrationUrl()).href,
  );
  requireLocalFixtureDatabase(url.href, true);
  const admin = new SQL(url.href, { max: 1 });
  const name = `browser_test_${crypto.randomUUID().replaceAll("-", "")}`;
  await admin`CREATE DATABASE ${admin(name)}`.simple();
  url.pathname = `/${name}`;

  const db = new SQL(url.href, { max: 1 });
  url.username = "notebook_app";
  url.password = appRolePassword(Bun.env);

  const client = new SQL(url.href, { max: 5 });

  let stopServer: (() => Promise<void>) | undefined;
  const close = async () => {
    try {
      await stopServer?.();
    } finally {
      await client.close();
      await db.close();
      try {
        await admin`DROP DATABASE ${admin(name)}`.simple();
      } finally {
        await admin.close();
      }
    }
  };

  try {
    await migrate(db);
    const keys = new ServerKeyring({
      activeKeyId: "v1",
      keys: { v1: randomBytes(32).toString("base64") },
    });

    const owner = {
      login: "writer@example.test",
      password: randomBytes(30).toString("base64url"),
      uri: "",
    };

    await provisionOwner(
      db,
      keys,
      { login: owner.login, password: owner.password },
      async (secrets) => {
        owner.uri = secrets.totpUri;
      },
    );

    const app = createHealthApp(async () => {
      await client`SELECT 1`;
    });

    const identity = await createIdentity(client, keys);
    const documents = createDocuments(client, keys);
    let lose = false;
    const writeAttempts: string[] = [];
    const server = Bun.serve({
      hostname: "localhost",
      ...(secureLoopback ? { tls: await testCertificate() } : {}),
      port: 0,
      async fetch(request) {
        const url = new URL(request.url);
        if (!url.pathname.startsWith("/api/")) {
          return shell(request);
        }
        url.pathname = url.pathname.slice(4);

        const proxied = new Request(url, request);
        const operation =
          url.pathname === "/v1/sync/operations" && request.method === "POST";
        if (operation) {
          const body = (await proxied.clone().json()) as { operationId: string };
          writeAttempts.push(body.operationId);
        }
        const response = await app.fetch(proxied, { peerAddress: "127.0.0.1" });
        if (operation && lose && response.ok) {
          lose = false;
          // The commit succeeded. The gateway could not deliver its acknowledgement.
          return new Response(null, { status: 502 });
        }
        return response;
      },
    });

    let listener: SQL | undefined;
    stopServer = async () => {
      await server.stop(true);
      await documents.close();
      await listener?.close();
    };
    const origin = server.url.origin;
    const browser = browserAuth(identity, keys, origin);
    app.route("/v1/auth", browser.app);
    app.route(
      "/v1/integrations/grants",
      grantRoutes(client, documents, browser.management, {
        issuer: "https://issuer.example.test",
        clientId: "notebook-browser",
      }),
    );
    app.route("/v1", createDocumentRoutes(documents, browser.authorize));

    return {
      origin,
      owner,
      close,
      writeAttempts,
      rotateTimeline: async () => {
        await db.begin(rotateTimeline);
      },
      startPreviews: () => {
        listener ??= new SQL(url.href, { max: 1, idleTimeout: 0 });
        documents.start(listener);
      },
      loseNextAcknowledgement: () => {
        lose = true;
      },
    };
  } catch (error) {
    await close();
    throw error;
  }
}
