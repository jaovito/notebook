import { createHash } from "node:crypto";
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join, relative, resolve, sep } from "node:path";

const root = await realpath(resolve(import.meta.dir, "../.."));
const suffix = createHash("sha256").update(root).digest("hex").slice(0, 10);
const environment = {
  ...process.env,
  COMPOSE_PROFILES: "",
  WEB_PORT: port("WEB", "45174"),
  API_HOST_PORT: port("API", "43001"),
  DB_HOST_PORT: port("DB", "55450"),
  NOTEBOOK_WEB_ORIGIN: "",
};
environment.NOTEBOOK_WEB_ORIGIN = `http://127.0.0.1:${environment.WEB_PORT}`;
const compose = [
  "docker",
  "compose",
  "--project-name",
  `notebook-demo-${suffix}`,
  "-f",
  "compose.yaml",
  "-f",
  "compose.demo.yaml",
];
function port(kind: string, fallback: string) {
  const raw = Bun.env[`NOTEBOOK_DEMO_${kind}_PORT`] ?? fallback;
  if (!/^\d{1,5}$/.test(raw) || Number(raw) < 1 || Number(raw) > 65535) {
    throw new Error(`Invalid demo ${kind} port.`);
  }
  return raw;
}

async function docker(args: string[]) {
  const child = Bun.spawn(args, {
    cwd: root,
    env: environment,
    stdin: "ignore",
    stdout: 2,
    stderr: "inherit",
  });
  if ((await child.exited) !== 0) {
    throw new Error("Docker Compose could not complete the demo command.");
  }
}

async function localEngine() {
  const context = Bun.spawn(
    ["docker", "context", "inspect", "--format", "{{.Endpoints.docker.Host}}"],
    { stdout: "pipe", stderr: "ignore" },
  );

  const [status, endpoint] = await Promise.all([
    context.exited,
    new Response(context.stdout).text(),
  ]);

  const host = (Bun.env.DOCKER_HOST ?? endpoint).trim();
  if (
    status !== 0 ||
    !/^(unix:\/\/|npipe:\/\/|tcp:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?=[:/]|$))/.test(
      host,
    )
  ) {
    throw new Error("Use a local Docker engine for the demo.");
  }
}

async function copyCredentials() {
  const state = join(
    Bun.env.XDG_STATE_HOME ?? join(homedir(), ".local", "state"),
    "notebook",
    `demo-${suffix}`,
  );
  await mkdir(state, { recursive: true, mode: 0o700 });
  const directory = await realpath(state);
  const location = relative(root, directory);
  if (!isAbsolute(location) && location !== ".." && !location.startsWith(`..${sep}`)) {
    throw new Error("Choose an XDG_STATE_HOME outside the repository.");
  }
  await chmod(directory, 0o700);
  const temp = await mkdtemp(join(directory, ".incoming-"));

  try {
    const file = join(temp, "enrollment.json");
    await docker([...compose, "cp", "bootstrap:/home/bun/demo-account.json", file]);
    const credentials = JSON.parse(await readFile(file, "utf8"));
    const final = join(directory, "account.json");
    const staged = join(temp, "account.json");
    await writeFile(
      staged,
      `${JSON.stringify({ url: environment.NOTEBOOK_WEB_ORIGIN, ...credentials }, null, 2)}\n`,
      { flag: "wx", mode: 0o600 },
    );
    await rename(staged, final);
    console.log(final);
  } finally {
    await rm(temp, { force: true, recursive: true });
  }
}

const action = Bun.argv[2];
if (action !== "up" && action !== "down") {
  throw new Error("Choose up or down.");
}
await localEngine();
if (action === "down") {
  await docker([...compose, "down"]);
} else {
  await docker([...compose, "up", "-d", "--build", "--wait"]);
  await copyCredentials();
}
