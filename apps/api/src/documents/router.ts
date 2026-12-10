import type { Hono } from "hono";

export type DocumentRouter = Hono<{ Variables: { owner: string; timeline: string } }>;
