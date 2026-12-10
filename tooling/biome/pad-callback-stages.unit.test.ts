import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dir, "../..");
const diagnostic = "Separate a block-callback declaration";

function lint(source: string) {
  const directory = mkdtempSync(join(tmpdir(), "caderno-padding-"));
  try {
    const path = join(directory, "stages.ts");
    writeFileSync(path, source);
    const result = Bun.spawnSync(
      [
        process.execPath,
        resolve(root, "node_modules/.bin/biome"),
        "lint",
        "--config-path=.",
        "--colors=off",
        path,
      ],
      { cwd: root },
    );

    return {
      status: result.exitCode,
      output: result.stderr.toString() + result.stdout.toString(),
    };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

const before = "const samples = [1, 2];";
const stage =
  "const points = samples.map((sample) => { const scaled = sample * 2; return scaled; });";
const after = "const count = points.length;";
const publish = "export { count };";

test("the registered plugin requires spacing on each side of a block-callback stage", () => {
  for (const lines of [
    [before, stage, "", after, publish],
    [before, "", stage, after, publish],
  ]) {
    const result = lint(lines.join("\n"));
    expect(result.status).toBe(1);
    expect(result.output).toContain(diagnostic);
  }
});

test("padding satisfies the plugin and concise expression callbacks need no padding", () => {
  for (const lines of [
    [before, "", stage, "", after, publish],
    [before, "const points = samples.map((sample) => sample * 2);", after, publish],
  ]) {
    const result = lint(lines.join("\n"));
    expect(result.output).not.toContain(diagnostic);
    expect(result.status).toBe(0);
  }
});
