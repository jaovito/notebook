import type { GrantScope } from "@caderno/api-contracts/grants";

export type { GrantScope };

export interface Principal {
  issuer: string;
  clientId: string;
  subject: string;
  authenticatedAt: number;
  scopes: string[];
}

export interface Grant {
  id: string;
  ownerId: string;
  notebookIds: string[];
  scopes: string[];
}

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

export function scopeGrant(grant: Grant, principal: Principal): Grant {
  return {
    ...grant,
    scopes: grant.scopes.filter((scope) => principal.scopes.includes(scope)),
  };
}
