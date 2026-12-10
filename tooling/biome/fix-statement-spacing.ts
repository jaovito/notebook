import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

interface Position {
  line: number;
  column: number;
}

interface Report {
  diagnostics: {
    category: string;
    severity: string;
    message: string;
    location?: { path?: string; start?: Position };
  }[];
  summary: { diagnosticsNotPrinted: number };
}

const root = resolve(import.meta.dir, "../..");

function applyBlankLines(path: string, positions: Position[]) {
  const source = readFileSync(path, "utf8");
  const lines = source.split("\n");
  const fallbackEnding = source.includes("\r\n") ? "\r\n" : "\n";
  // Work backwards so original Biome positions continue to point at the same tokens.
  positions.sort((a, b) => b.line - a.line || b.column - a.column);
  for (const { line, column } of positions) {
    const content = lines[line - 1];
    if (content === undefined || column < 1) {
      throw new Error(`Invalid lint location in ${path}.`);
    }
    const currentEnding = content.endsWith("\r") ? "\r\n" : "\n";
    const ending = line === lines.length ? fallbackEnding : currentEnding;

    // Biome JSON uses one-based Unicode scalar columns, including tab characters.
    const offset = [...content].slice(0, column - 1).join("").length;
    const prefix = content.slice(0, offset);
    const indent = /^\uFEFF?([ \t]*)/u.exec(prefix)?.[1] ?? "";
    lines[line - 1] = prefix.trim()
      ? prefix.trimEnd() + ending + ending + indent + content.slice(offset)
      : ending + content;
  }
  writeFileSync(path, lines.join("\n"), "utf8");
}

export function fixStatementSpacing(paths: string[]): number {
  const result = Bun.spawnSync(
    [
      process.execPath,
      resolve(root, "node_modules/.bin/biome"),
      "lint",
      "--config-path=.",
      "--only=plugin",
      "--reporter=json",
      "--max-diagnostics=none",
      ...(paths.length ? paths : ["."]),
    ],
    { cwd: root },
  );
  if (!result.stdout.length) {
    throw new Error(result.stderr.toString() || "Biome produced no diagnostic report.");
  }
  const report = JSON.parse(result.stdout.toString()) as Report;
  if (report.summary.diagnosticsNotPrinted) {
    throw new Error("Biome did not return every diagnostic.");
  }
  const error = report.diagnostics.find(
    (diagnostic) => diagnostic.severity === "error" && diagnostic.category !== "plugin",
  );
  if (error) {
    throw new Error(`${error.location?.path ?? "Biome"}: ${error.message}`);
  }
  const files = new Map<string, Position[]>();
  let count = 0;
  for (const { category, message, location } of report.diagnostics) {
    if (
      category !== "plugin" ||
      !message.startsWith("Statement spacing: ") ||
      !location?.path ||
      !location.start
    ) {
      continue;
    }
    const path = resolve(root, location.path);
    const positions = files.get(path) ?? [];
    positions.push(location.start);
    files.set(path, positions);
    count++;
  }
  for (const [path, positions] of files) {
    applyBlankLines(path, positions);
  }
  return count;
}

if (import.meta.main) {
  const count = fixStatementSpacing(Bun.argv.slice(2));
  console.log(`Added ${count} blank lines.`);
}
