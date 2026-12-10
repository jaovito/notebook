import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fixStatementSpacing } from "./fix-statement-spacing";

const root = resolve(import.meta.dir, "../..");
const diagnostic = "Separate a block-callback declaration";

function lint(source: string) {
  const directory = mkdtempSync(join(tmpdir(), "notebook-padding-"));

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

const setup = [
  "const app = initialize();",
  "",
  "app.onError((error) => { handle(error); });",
  "",
  "const { settings } = app;",
  "",
  "let listener: Listener | undefined;",
  "let deadline: number | undefined;",
  "start(",
  "  settings,",
  ");",
  "",
  "if (settings) {",
  "  attach(settings);",
  "}",
  "",
  "dispatch();",
  "listener = new Listener({",
  "  settings,",
  "});",
  "",
  "listener.start();",
  "const operation =",
  "  settings.action ??",
  '  "other";',
  "",
  "const method = settings.method;",
  "let status = 500;",
  "",
  "try {",
  "  status = readStatus();",
  "",
  "  const headers = new Headers();",
  '  headers.set("X-Method", method);',
  "",
  "  return new Response(null, {",
  "    headers,",
  "    status,",
  "  });",
  "} finally {",
  "  report(operation);",
  "}",
];

test("fixes each missing stage boundary from application startup and request handling", () => {
  const directory = mkdtempSync(join(tmpdir(), "notebook-stage-fix-"));

  try {
    const path = join(directory, "stages.ts");
    const fixture = ["export function run() {", ...setup, "}"];
    writeFileSync(path, fixture.filter(Boolean).join("\n"));
    expect(fixStatementSpacing([path])).toBe(10);
    expect(readFileSync(path, "utf8")).toBe(fixture.join("\n"));
    expect(fixStatementSpacing([path])).toBe(0);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("leaves short related setup, guard clauses and concise callbacks together", () => {
  const source = [
    "export function run(rows: number[]) {",
    "  const points = rows.map((row) => row * 2);",
    "  const count = points.length;",
    "  let size = count;",
    "  if (!size) { return 0; }",
    "  update(size);",
    "  size = count + 1;",
    "  return size;",
    "}",
  ];
  expect(lint(source.join("\n")).output).not.toContain("Statement spacing:");
});

test("keeps attached comments, Unicode, tabs and CRLF intact when applying spacing", () => {
  const directory = mkdtempSync(join(tmpdir(), "notebook-stage-comments-"));

  try {
    const path = join(directory, "comments.ts");
    const source = [
      '\uFEFF  const name = "🔥"; register(() => { publish(name); });',
      "/** Set up the next stage. */",
      "// Keep both comments with the declaration.",
      "\tconst result = name;",
      "export { result };",
      "",
    ];
    writeFileSync(path, source.join("\r\n"));
    expect(fixStatementSpacing([path])).toBe(2);
    expect(readFileSync(path, "utf8")).toBe(
      [
        '\uFEFF  const name = "🔥";',
        "",
        "  register(() => { publish(name); });",
        "",
        ...source.slice(1),
      ].join("\r\n"),
    );
    expect(fixStatementSpacing([path])).toBe(0);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("line breaks inside a literal or comment do not make a declaration stage multiline", () => {
  const source = [
    "const template = `first",
    "second`;",
    'const label = "start" /* compare',
    "  both lines */ + template;",
    "const ordinary = label;",
    "export { ordinary };",
  ];
  expect(lint(source.join("\n")).output).not.toContain("Statement spacing:");
});
