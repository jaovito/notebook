import { expect, test } from "bun:test";
import { verifyMigrationHistory } from "./migrate";

const first = { version: "0001_identity.sql", checksum: "1" };
const second = { version: "0002_documents.sql", checksum: "2" };
const third = { version: "0003_assets.sql", checksum: "3" };

test("only a matching applied prefix can be extended", () => {
  expect(() => verifyMigrationHistory([first, second], [first])).not.toThrow();
  expect(() => verifyMigrationHistory([first], [first, second])).toThrow();
  expect(() => verifyMigrationHistory([first, second, third], [first, third])).toThrow();
  expect(() => verifyMigrationHistory([first, second], [second, first])).toThrow();
  expect(() =>
    verifyMigrationHistory([{ ...first, checksum: "new" }], [first]),
  ).toThrow();
});
