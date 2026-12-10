import { open } from "node:fs/promises";
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import {
  normalizeLogin,
  permittedPassword,
  type ServerKeyring,
} from "@caderno/backend/identity";
import type { SQL } from "bun";
import { z } from "zod";
import { loadKeyring } from "../src/identity/config";
import { enrollment, hashOptions, insertCodes } from "../src/identity/factors";
import { migrationUrl, withDatabase } from "./connection";

type Secrets = { totpUri: string; recoveryCodes: string[] };
const credentials = z.strictObject({
  login: z.string().email().max(254),
  password: z.string().refine(permittedPassword),
});

export async function provisionOwner(
  db: SQL,
  keys: ServerKeyring,
  input: unknown,
  save: (secrets: Secrets) => Promise<void>,
) {
  const parsed = credentials.safeParse(input);
  if (!parsed.success) {
    throw new Error("Use a valid email and a strong password of 15–128 characters.");
  }
  const login = normalizeLogin(parsed.data.login);
  const hash = await Bun.password.hash(parsed.data.password, hashOptions);

  return db.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(106759,2)`;
    const [existing] = await tx<
      { login_key: string }[]
    >`SELECT login_key FROM identity.owner_login`;
    if (existing) {
      if (existing.login_key !== login) {
        throw new Error("An owner has already been provisioned.");
      }
      return "existing" as const;
    }

    const id = crypto.randomUUID();
    const bundle = enrollment(keys, id, login, 1);
    const inserted =
      await tx`INSERT INTO identity.accounts(id,login_key) VALUES (${id},${login}) ON CONFLICT DO NOTHING RETURNING id`;
    if (!inserted.length) {
      throw new Error("Choose an owner login distinct from existing fixtures.");
    }
    await tx`INSERT INTO identity.credentials(owner_id,password_phc) VALUES (${id},${hash})`;
    await tx`INSERT INTO identity.owner_security(owner_id,factor_envelope) VALUES (${id},${JSON.stringify(bundle.factor)}::text::jsonb)`;
    await insertCodes(tx, id, bundle);
    await tx`INSERT INTO identity.audit_events(action,subject,outcome) VALUES ('provision',${id},'created')`;
    await save({
      totpUri: bundle.uri,
      recoveryCodes: bundle.codes.map((row) => row.display),
    });
    return "created" as const;
  });
}

async function readCredentials() {
  if (!process.stdin.isTTY) {
    return JSON.parse(await Bun.stdin.text());
  }
  let hidden = false;
  const output = new Writable({
    write(chunk, _encoding, done) {
      if (!hidden) {
        process.stderr.write(chunk);
      }

      done();
    },
  });

  const terminal = createInterface({ input: process.stdin, output, terminal: true });

  try {
    const login = await terminal.question("Owner email: ");
    process.stderr.write("Owner password (hidden): ");
    hidden = true;
    const password = await terminal.question("");
    return { login, password };
  } finally {
    terminal.close();
    process.stderr.write("\n");
  }
}

if (import.meta.main) {
  const keys = await loadKeyring(Bun.env);
  if (!keys) {
    throw new Error("Set NOTEBOOK_KEYRING_FILE before provisioning the owner.");
  }
  const output = process.env.NOTEBOOK_ENROLLMENT_FILE;
  if (!output && !process.stdout.isTTY) {
    throw new Error(
      "Choose a new private NOTEBOOK_ENROLLMENT_FILE or use an interactive terminal.",
    );
  }
  const input = await readCredentials();
  const status = await withDatabase(migrationUrl(), (db) =>
    provisionOwner(db, keys, input, async (secrets) => {
      const text = `${JSON.stringify(secrets, null, 2)}\n`;
      if (output) {
        const file = await open(output, "wx", 0o600);

        try {
          await file.writeFile(text);
          await file.sync();
        } finally {
          await file.close();
        }
      } else {
        process.stdout.write(text);
      }
    }),
  );
  process.stderr.write(`Owner ${status}.\n`);
}
