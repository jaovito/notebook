import { randomBytes } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pinnedImage } from "./check";

async function run(
  command: string[],
  env: NodeJS.ProcessEnv = process.env,
  input?: Blob,
) {
  const child = Bun.spawn(command, {
    env,
    stdout: "pipe",
    stderr: "inherit",
    stdin: input ?? "ignore",
  });

  const [code, out] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
  ]);
  if (code !== 0) {
    throw new Error(`${command[0]} failed with status ${code}.`);
  }
  return out.trim();
}

async function smoke() {
  const temp = await mkdtemp(join(tmpdir(), "notebook-release-"));
  const id = crypto.randomUUID().slice(0, 8);
  const project = `notebook-release-${id}`;
  const apiTag = `${project}-api:smoke`;
  const webTag = `${project}-web:smoke`;
  const compose = [
    "docker",
    "compose",
    "-p",
    project,
    "-f",
    "compose.release.yaml",
    "-f",
    join(temp, "database.yaml"),
  ];

  const passwords = Array.from({ length: 3 }, () => randomBytes(24).toString("hex"));
  const [admin, migrator, app] = passwords;
  const secret = join(temp, "secret");
  const range = 192 + Math.floor(Math.random() * 24);
  const env = {
    ...process.env,
    NOTEBOOK_SECRET_DIR: secret,
    NOTEBOOK_RUNTIME_ENV_FILE: join(temp, "runtime.env"),
    NOTEBOOK_MIGRATION_ENV_FILE: join(temp, "migration.env"),
    NOTEBOOK_WEB_ORIGIN: "https://release.example.test",
    NOTEBOOK_WEB_PROXY_IP: `172.28.${range}.10`,
    NOTEBOOK_PRIVATE_SUBNET: `172.28.${range}.0/24`,
    WEB_PORT: "0",
    NOTEBOOK_API_IMAGE: "",
    NOTEBOOK_WEB_IMAGE: "",
  };

  let started = false;

  try {
    await mkdir(secret, { mode: 0o755 });
    await writeFile(
      join(secret, "keys.json"),
      JSON.stringify({
        activeKeyId: "v1",
        keys: { v1: randomBytes(32).toString("base64") },
      }),
      { mode: 0o444 },
    );
    await writeFile(
      env.NOTEBOOK_MIGRATION_ENV_FILE,
      `MIGRATION_DATABASE_URL=postgres://notebook_migrate:${migrator}@db:5432/notebook\n`,
      { mode: 0o600 },
    );
    await writeFile(join(secret, "introspection.txt"), randomBytes(32).toString("hex"), {
      mode: 0o444,
    });
    await writeFile(
      env.NOTEBOOK_RUNTIME_ENV_FILE,
      `DATABASE_URL=postgres://notebook_app:${app}@db:5432/notebook
MCP_ENABLED=true
MCP_RESOURCE=https://release.example.test/mcp
MCP_ISSUER=https://identity.example.test
MCP_INTROSPECTION_URL=https://identity.example.test/introspect
MCP_CLIENT_ID=smoke_client
MCP_INTROSPECTION_CLIENT=smoke_verifier
MCP_INTROSPECTION_SECRET_FILE=/run/notebook/introspection.txt
`,
      { mode: 0o600 },
    );
    await writeFile(
      join(temp, "init.sql"),
      `CREATE ROLE notebook_migrate LOGIN PASSWORD '${migrator}';\nCREATE ROLE notebook_app LOGIN PASSWORD '${app}';\nCREATE DATABASE notebook OWNER notebook_migrate;\n`,
      { mode: 0o444 },
    );
    await writeFile(
      join(temp, "database.yaml"),
      `services:
  db:
    image: postgres:18.7-alpine3.24
    environment:
      POSTGRES_PASSWORD: ${admin}
    volumes:
      - "${temp}/init.sql:/docker-entrypoint-initdb.d/01.sql:ro"
    healthcheck:
      test: ["CMD","pg_isready","-h","127.0.0.1","-U","postgres","-d","notebook"]
      interval: 1s
      timeout: 3s
      retries: 60
  migrate:
    depends_on:
      db: { condition: service_healthy }
`,
      { mode: 0o600 },
    );
    await run(["docker", "build", "--quiet", "--target", "web", "--tag", webTag, "."]);
    await run([
      "docker",
      "build",
      "--quiet",
      "--target",
      "runtime",
      "--tag",
      apiTag,
      ".",
    ]);
    env.NOTEBOOK_API_IMAGE = await run([
      "docker",
      "image",
      "inspect",
      "--format",
      "{{.Id}}",
      apiTag,
    ]);
    env.NOTEBOOK_WEB_IMAGE = await run([
      "docker",
      "image",
      "inspect",
      "--format",
      "{{.Id}}",
      webTag,
    ]);
    if (!pinnedImage(env.NOTEBOOK_API_IMAGE) || !pinnedImage(env.NOTEBOOK_WEB_IMAGE)) {
      throw new Error("Missing image digests.");
    }
    await run([...compose, "config", "--quiet"], env);
    started = true;
    await run(
      [...compose, "up", "-d", "--wait", "--wait-timeout", "90", "--pull", "never"],
      env,
    );
    const port = await run([...compose, "port", "web", "5173"], env);
    if (!/^127\.0\.0\.1:\d+$/.test(port)) {
      throw new Error("Expected a loopback smoke origin.");
    }
    const credentials = new Blob([
      JSON.stringify({
        login: "release-smoke@example.test",
        password: `${randomBytes(32).toString("hex")}!Aa`,
      }),
    ]);
    await run(
      [
        ...compose,
        "run",
        "--rm",
        "--no-deps",
        "-T",
        "-v",
        `${secret}:/run/notebook:ro`,
        "-e",
        "NOTEBOOK_KEYRING_FILE=/run/notebook/keys.json",
        "-e",
        "NOTEBOOK_ENROLLMENT_FILE=/tmp/enrollment.json",
        "migrate",
        "bun",
        "apps/api/db/provision-owner.ts",
      ],
      env,
      credentials,
    );
    const origin = `http://${port}`;
    await checkWeb(origin);
    await run([...compose, "stop", "-t", "2", "db"], env);
    const unavailable = await fetch(new URL("/api/ready", origin), {
      signal: AbortSignal.timeout(15000),
    });

    const live = await fetch(new URL("/api/health", origin));
    if (unavailable.status !== 503 || !live.ok) {
      throw new Error("Service health did not distinguish database loss.");
    }
    await run([...compose, "up", "-d", "--wait", "db"], env);
    await checkWeb(origin);
    console.log("Release smoke passed (loopback).");
  } finally {
    try {
      if (started) {
        await run([...compose, "down", "--volumes", "--remove-orphans"], env);
      }
    } finally {
      for (const tag of [webTag, apiTag]) {
        const removal = Bun.spawn(["docker", "image", "rm", tag], {
          stdout: "ignore",
          stderr: "ignore",
        });
        await removal.exited;
      }
      await rm(temp, { recursive: true, force: true });
    }
  }
}

async function checkWeb(origin: string) {
  for (const [path, status] of [
    ["/", 200],
    ["/api/health", 200],
    ["/api/ready", 200],
    ["/api/v1/auth/context", 200],
    ["/api/v1/sync/changes", 401],
    ["/.well-known/oauth-protected-resource/mcp", 200],
    ["/mcp", 401],
    ["/manifest.webmanifest", 200],
    ["/sw.js", 200],
    ["/run/notebook/keys.json", 404],
  ] as const) {
    const response = await fetch(new URL(path, origin), {
      headers: { Host: "release.example.test" },
    });
    if (response.status !== status) {
      throw new Error(`${path} returned ${response.status}, expected ${status}.`);
    }
    if (
      path === "/" &&
      !response.headers.get("Content-Security-Policy")?.includes("frame-ancestors 'none'")
    ) {
      throw new Error("Missing release CSP.");
    }
    if (
      path === "/api/v1/auth/context" &&
      !response.headers.get("Set-Cookie")?.includes("Secure")
    ) {
      throw new Error("Missing secure authentication cookie.");
    }
    await response.arrayBuffer();
  }
}

await smoke();
