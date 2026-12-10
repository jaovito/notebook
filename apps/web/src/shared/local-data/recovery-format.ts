import { z } from "zod";
import type { Envelope } from "./crypto";
import { db } from "./tables";

const magic = new TextEncoder().encode("NOTEBOOK-VAULT\n");
const headerSize = magic.length + 4;
const maxManifestBytes = 4 * 1024 * 1024;
export const archiveLimit = 128 * 1024 * 1024;

const byte = z.number().int().min(0).max(255);
const row = z.strictObject({
  table: z.enum(["key", "documents", "assets", "pending", "remotes"]),
  id: z.uuid(),
  revision: z.number().int().positive().safe().optional(),
  documentId: z.uuid().optional(),
  expectedRevision: z.number().int().nonnegative().safe().optional(),
  nonce: z.array(byte).length(12),
  length: z.number().int().min(16).max(archiveLimit),
});

const manifest = z.strictObject({
  version: z.literal(1),
  vaultVersion: z.literal(1),
  vaultId: z.uuid(),
  salt: z.array(byte).length(16),
  entries: z.array(row).min(1).max(20000),
});
type Descriptor = z.infer<typeof row>;

export async function captureVaultArchive() {
  const entries: Descriptor[] = [];
  const chunks: ArrayBuffer[] = [];
  const uploaded: string[] = [];
  let total = headerSize;
  function append(metadata: Omit<Descriptor, "nonce" | "length">, envelope: Envelope) {
    const length = envelope.ciphertext.byteLength;
    total += length;
    if (total > archiveLimit || entries.length >= 20000) {
      throw new Error("The vault exceeds the 128 MiB or 20,000 record archive limit.");
    }
    entries.push({ ...metadata, length, nonce: Array.from(envelope.nonce) });
    chunks.push(envelope.ciphertext);
  }
  const header = await db.transaction("r", db.tables, async () => {
    const current = await db.header.get("local");
    if (!current) {
      throw new Error("No local vault is available.");
    }
    append({ table: "key", id: current.vaultId }, current.wrapped);
    await db.assets.each((asset) => {
      append({ table: "assets", id: asset.id }, asset.payload);
      if (asset.uploaded) {
        uploaded.push(asset.id);
      }
    });
    await db.documents.each((item) =>
      append({ table: "documents", id: item.id, revision: item.revision }, item.envelope),
    );
    await db.pending.each((item) =>
      append(
        {
          table: "pending",
          id: item.id,
          revision: item.revision,
          documentId: item.documentId,
          expectedRevision: item.expectedRevision,
        },
        item.envelope,
      ),
    );
    await db.remotes.each((item) =>
      append({ table: "remotes", id: item.id, revision: item.revision }, item.envelope),
    );
    return current;
  });

  const metadata = new TextEncoder().encode(
    JSON.stringify({
      version: 1,
      vaultVersion: header.version,
      vaultId: header.vaultId,
      salt: Array.from(header.salt),
      entries,
    }),
  );
  if (
    metadata.byteLength > maxManifestBytes ||
    total + metadata.byteLength > archiveLimit
  ) {
    throw new Error("The recovery archive exceeds its size limit.");
  }
  const prefix = new Uint8Array(headerSize);
  prefix.set(magic);
  new DataView(prefix.buffer).setUint32(magic.length, metadata.byteLength);
  const archive = new Blob([prefix, metadata, ...chunks], {
    type: "application/octet-stream",
  });
  return { archive, header, uploaded };
}

export async function exportRecoveryArchive(): Promise<Blob> {
  return (await captureVaultArchive()).archive;
}

export async function readArchive(file: Blob) {
  if (file.size < headerSize || file.size > archiveLimit) {
    throw new Error("Choose a Notebook archive of up to 128 MiB.");
  }
  const prefix = new Uint8Array(await file.slice(0, headerSize).arrayBuffer());
  if (!magic.every((b, i) => prefix[i] === b)) {
    throw new Error("This file is not a Notebook recovery archive.");
  }
  const length = new DataView(prefix.buffer).getUint32(magic.length);
  if (length > maxManifestBytes || length + headerSize > file.size) {
    throw new Error("The recovery manifest is invalid.");
  }
  let start = headerSize + length;
  const raw: unknown = JSON.parse(await file.slice(headerSize, start).text());
  const parsed = manifest.safeParse(raw);
  if (!parsed.success) {
    throw new Error("This recovery archive has a damaged or unsupported format.");
  }
  const { vaultId, salt, entries } = parsed.data;
  const seen = new Set<string>();

  const indexed = entries.map((entry) => {
    const key = `${entry.table}/${entry.id}`;
    if (seen.has(key)) {
      throw new Error("The recovery archive has duplicate records.");
    }
    seen.add(key);
    const payload = file.slice(start, start + entry.length);
    start += entry.length;
    return {
      ...entry,
      read: async (): Promise<Envelope> => ({
        nonce: Uint8Array.from(entry.nonce),
        ciphertext: await payload.arrayBuffer(),
      }),
    };
  });
  if (start !== file.size) {
    throw new Error("The recovery archive is incomplete.");
  }
  const [key, ...records] = indexed;
  if (
    key?.table !== "key" ||
    key.id !== vaultId ||
    key.length !== 48 ||
    records.some((entry) => entry.table === "key")
  ) {
    throw new Error("The wrapped vault key is invalid.");
  }
  return {
    header: {
      id: "local" as const,
      version: 1 as const,
      vaultId,
      salt: Uint8Array.from(salt),
      wrapped: await key.read(),
    },
    records,
  };
}
export type ArchivedRow = Awaited<ReturnType<typeof readArchive>>["records"][number];
