import { readFile } from "node:fs/promises";
import { migrationUrl } from "../connection";
import { createBackup, restoreBackup } from "./archive";
import { smallOutput } from "./process";

function required(name: string) {
  const value = Bun.env[name];
  if (!value) {
    throw new Error(`Set ${name}.`);
  }
  return value;
}

export async function backupCommand(action: string | undefined) {
  const options = {
    url: new URL(migrationUrl()),
    compose: Bun.env.NOTEBOOK_PG_TOOLS !== "host",
    signer: required("NOTEBOOK_BACKUP_SIGNER"),
  };
  if (action === "create") {
    const getKeys = async () => {
      if (Bun.env.NOTEBOOK_KEYRING_FILE) {
        return readFile(Bun.env.NOTEBOOK_KEYRING_FILE, "utf8");
      }
      if (!options.compose) {
        throw new Error("Set NOTEBOOK_KEYRING_FILE for host mode.");
      }
      return smallOutput(
        {
          program: "docker",
          args: ["compose", "exec", "-T", "api", "cat", "/home/bun/.notebook/keys.json"],
        },
        1024 * 1024,
      );
    };
    return createBackup({
      ...options,
      getKeys,
      dataRoot: required("NOTEBOOK_BACKUP_DATA_DIR"),
      keyRoot: required("NOTEBOOK_BACKUP_KEY_DIR"),
      dataRecipient: required("NOTEBOOK_BACKUP_DATA_RECIPIENT"),
      keyRecipient: required("NOTEBOOK_BACKUP_KEY_RECIPIENT"),
    });
  }
  if (action === "restore") {
    return restoreBackup({
      ...options,
      archivePath: required("NOTEBOOK_BACKUP_ARCHIVE"),
      packetPath: required("NOTEBOOK_BACKUP_PACKET"),
      outputRoot: required("NOTEBOOK_RESTORE_DIR"),
    });
  }
  throw new Error("Choose create or restore.");
}

if (import.meta.main) {
  console.log(JSON.stringify(await backupCommand(Bun.argv[2])));
}
