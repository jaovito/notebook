import { join } from "node:path";

interface Manifest {
  name: string;
  dependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
}

interface SharedPackage {
  manifestPath: string;
  dependencies: string[];
  consumers: Set<string>;
}

export async function checkSharedPackages(root: string): Promise<string[]> {
  const packages = new Map<string, SharedPackage>();
  const apps = new Map<string, string[]>();
  const errors: string[] = [];
  const manifests = new Bun.Glob("{apps,packages}/*/package.json");

  for (const manifestPath of manifests.scanSync({ cwd: root })) {
    const manifest: Manifest = await Bun.file(join(root, manifestPath)).json();
    const expectedName = `@notebook/${manifestPath.split("/")[1]}`;
    if (manifest.name !== expectedName) {
      errors.push(`${manifestPath}: Name this workspace ${expectedName}.`);
    }

    const dependencies = Object.keys({
      ...manifest.dependencies,
      ...manifest.optionalDependencies,
      ...manifest.peerDependencies,
    });

    if (manifestPath.startsWith("apps/")) {
      apps.set(manifest.name, dependencies);
    } else {
      packages.set(manifest.name, { manifestPath, dependencies, consumers: new Set() });
    }
  }

  function visit(app: string, name: string) {
    const dependency = packages.get(name);
    if (!dependency || dependency.consumers.has(app)) {
      return;
    }
    dependency.consumers.add(app);
    for (const child of dependency.dependencies) {
      visit(app, child);
    }
  }

  for (const [app, dependencies] of apps) {
    for (const name of dependencies) {
      visit(app, name);
    }
  }

  for (const { manifestPath, consumers } of packages.values()) {
    if (consumers.size < 2) {
      const usedBy = [...consumers].join(", ") || "none";
      errors.push(
        `${manifestPath}: Shared packages require at least two production app consumers. Current consumers: ${usedBy}.`,
      );
    }
  }
  return errors.sort();
}
