import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";

const apiWorkspace = "apps/api/";
const apiSource = `${apiWorkspace}src/`;
const kebabCase = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;

const coreRoles = new Map([
  ["application/use-cases", "use-case"],
  ["application/services", "service"],
  ["application/dtos", "dto"],
  ["application/ports", "port"],
  ["application/ports/repositories", "repository"],
  ["domain/entities", "entity"],
  ["domain/value-objects", "value-object"],
  ["domain/policies", "policy"],
  ["domain/services", "service"],
  ["domain/errors", "error"],
]);

const capabilityRoles = new Set([
  "adapter",
  "codec",
  "mapper",
  "renderer",
  "limiter",
  "settings",
]);

const presentationRoles = new Map([
  [
    "presentation/http",
    new Set(["routes", "router", "middleware", "cookies", "context"]),
  ],
  ["presentation/mcp", new Set(["server", "tools", "resource", "auth", "result"])],
]);

const presentationRoleNames = new Set(
  [...presentationRoles.values()].flatMap((roles) => [...roles]),
);

const sourceDirectories = new Set(["composition", "config", "modules", "runtime"]);

const jobRoles = new Set(["job", "worker"]);
const coreRoleNames = new Set([
  ...coreRoles.values(),
  "usecase",
  "usecases",
  "use-cases",
  "services",
  "dtos",
  "ports",
  "repositories",
  "entities",
  "valueobject",
  "valueobjects",
  "value-objects",
  "policies",
  "errors",
]);

const protectedDirectories = new Set([
  ...coreRoleNames,
  "modules",
  "domain",
  "application",
  "infrastructure",
  "presentation",
  "http",
  "mcp",
  "adapters",
]);

function protectedDirectory(name: string) {
  return protectedDirectories.has(name.toLowerCase().replaceAll("_", "-"));
}

function nonModuleViolation(directories: string[], filename: string) {
  const stem = filename.split(".")[0] ?? "";
  const slug = stem
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .replaceAll("_", "-")
    .toLowerCase();

  const parts = filename.toLowerCase().split(".").slice(1, -1);
  const rolesInName = parts.some(
    (part) =>
      coreRoleNames.has(part) ||
      capabilityRoles.has(part) ||
      jobRoles.has(part) ||
      presentationRoleNames.has(part),
  );

  const coreSuffix = [...coreRoleNames].some(
    (role) => slug === role || slug.endsWith(`-${role}`),
  );

  if (directories.some(protectedDirectory) || rolesInName || coreSuffix) {
    return "Place files with a module role under apps/api/src/modules/<context> in the directory for that role.";
  }
}

function moduleName(name: string | undefined) {
  return Boolean(name && kebabCase.test(name) && !protectedDirectory(name));
}

function fileRole(source: string) {
  const [name, role, extension, ...rest] = source.split(".");
  if (name && kebabCase.test(name) && extension === "ts" && rest.length === 0) {
    return role;
  }
}

function infrastructureViolation(directories: string[], role: string | undefined) {
  const [, capability, technology] = directories;
  if (capability === "repositories") {
    if (directories.length !== 3 || !moduleName(technology) || role !== "repository") {
      return "Place repository implementations in infrastructure/repositories/<technology>/<kebab-case-name>.repository.ts.";
    }
    return;
  }

  if (directories.length !== 2 || !moduleName(capability)) {
    return "Group infrastructure adapters by capability under infrastructure/<capability>.";
  }

  if (
    !role ||
    !(capabilityRoles.has(role) || (capability === "jobs" && jobRoles.has(role)))
  ) {
    return "Use a kebab-case capability filename with an infrastructure role such as .adapter.ts or .codec.ts. Place .worker.ts and .job.ts files in infrastructure/jobs.";
  }
}

