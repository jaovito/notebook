import { z } from "zod";

export const login = z.strictObject({
  login: z.string().min(1).max(254),
  password: z.string().min(1).max(512),
});

export const verify = z.strictObject({
  challenge: z.string().length(43),
  code: z.string().regex(/^\d{6}$/),
});

export const recover = z.strictObject({
  login: z.string().min(1).max(254),
  code: z.string().min(1).max(100),
});

export const reset = z.strictObject({
  resetGrant: z.string().length(43),
  password: z.string().min(1).max(512),
});

export const reauth = z.strictObject({
  password: login.shape.password,
  code: verify.shape.code,
});
