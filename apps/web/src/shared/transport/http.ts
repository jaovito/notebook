import { changedHistoryMessage } from "@shared/local-data";

export async function api(path: string, init?: RequestInit) {
  return fetch(`/api/v1/${path}`, {
    cache: "no-store",
    credentials: "same-origin",
    ...init,
    signal: init?.signal ?? AbortSignal.timeout(30000),
  });
}
export class SessionExpired extends Error {}

export async function check(response: Response) {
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
