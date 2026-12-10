import {
  type AccountSession,
  challengeResponse,
  contextResponse,
  type LoginRequest,
  type ReauthRequest,
  type RecoveryRequest,
  type ResetRequest,
  recoveryResponse,
  resetResponse,
  sessionResponse,
  type VerifyRequest,
} from "@notebook/api-contracts/identity";
import type { z } from "zod";
import { api, check } from "./http";

export type { AccountSession };

async function read<T>(response: Response, schema: z.ZodType<T>): Promise<T> {
  const result = schema.safeParse(await (await check(response)).json());
  if (!result.success) {
    throw new Error("Invalid server response.");
  }
  return result.data;
}

function post(path: string, body: object, token: string) {
  return api(`auth/${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-CSRF-Token": token },
    body: JSON.stringify(body),
  });
}

export const auth = {
  async context() {
    return read(await api("auth/context"), contextResponse);
  },

  async session(signal: AbortSignal) {
    const response = await api("auth/session", { signal });
    return response.status === 401 ? null : read(response, sessionResponse);
  },

  async login(input: LoginRequest, token: string) {
    return read(await post("login", input, token), challengeResponse);
  },

  async verify(input: VerifyRequest, token: string) {
    return read(await post("verify", input, token), sessionResponse);
  },

  async recover(input: RecoveryRequest, token: string) {
    return read(await post("recovery/verify", input, token), recoveryResponse);
  },

  async reset(input: ResetRequest, token: string) {
    return read(await post("recovery/reset", input, token), resetResponse);
  },

  async reauthenticate(input: ReauthRequest, token: string) {
    return read(await post("reauth", input, token), sessionResponse);
  },

  async logout(token: string) {
    await check(await post("logout", {}, token));
  },
};
