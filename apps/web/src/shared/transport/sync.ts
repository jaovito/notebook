import {
  changeFeed,
  committedRevision,
  documentRevision,
  mutationConflict,
  type SyncOperation,
  storedAsset,
  syncTimeline,
} from "@notebook/api-contracts/documents";
import { maximumPdfBytes } from "@notebook/document-model/render";
import type { SyncTransport } from "@shared/local-data";
import { api, check } from "./http";
import type { AccountSession } from "./identity";

export function syncTransport(
  session: AccountSession,
  signal?: AbortSignal,
): SyncTransport {
  const request = (path: string, init?: RequestInit) =>
    api(path, {
      ...init,
      signal: signal
        ? AbortSignal.any([signal, AbortSignal.timeout(30000)])
        : AbortSignal.timeout(30000),
    });

  let timeline: string | undefined;
  const guard = () => {
    if (!timeline) {
      throw new Error("Read the server history before synchronizing.");
    }
    return { "X-Sync-Timeline": timeline };
  };

  const headers = { "X-CSRF-Token": session.csrfToken };
  return {
    async connect() {
      const result = syncTimeline.parse(
        await (await check(await request("sync/timeline"))).json(),
      );
      if (result.ownerId !== session.ownerId) {
        throw new Error("The signed-in account changed. Sign in again before syncing.");
      }
      timeline = result.timeline;
      return result.timeline;
    },
    async base(id, at) {
      const response = await request(
        `sync/bases/${encodeURIComponent(id)}?revision=${at}`,
        { headers: guard() },
      );
      if (response.status === 404) {
        return null;
      }
      return documentRevision.parse(await (await check(response)).json());
    },
    async write(operationId, expectedRevision, document) {
      const response = await request("sync/operations", {
        method: "POST",
        headers: { ...headers, ...guard(), "Content-Type": "application/json" },
        body: JSON.stringify({
          operationId,
          expectedRevision,
          document,
        } satisfies SyncOperation),
      });
      if (response.status === 409) {
        const result = mutationConflict.parse(await response.json());
        if ("error" in result || !result.document) {
          throw new Error(
            "The remote revision is missing. Your local copy is preserved.",
          );
        }
        return { conflict: result };
      }
      await check(response);
      return committedRevision.parse(await response.json());
    },
    async read(after: string) {
      const response = await check(
        await request(`sync/changes?after=${encodeURIComponent(after)}`, {
          headers: guard(),
        }),
      );

      return changeFeed.parse(await response.json());
    },
    async upload(id, bytes) {
      const response = await check(
        await request(`assets/${encodeURIComponent(id)}`, {
          method: "PUT",
          headers: { ...headers, ...guard(), "Content-Type": "application/pdf" },
          body: bytes,
        }),
      );
      if (storedAsset.parse(await response.json()).id !== id) {
        throw new Error("Unexpected PDF upload response.");
      }
    },
    async download(id) {
      const response = await check(
        await request(`assets/${encodeURIComponent(id)}`, { headers: guard() }),
      );
      if (Number(response.headers.get("Content-Length")) > maximumPdfBytes) {
        throw new Error("PDF exceeds 50 MiB.");
      }
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (bytes.length > maximumPdfBytes) {
        throw new Error("PDF exceeds 50 MiB.");
      }
      return bytes;
    },
  };
}
