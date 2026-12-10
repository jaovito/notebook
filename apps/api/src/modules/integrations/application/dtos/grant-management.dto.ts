import type { GrantScope } from "@caderno/api-contracts/grants";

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
