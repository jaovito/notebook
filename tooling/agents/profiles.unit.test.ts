import { describe, expect, test } from "bun:test";
import { readdir } from "node:fs/promises";

const directory = new URL("../../.codex/agents/", import.meta.url);
const roles = ["qa_engineer", "security_engineer", "staff_backend", "staff_frontend"];

describe("project agents", () => {
  test("registers the four assigned roles", async () => {
    const files = await readdir(directory);
    const profiles = files.filter((file) => file.endsWith(".toml")).sort();

    expect(profiles).toEqual(roles.map((role) => `${role}.toml`));
  });

  test.each(roles)("%s defines its remit and inherits runtime settings", async (name) => {
    const file = Bun.file(new URL(`${name}.toml`, directory));
    const profile = Bun.TOML.parse(await file.text());

    expect(profile).toEqual({
      name,
      description: expect.stringMatching(/\S/),
      developer_instructions: expect.stringMatching(/\S/),
    });
  });
});
