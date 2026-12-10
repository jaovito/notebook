import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import {
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, isAbsolute, join, relative, resolve } from "node:path";
import { Writable } from "node:stream";
import { SQL } from "bun";
import { type KeyringConfig, ServerKeyring } from "../../src/modules/identity/public";
import { migrate } from "../migrate";
import {
  type Command,
  inputFile,
  inputText,
  outputFile,
  pipeCommands,
  smallOutput,
} from "./process";
import { prepareRestoredAccess } from "./promotion";

const repository = resolve(import.meta.dir, "../../../..");
const pgName = /^[a-zA-Z_][a-zA-Z0-9_]{0,62}$/;
const fingerprint = /^(?:[0-9A-F]{40}|[0-9A-F]{64})$/;
export interface Operator {
  url: URL;
  compose: boolean;
  signer: string;
  gnupgHome?: string;
}
export interface BackupOptions extends Operator {
  dataRoot: string;
  keyRoot: string;
  dataRecipient: string;
  keyRecipient: string;
  getKeys: () => Promise<string>;
}
export interface RestoreOptions extends Operator {
  archivePath: string;
  packetPath: string;
  outputRoot: string;
}

function checkedFingerprint(value: string) {
  const fp = value.toUpperCase();
  if (!fingerprint.test(fp)) {
    throw new Error("Provide the full OpenPGP primary key fingerprint.");
  }
  return fp;
}

async function privatePath(root: string) {
  await mkdir(root, { recursive: true, mode: 0o700 });
  const absolute = await realpath(root);
  const path = relative(repository, absolute);
  if (path === "" || (!path.startsWith("..") && !isAbsolute(path))) {
    throw new Error("Choose a private output directory outside the repository.");
  }
  return absolute;
}

function gpg(operator: Operator, args: string[]): Command {
  const home = operator.gnupgHome ? ["--homedir", operator.gnupgHome] : [];
  return {
    program: "gpg",
    args: ["--batch", "--no-tty", "--no-auto-key-retrieve", ...home, ...args],
  };
}

function pg(
  operator: Operator,
  command: "pg_dump" | "pg_restore",
  name: string,
  options: string[],
) {
  if (!pgName.test(name)) {
    throw new Error("Invalid database name.");
  }
  const user = decodeURIComponent(operator.url.username);
  if (operator.compose) {
    if (!["127.0.0.1", "localhost", "[::1]"].includes(operator.url.hostname)) {
      throw new Error("Compose mode requires the loopback database connection.");
    }
    return {
      program: "docker",
      args: [
        "compose",
        "exec",
        "-T",
        "db",
        command,
        "--username",
        user,
        "--dbname",
        name,
        ...options,
      ],
    };
  }
  const config = new URL(operator.url);
  config.password = "";
  config.pathname = `/${name}`;
  return {
    program: command,
    args: ["--dbname", config.href, ...options],
    env: { ...process.env, PGPASSWORD: decodeURIComponent(operator.url.password) },
  };
}

async function sha256(path: string) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) {
    hash.update(chunk);
  }
  return hash.digest("hex");
}

export async function createBackup(options: BackupOptions) {
  const signer = checkedFingerprint(options.signer);
  const dataRecipient = checkedFingerprint(options.dataRecipient);
  const keyRecipient = checkedFingerprint(options.keyRecipient);
  const dataRoot = await privatePath(options.dataRoot);
  const keyRoot = await privatePath(options.keyRoot);
  if (dataRoot === keyRoot || dataRecipient === keyRecipient) {
    throw new Error("Use separate destinations and recipients for data and keys.");
  }
  const raw = await options.getKeys();
  new ServerKeyring(JSON.parse(raw));
  const directory = await mkdtemp(join(dataRoot, "notebook-"));
  const keys = join(keyRoot, basename(directory));
  const archive = join(directory, "database.gpg");
  const packet = join(keys, "keyring.gpg");
  await mkdir(keys, { mode: 0o700 });
  try {
    const name = decodeURIComponent(options.url.pathname.slice(1));
    const encrypt = (recipient: string) => [
      "--trust-model",
      "always",
      "--recipient",
      recipient,
      "--output",
      "-",
      "--encrypt",
    ];
    await pipeCommands(
      [
        pg(options, "pg_dump", name, ["--format=custom"]),
        gpg(options, encrypt(dataRecipient)),
      ],
      null,
      outputFile(archive),
    );
    if ((await options.getKeys()) !== raw) {
      throw new Error(
        "Keyring changed during the snapshot. Retry with a stable keyring.",
      );
    }
    const data = {
      version: 1,
      createdAt: new Date().toISOString(),
      databaseSha256: await sha256(archive),
      keyring: JSON.parse(raw) as KeyringConfig,
    };
    await pipeCommands(
      [gpg(options, ["--local-user", signer, "--sign", ...encrypt(keyRecipient)])],
      inputText(JSON.stringify(data)),
      outputFile(packet),
    );
    return { archive, packet };
  } catch (error) {
    await rm(directory, { recursive: true, force: true });
    await rm(keys, { recursive: true, force: true });
    throw error;
  }
}