function moduleViolation(directories: string[], filename: string) {
  // Apply the subject's directory and filename rules to its co-located unit test.
  const source = filename.replace(/\.unit\.test\.ts$/, ".ts");
  if (directories.length === 0) {
    if (source !== "public.ts" && source !== "composition.ts") {
      return "Only public.ts and composition.ts belong at a module root. Place the file in its role directory.";
    }
    return;
  }

  const directory = directories.join("/");
  const expectedRole = coreRoles.get(directory);
  const role = fileRole(source);
  if (expectedRole) {
    if (role !== expectedRole) {
      return `Use <kebab-case-name>.${expectedRole}.ts in ${directory}. Co-locate unit tests as *.${expectedRole}.unit.test.ts.`;
    }
    return;
  }

  if (directories[0] === "presentation") {
    const roles = presentationRoles.get(directory);
    if (!roles) {
      return "Place input adapters in presentation/http or presentation/mcp inside their owning module.";
    }
    if (!role || !roles.has(role)) {
      return `Use <kebab-case-name>.<role>.ts in ${directory}. Allowed roles: ${[...roles].join(", ")}.`;
    }
    return;
  }

  if (directories[0] === "infrastructure") {
    return infrastructureViolation(directories, role);
  }

  return "Place the file in a recognized application, domain, infrastructure or presentation role directory inside its owning API module.";
}

export function apiLayoutViolation(file: string): string | undefined {
  if (!file.startsWith(apiWorkspace)) {
    return;
  }

  if (!file.startsWith(apiSource)) {
    const parts = file.slice(apiWorkspace.length).split("/");
    const filename = parts.pop() ?? "";
    if (parts[0] === "tests" || parts[0] === "db") {
      return;
    }
    return nonModuleViolation(parts, filename);
  }

  const parts = file.slice(apiSource.length).split("/");
  const filename = parts.pop() ?? "";
  if (parts[0] !== "modules") {
    if (parts[0] && !sourceDirectories.has(parts[0])) {
      return "Place context files under apps/api/src/modules/<context>. Only composition, config and runtime directories belong alongside modules.";
    }
    return nonModuleViolation(parts, filename);
  }

  const [, context, ...directories] = parts;
  if (!moduleName(context)) {
    return "Use modules/<kebab-case-context>/ for an API module.";
  }

  return moduleViolation(directories, filename);
}

interface SourceIndex {
  keys(): Iterable<string>;
  has(file: string): boolean;
}

const ignoredDirectories = new Set([
  "node_modules",
  "dist",
  "build",
  "generated",
  "out",
  "coverage",
  "playwright-report",
  "test-results",
  "secrets",
  "backups",
]);

function scanOutsideSource(root: string, errors: string[], directory = apiWorkspace) {
  for (const entry of readdirSync(join(root, directory), { withFileTypes: true })) {
    const file = `${directory}${entry.name}`;
    if (entry.name.startsWith(".") || ignoredDirectories.has(entry.name)) {
      continue;
    }
    if (directory === apiWorkspace && ["src", "db", "tests"].includes(entry.name)) {
      continue;
    }
    if (entry.isDirectory()) {
      scanOutsideSource(root, errors, `${file}/`);
      continue;
    }
    if (entry.isFile() && /\.(?:[jt]sx?|[cm][jt]s)$/.test(entry.name)) {
      const issue = apiLayoutViolation(file);
      if (issue) {
        errors.push(`${file}: ${issue}`);
      }
    }
  }
}

function checkUnscannedContextDirectories(root: string, sources: SourceIndex) {
  const sourceRoot = join(root, apiSource);
  if (!existsSync(sourceRoot)) {
    return [];
  }
  const errors: string[] = [];
  const files = new Bun.Glob("**/*");
  for (const directory of readdirSync(sourceRoot, { withFileTypes: true })) {
    if (!directory.isDirectory() || sourceDirectories.has(directory.name)) {
      continue;
    }
    // A context containing only fixtures has no JavaScript or TypeScript in the source graph.
    const cwd = join(sourceRoot, directory.name);
    const first = files.scanSync({ cwd, onlyFiles: true }).next().value;
    if (first) {
      const path = `${apiSource}${directory.name}/${first}`;
      if (!sources.has(path)) {
        errors.push(`${path}: ${apiLayoutViolation(path)}`);
      }
    }
  }
  return errors;
}

export function checkAdditionalApiLayout(
  root: string,
  sourceFiles: SourceIndex,
): string[] {
  const errors = checkUnscannedContextDirectories(root, sourceFiles);
  for (const file of sourceFiles.keys()) {
    if (file.startsWith(`${apiSource}modules/`) && file.endsWith(".unit.test.ts")) {
      const subject = file.replace(/\.unit\.test\.ts$/, ".ts");
      if (!sourceFiles.has(subject)) {
        errors.push(
          `${file}: Co-locate this module unit test with its implementation at ${subject}.`,
        );
      }
    }
  }

  if (existsSync(join(root, apiWorkspace))) {
    scanOutsideSource(root, errors);
  }
  return errors.sort();
}
