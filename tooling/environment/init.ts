import { randomBytes } from "node:crypto";
import { link, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

export async function initializeEnvironment(directory: string) {
  const output = join(directory, ".env");
  if (await Bun.file(output).exists()) {
    return false;
  }
  const temporary = await mkdtemp(join(directory, ".env.staging-"));

  try {
    const names = [
      "NOTEBOOK_DB_ADMIN_PASSWORD",
      "NOTEBOOK_APP_PASSWORD",
      "LOCAL_SEED_PASSWORD",
    ];

    const content = names
      .map((name) => `${name}=${randomBytes(32).toString("hex")}\n`)
      .join("");

    const path = join(temporary, "env");
    await writeFile(path, content, { mode: 0o600 });
    try {
      await link(path, output);
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === "EEXIST") {
        return false;
      }
      throw error;
    }
    return true;
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  const created = await initializeEnvironment(process.cwd());
  console.log(
    created ? "Created .env with private local credentials." : "Using the existing .env.",
  );
}
