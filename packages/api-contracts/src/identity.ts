import { z } from "zod";

export const loginRequest = z.strictObject({
  login: z.string().min(1).max(254),
  password: z.string().min(1).max(512),
});

export const verifyRequest = z.strictObject({
  challenge: z.string().length(43),
  code: z.string().regex(/^\d{6}$/),
});

export const recoveryRequest = z.strictObject({
  login: z.string().min(1).max(254),
  code: z.string().min(1).max(100),
});

export const resetRequest = z.strictObject({
  resetGrant: z.string().length(43),
  password: z.string().min(1).max(512),
});

export const reauthRequest = z.strictObject({
  password: loginRequest.shape.password,
  code: verifyRequest.shape.code,
});

const nonempty = z.string().min(1);

export const contextResponse = z.object({ csrfToken: nonempty });
export const sessionResponse = contextResponse.extend({ ownerId: nonempty });
export const challengeResponse = z.object({ challenge: nonempty });
export const recoveryResponse = z.object({ resetGrant: nonempty });
export const resetResponse = challengeResponse.extend({
  totpUri: nonempty,
  recoveryCodes: z.array(nonempty).optional(),
});

export type LoginRequest = z.infer<typeof loginRequest>;
export type VerifyRequest = z.infer<typeof verifyRequest>;
export type RecoveryRequest = z.infer<typeof recoveryRequest>;
export type ResetRequest = z.infer<typeof resetRequest>;
export type ReauthRequest = z.infer<typeof reauthRequest>;
export type ContextResponse = z.infer<typeof contextResponse>;
export type AccountSession = z.infer<typeof sessionResponse>;
export type ChallengeResponse = z.infer<typeof challengeResponse>;
export type RecoveryResponse = z.infer<typeof recoveryResponse>;
export type ResetResponse = z.infer<typeof resetResponse>;
