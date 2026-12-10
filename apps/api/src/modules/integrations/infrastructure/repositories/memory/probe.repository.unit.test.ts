import { expect, test } from "bun:test";
import { memoryProbe } from "./probe.repository";

test("an operation key retains the original result and cannot change meaning", async () => {
  const repository = memoryProbe();
  const operation = { operationId: "first", baseRevision: 1, shape: "square" } as const;

  const first = await repository.apply(operation);
  expect(await repository.read()).toEqual({ shape: "square", revision: 2 });
  expect(await repository.apply(operation)).toEqual(first);
  expect(await repository.apply({ ...operation, shape: "circle" })).toEqual({
    outcome: "key-reused",
  });
  expect(await repository.apply({ ...operation, operationId: "second" })).toEqual({
    outcome: "conflict",
    revision: 2,
  });
});
