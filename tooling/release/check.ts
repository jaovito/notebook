export function pinnedImage(reference: string) {
  return /^(?:[^\s@]+@)?sha256:[0-9a-f]{64}$/.test(reference);
}

if (import.meta.main) {
  for (const name of ["NOTEBOOK_API_IMAGE", "NOTEBOOK_WEB_IMAGE"]) {
    if (!pinnedImage(Bun.env[name] ?? "")) {
      throw new Error(`Set ${name} to an immutable image digest.`);
    }
  }
  const args = ["docker", "compose", "-f", "compose.release.yaml", "config", "--quiet"];
  const child = Bun.spawn(args, { stdout: "ignore", stderr: "inherit" });
  process.exitCode = await child.exited;
}
