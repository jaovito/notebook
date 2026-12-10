import { documentSchema, type NotebookDocument } from "@caderno/document-model";
import {
  changedHistoryMessage,
  type RemoteVersion,
  type SyncTransport,
} from "@caderno/local-data";

export interface AccountSession {
  ownerId: string;
  csrfToken: string;
}
export function objectValue(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Invalid server response.");
  }
  return value as Record<string, unknown>;
}
export function stringValue(value: unknown) {
  if (typeof value !== "string" || !value) {
    throw new Error("Invalid server response.");
  }
  return value;
}
export function accountSession(value: unknown): AccountSession {
  const record = objectValue(value);
  return {
    ownerId: stringValue(record.ownerId),
    csrfToken: stringValue(record.csrfToken),
  };
}
export async function api(path: string, init?: RequestInit) {
  return fetch(`/api/v1/${path}`, {
    cache: "no-store",
    credentials: "same-origin",
    ...init,
    signal: init?.signal ?? AbortSignal.timeout(30000),
  });
}
export class SessionExpired extends Error {}

async function check(response: Response) {
  if (response.ok) {
    return response;
  }
  if (response.status === 401) {
    throw new SessionExpired("Your session expired. Sign in again to sync.");
  }
  if (response.status === 412 || response.status === 428) {
    throw new Error(changedHistoryMessage);
  }
  if (response.status === 429) {
    throw new Error("Too many attempts. Try again later.");
  }
  if (response.status === 503) {
    throw new Error("The account service is not configured or is unavailable.");
  }
  throw new Error(`Request could not be completed (HTTP ${response.status}).`);
}
export async function authRequest(path: string, body?: unknown, token?: string) {
  const init: RequestInit =
    body === undefined
      ? {}
      : {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-CSRF-Token": token ?? "" },
          body: JSON.stringify(body),
        };

  const response = await check(await api(`auth/${path}`, init));
  if (response.status === 204) {
    return {};
  }
  return objectValue(await response.json());
}
function revision(value: unknown) {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1) {
    throw new Error("Invalid document revision.");
  }
  return value;
}
function remote(value: unknown): RemoteVersion {
  const row = objectValue(value);
  return {
    document: documentSchema.parse(row.document),
    revision: revision(row.revision),
  };
}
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
      const result = objectValue(
        await (await check(await request("sync/timeline"))).json(),
      );
      if (result.ownerId !== session.ownerId) {
        throw new Error("The signed-in account changed. Sign in again before syncing.");
      }
      const id = stringValue(result.timeline);
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
        throw new Error("Invalid server timeline.");
      }
      timeline = id;
      return id;
    },
    async base(id, at) {
      const response = await request(
        `sync/bases/${encodeURIComponent(id)}?revision=${at}`,
        { headers: guard() },
      );
      if (response.status === 404) {
        return null;
      }
      return remote(await (await check(response)).json());
    },
    async write(
      operationId: string,
      expectedRevision: number,
      document: NotebookDocument,
    ) {
      const response = await request("sync/operations", {
        method: "POST",
        headers: { ...headers, ...guard(), "Content-Type": "application/json" },
        body: JSON.stringify({ operationId, expectedRevision, document }),
      });
      if (response.status === 409) {
        const result = objectValue(await response.json());
        if (!result.document) {
          throw new Error(
            "The remote revision is missing. Your local copy is preserved.",
          );
        }
        return { conflict: remote(result) };
      }
      await check(response);
      return { revision: revision(objectValue(await response.json()).revision) };
    },
    async read(after: string) {
      const response = await check(
        await request(`sync/changes?after=${encodeURIComponent(after)}`, {
          headers: guard(),
        }),
      );

      const result = objectValue(await response.json());
      if (!Array.isArray(result.changes)) {
        throw new Error("Invalid change feed.");
      }
      return {
        cursor: stringValue(result.cursor),
        changes: result.changes.map(remote),
        hasMore: result.hasMore === true,
      };
    },
    async upload(id, bytes) {
      await check(
        await request(`assets/${encodeURIComponent(id)}`, {
          method: "PUT",
          headers: { ...headers, ...guard(), "Content-Type": "application/pdf" },
          body: bytes,
        }),
      );
    },
    async download(id) {
      const response = await check(
        await request(`assets/${encodeURIComponent(id)}`, { headers: guard() }),
      );
      if (Number(response.headers.get("Content-Length")) > 50 * 1024 * 1024) {
        throw new Error("PDF exceeds 50 MiB.");
      }
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (bytes.length > 50 * 1024 * 1024) {
        throw new Error("PDF exceeds 50 MiB.");
      }
      return bytes;
    },
  };
}
