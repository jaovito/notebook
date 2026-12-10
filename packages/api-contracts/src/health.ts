import { z } from "zod";

export const liveness = {
  path: "/health",
  ok: z.object({ status: z.literal("ok") }),
} as const;

export const readiness = {
  path: "/ready",
  ready: z.object({ status: z.literal("ready") }),
  unavailable: z.object({ status: z.literal("unavailable") }),
} as const;
