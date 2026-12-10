import { z } from "zod";

export const grantScopes = [
  "notebooks:read",
  "notes:read",
  "pages:read",
  "notes:create",
  "notes:append",
  "notes:edit",
  "notes:export",
] as const;

export type GrantScope = (typeof grantScopes)[number];

export const grantRequest = z.strictObject({
  subject: z.string().min(1).max(255),
  scopes: z.array(z.enum(grantScopes)).min(1).max(grantScopes.length),
  notebookIds: z.array(z.uuid()).min(1).max(100),
});

export type GrantRequest = z.infer<typeof grantRequest>;

export const grantId = z.uuid();
export const grantCreated = z.object({ id: grantId });
export const grantReauthRequired = z.object({ error: z.literal("reauth_required") });

const nonempty = z.string().min(1);

export const grantOverview = z.object({
  available: z.boolean().optional(),
  issuer: z.string().nullish(),
  clientId: z.string().nullish(),
  subject: nonempty.nullish(),
  scopes: z.array(nonempty),
  notebooks: z.array(z.object({ id: nonempty, name: nonempty })),
  grants: z.array(
    z.object({
      id: nonempty,
      subject: nonempty,
      scopes: z.array(nonempty),
      notebookIds: z.array(nonempty),
      issuer: z.string().optional(),
      clientId: z.string().optional(),
      createdAt: z.string().optional(),
      revokedAt: z.string().nullish(),
    }),
  ),
});

export type GrantOverview = z.infer<typeof grantOverview>;
export type GrantCreated = z.infer<typeof grantCreated>;
