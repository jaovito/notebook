import { grantScopes } from "@caderno/backend/integrations";
import { z } from "zod";

export const grantRequest = z.strictObject({
  subject: z.string().min(1).max(255),
  scopes: z.array(z.enum(grantScopes)).min(1).max(grantScopes.length),
  notebookIds: z.array(z.uuid()).min(1).max(100),
});
