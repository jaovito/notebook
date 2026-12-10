import type { SQL } from "bun";
import type { Envelope, ServerKeyring } from "../../../../identity/public";
import type {
  FinalizeResult,
  PdfAssetRepository,
  UploadState,
} from "../../../application/ports/repositories/pdf-asset.repository";
import { guardTimeline } from "./timeline.repository";

export async function lockAsset(tx: SQL, ownerId: string, id: string) {
  await tx`SELECT pg_advisory_xact_lock(hashtextextended(${ownerId}::uuid::text || '/' || ${id}::uuid::text, 7))`;
}

export class PostgresPdfAssetRepository implements PdfAssetRepository {
  constructor(
    private readonly database: SQL,
    private readonly keys: ServerKeyring,
  ) {}

  private async state(
    tx: SQL,
    owner: string,
    id: string,
    digest: string,
    bytes: number,
  ): Promise<UploadState> {
    const [row] = await tx<
      { digest: string; bytes: number; state: "pending" | "uploaded" | "finalized" }[]
    >`
      SELECT digest,byte_length AS bytes,'finalized' AS state FROM assets.pdfs WHERE owner_id=${owner} AND asset_id=${id}
      UNION ALL SELECT expected_digest AS digest,expected_bytes AS bytes,CASE WHEN envelope IS NULL THEN 'pending' ELSE 'uploaded' END AS state
      FROM assets.uploads WHERE owner_id=${owner} AND asset_id=${id} AND expires_at>clock_timestamp()
      LIMIT 1
    `;
    if (!row) {
      return "missing";
    }
    return row.digest === digest && row.bytes === bytes ? row.state : "conflict";
  }

  async begin(
    owner: string,
    id: string,
    digest: string,
    bytes: number,
    timeline?: string,
  ): Promise<Exclude<UploadState, "missing">> {
    return this.database.begin(async (tx) => {
      if (timeline) {
        await guardTimeline(tx, timeline);
      }
      await lockAsset(tx, owner, id);
      const state = await this.state(tx, owner, id, digest, bytes);
      if (state !== "missing") {
        return state;
      }
      await tx`DELETE FROM assets.uploads WHERE owner_id=${owner} AND asset_id=${id} AND expires_at<=clock_timestamp()`;
      await tx`INSERT INTO assets.uploads(owner_id,asset_id,expected_digest,expected_bytes) VALUES(${owner},${id},${digest},${bytes})`;
      return "pending";
    });
  }

  uploadState(owner: string, id: string, digest: string, byteLength: number) {
    return this.state(this.database, owner, id, digest, byteLength);
  }

  async saveUpload(
    owner: string,
    id: string,
    bytes: Uint8Array<ArrayBuffer>,
    digest: string,
    pages: number,
    timeline?: string,
  ): Promise<UploadState> {
    const envelope = this.keys.encrypt(bytes, {
      ownerId: owner,
      objectId: id,
      revision: 1,
      purpose: "asset",
    });
    return this.database.begin(async (tx) => {
      if (timeline) {
        await guardTimeline(tx, timeline);
      }
      await lockAsset(tx, owner, id);
      const current = await this.state(tx, owner, id, digest, bytes.byteLength);
      if (current !== "pending") {
        return current;
      }
      const saved =
        await tx`UPDATE assets.uploads SET envelope=${JSON.stringify(envelope)}::text::jsonb,page_count=${pages}
        WHERE owner_id=${owner} AND asset_id=${id} AND expected_bytes=${bytes.byteLength} AND expires_at>clock_timestamp() RETURNING asset_id`;
      return saved.length ? "uploaded" : "conflict";
    });
  }

  async finalize(owner: string, id: string, timeline?: string): Promise<FinalizeResult> {
    return this.database.begin(async (tx) => {
      if (timeline) {
        await guardTimeline(tx, timeline);
      }
      await lockAsset(tx, owner, id);
      const committed =
        await tx`SELECT 1 FROM assets.pdfs WHERE owner_id=${owner} AND asset_id=${id}`;
      if (committed.length) {
        return "duplicate";
      }
      const [upload] = await tx<
        { ready: boolean }[]
      >`SELECT envelope IS NOT NULL AS ready FROM assets.uploads WHERE owner_id=${owner} AND asset_id=${id} AND expires_at>clock_timestamp() FOR UPDATE`;
      if (!upload) {
        return "missing";
      }
      if (!upload.ready) {
        return "incomplete";
      }
      await tx`INSERT INTO assets.pdfs(owner_id,asset_id,digest,byte_length,page_count,envelope)
        SELECT owner_id,asset_id,expected_digest,expected_bytes,page_count,envelope FROM assets.uploads WHERE owner_id=${owner} AND asset_id=${id}`;
      await tx`DELETE FROM assets.uploads WHERE owner_id=${owner} AND asset_id=${id}`;
      return "stored";
    });
  }

  async collectExpired() {
    await this.database`SELECT assets.collect_expired()`;
  }

  async get(ownerId: string, id: string): Promise<Uint8Array<ArrayBuffer> | null> {
    const [row] = await this.database<{ envelope: Envelope }[]>`
      SELECT envelope FROM assets.pdfs WHERE owner_id=${ownerId} AND asset_id=${id}
    `;
    return row
      ? Uint8Array.from(
          this.keys.decrypt(row.envelope, {
            ownerId,
            objectId: id,
            revision: 1,
            purpose: "asset",
          }),
        )
      : null;
  }
}
