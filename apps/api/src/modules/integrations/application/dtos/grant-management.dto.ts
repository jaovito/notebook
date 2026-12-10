import type { GrantScope } from "@notebook/api-contracts/grants";

export interface ManagementActor {
  ownerId: string;
  sessionDigest: string;
}

export interface GrantInput {
  issuer: string;
  clientId: string;
  subject: string;
  notebookIds: string[];
  scopes: GrantScope[];
}
