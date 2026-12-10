import { realpathSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve } from "node:path";
import { apiLayoutViolation, checkAdditionalApiLayout } from "./api-layout";
import { boundaryViolation, permitsDatabaseQueries } from "./boundaries";
import { checkSharedPackages } from "./shared-packages";
import { inspectSource } from "./source";

function resolveTarget(specifier: string, file: string, root: string) {
  const request = specifier.split("?")[0] ?? specifier;

  let resolved: string;

  try {
    resolved = Bun.resolveSync(request, dirname(file));
  } catch {
    if (
      request.startsWith(".") ||
      request.startsWith("@notebook/") ||
      /^@(features|app|shared)\//.test(request)
    ) {
      throw new Error(
        `Unresolved project import '${specifier}'. Use a public entry point.`,
      );
    }
    // Type-only third-party packages can lack a runtime entry point.
    return "";
  }

  if (!isAbsolute(resolved)) {
    return "";
  }

  return relative(root, realpathSync(resolved));
}

function workspace(path: string) {
  return /^(apps|packages)\/[^/]+/.exec(path)?.[0];
}

function checkCycles(graph: Map<string, Set<string>>) {
  const finished = new Set<string>();
  const stack = new Set<string>();
  const errors: string[] = [];

  function visit(file: string) {
    if (finished.has(file)) {
      return;
    }
    if (stack.has(file)) {
      const path = [...stack];
      errors.push(
        `Import cycle: ${[...path.slice(path.indexOf(file)), file].join(" -> ")}`,
      );
      return;
    }

    stack.add(file);
    for (const target of graph.get(file) ?? []) {
      visit(target);
    }
    stack.delete(file);
    finished.add(file);
  }

  for (const file of graph.keys()) {
    visit(file);
  }

  return errors;
}

export async function checkArchitecture(directory: string) {
  const root = realpathSync(directory);
  const errors: string[] = [];
  const graph = new Map<string, Set<string>>();
  const glob = new Bun.Glob("{apps,packages}/*/src/**/*.{ts,tsx,js,jsx,mts,cts,mjs,cjs}");

  for (const file of glob.scanSync({ cwd: root })) {
    const absolutePath = resolve(root, file);
    const code = await Bun.file(absolutePath).text();
    const dependencies = new Set<string>();
    graph.set(file, dependencies);
    try {
      const source = inspectSource(file, code);
      errors.push(...apiSourceViolations(file, code, source));
      for (const { specifier, start } of source.imports) {
        const target = resolveTarget(specifier, absolutePath, root);
        const issue =
          boundaryViolation(file, target, specifier) ??
          workspaceViolation(file, target, specifier);
        if (issue) {
          const line = code.slice(0, start).split("\n").length;
          errors.push(`${file}:${line}: ${specifier}: ${issue}`);
        }
        if (workspace(target)) {
          dependencies.add(target);
        }
      }
    } catch (error) {
      errors.push(`${file}: ${String(error)}`);
    }
  }

  return [...errors, ...checkAdditionalApiLayout(root, graph), ...checkCycles(graph)];
}

function apiSourceViolations(
  file: string,
  code: string,
  source: ReturnType<typeof inspectSource>,
) {
  if (!file.startsWith("apps/api/src/")) {
    return [];
  }
  const location = (start: number) =>
    `${file}:${code.slice(0, start).split("\n").length}`;

  const errors = source.unsafeCalls.map(
    (start) =>
      `${location(start)}: Use parameterized SQL tagged templates in request-serving code. Direct .unsafe() calls are forbidden.`,
  );

  const layout = apiLayoutViolation(file);
  if (layout) {
    errors.push(`${file}: ${layout}`);
  }
  if (source.implementationInPort !== undefined) {
    errors.push(
      `${location(source.implementationInPort)}: Declare only TypeScript contracts in application/ports. Move the implementation to its owning layer.`,
    );
  }
  if (!permitsDatabaseQueries(file)) {
    for (const start of source.sqlStatements) {
      errors.push(
        `${location(start)}: Move database queries to a backend persistence adapter.`,
      );
    }
  }
  return errors;
}

function workspaceViolation(source: string, target: string, specifier: string) {
  if (
    target.startsWith("tooling/") ||
    target.startsWith("apps/api/db/") ||
    target.startsWith("tests/") ||
    target.startsWith("../")
  ) {
    return "Application code cannot import from tooling, tests, or outside the workspace.";
  }
  const targetWorkspace = workspace(target);
  if (!targetWorkspace || targetWorkspace === workspace(source)) {
    return;
  }
  if (source.startsWith("apps/") && targetWorkspace.startsWith("apps/")) {
    return "Share code between applications through a package.";
  }
  if (!specifier.startsWith("@notebook/")) {
    return "Import across workspaces through the package's exported name.";
  }
}

if (import.meta.main) {
  const root = process.cwd();
  const [imports, packages] = await Promise.all([
    checkArchitecture(root),
    checkSharedPackages(root),
  ]);

  const errors = [...imports, ...packages];
  if (errors.length > 0) {
    console.error(errors.join("\n"));
    process.exitCode = 1;
  }
}
