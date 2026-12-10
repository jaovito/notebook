import { expect, test } from "bun:test";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initializeEnvironment } from "./init";

test("concurrent initialization creates one private set of distinct credentials and preserves it", async () => {
  const directory = await mkdtemp(join(tmpdir(), "notebook-env-test-"));

  try {
    const results = await Promise.all([
      initializeEnvironment(directory),
      initializeEnvironment(directory),
    ]);
    expect(results.sort()).toEqual([false, true]);
    const path = join(directory, ".env");
    const contents = await readFile(path, "utf8");
    const fields = contents
      .trimEnd()
      .split("\n")
      .map((line) => line.split("="));
    expect(fields.map(([name]) => name)).toEqual([
      "NOTEBOOK_DB_ADMIN_PASSWORD",
      "NOTEBOOK_APP_PASSWORD",
      "LOCAL_SEED_PASSWORD",
    ]);
    expect(new Set(fields.map(([, value]) => value)).size).toBe(3);
    for (const [, value] of fields) {
      expect(value).toMatch(/^[a-f\d]{64}$/);
    }
    expect((await stat(path)).mode & 0o777).toBe(0o600);
    expect(await initializeEnvironment(directory)).toBe(false);
    expect(await readFile(path, "utf8")).toBe(contents);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
