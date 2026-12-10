import { z } from "zod";
export const csrfBody = z.object({ csrfToken: z.string() });
export const challengeBody = z.object({ challenge: z.string() });
export const resetBody = z.object({ resetGrant: z.string() });
export const enrollmentBody = z.object({ recoveryCodes: z.array(z.string()) });
