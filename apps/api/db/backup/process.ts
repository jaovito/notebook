import { spawn } from "node:child_process";
import { createReadStream, createWriteStream } from "node:fs";
import { Readable, Writable } from "node:stream";
import { pipeline } from "node:stream/promises";

type Input = Readable | null;
export interface Command {
  program: string;
  args: string[];
  env?: NodeJS.ProcessEnv;
}

export async function pipeCommands(commands: Command[], input: Input, output: Writable) {
  const children = commands.map(({ program, args, env }) =>
    spawn(program, args, { env: env ?? process.env, stdio: ["pipe", "pipe", "ignore"] }),
  );

  const stages: Promise<unknown>[] = [];

  try {
    for (const [index, child] of children.entries()) {
      stages.push(
        new Promise<void>((resolve, reject) => {
          child.once("error", reject);
          child.once("close", (code) =>
            code === 0
              ? resolve()
              : reject(new Error(`${commands[index]?.program} failed (${code}).`)),
          );
        }),
      );
      const upstream = index === 0 ? input : children[index - 1]?.stdout;
      if (upstream) {
        stages.push(pipeline(upstream, child.stdin));
      } else {
        child.stdin.end();
      }
    }
    const last = children.at(-1);
    if (!last) {
      throw new Error("Missing processing command.");
    }
    stages.push(pipeline(last.stdout, output));
    await Promise.all(stages);
  } finally {
    for (const child of children) {
      if (child.exitCode === null) {
        child.kill();
      }
    }
    await Promise.allSettled(stages);
  }
}

export async function smallOutput(command: Command, maxBytes: number) {
  const chunks: Buffer[] = [];
  let size = 0;
  const output = new Writable({
    write(chunk: Buffer, _encoding, done) {
      size += chunk.byteLength;
      if (size > maxBytes) {
        done(new Error("Output exceeds the expected size."));
        return;
      }
      chunks.push(chunk);
      done();
    },
  });
  await pipeCommands([command], null, output);
  return Buffer.concat(chunks).toString("utf8");
}
export function inputFile(path: string) {
  return createReadStream(path);
}
export function outputFile(path: string) {
  return createWriteStream(path, { flags: "wx", mode: 0o600 });
}
export function inputText(text: string) {
  return Readable.from([text]);
}