async function verifiedPacket(options: RestoreOptions, statusFile: string) {
  const signer = checkedFingerprint(options.signer);
  const packet = await smallOutput(
    gpg(options, ["--status-file", statusFile, "--decrypt", resolve(options.packetPath)]),
    1024 * 1024,
  );

  const status = await readFile(statusFile, "utf8");

  const valid = status
    .split("\n")
    .filter((line) => line.startsWith("[GNUPG:] VALIDSIG "))
    .some((line) => {
      const fields = line.split(" ");
      return fields[2] === signer || fields.at(-1) === signer;
    });
  if (!valid) {
    throw new Error("Key packet signature does not match the configured signer.");
  }
  const manifest = JSON.parse(packet) as {
    version: number;
    databaseSha256: string;
    keyring: KeyringConfig;
  };
  if (
    manifest.version !== 1 ||
    manifest.databaseSha256 !== (await sha256(options.archivePath))
  ) {
    throw new Error("Archive does not match its signed key packet.");
  }
  return manifest;
}

export async function restoreBackup(options: RestoreOptions) {
  const scratch = await mkdtemp(join(tmpdir(), "notebook-restore-check-"));

  try {
    const stable = { ...options, archivePath: join(scratch, "archive.gpg") };
    await copyFile(options.archivePath, stable.archivePath);
    const manifest = await verifiedPacket(stable, join(scratch, "gpg-status"));
    const keys = new ServerKeyring(manifest.keyring);
    return await restoreDatabase(stable, manifest.keyring, keys);
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

async function restoreDatabase(
  options: RestoreOptions,
  config: KeyringConfig,
  keys: ServerKeyring,
) {
  const output = await mkdtemp(join(await privatePath(options.outputRoot), "restored-"));
  const name = `notebook_restore_${crypto.randomUUID().replaceAll("-", "")}`;
  const admin = new SQL(options.url.href, { max: 1 });
  const url = new URL(options.url);
  url.pathname = `/${name}`;
  let created = false;
  const target = new SQL(url.href, { max: 1 });

  try {
    await admin`CREATE DATABASE ${admin(name)} TEMPLATE template0`.simple();
    created = true;
    const decrypt = gpg(options, ["--decrypt", "--output", "-"]);
    const restore = pg(options, "pg_restore", name, [
      "--single-transaction",
      "--exit-on-error",
      "--no-owner",
    ]);

    const discard = new WritableSink();
    await pipeCommands([decrypt, restore], inputFile(options.archivePath), discard);
    await migrate(target);
    await writeFile(join(output, "keys.json"), JSON.stringify(config), {
      mode: 0o600,
      flag: "wx",
    });
    await prepareRestoredAccess(target, keys, async (credentials) => {
      await writeFile(join(output, "enrollment.json"), JSON.stringify(credentials), {
        mode: 0o600,
        flag: "wx",
      });
    });
    return { name, output };
  } catch (error) {
    await target.close();
    if (created) {
      await admin`DROP DATABASE ${admin(name)}`.simple();
    }
    await rm(output, { recursive: true, force: true });
    throw error;
  } finally {
    await target.close();
    await admin.close();
  }
}

class WritableSink extends Writable {
  override _write(_chunk: Buffer, _encoding: BufferEncoding, done: () => void) {
    done();
  }
}
