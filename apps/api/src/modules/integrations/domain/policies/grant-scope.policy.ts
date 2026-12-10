import type { Grant } from "../entities/grant.entity";
import type { Principal } from "../value-objects/principal.value-object";

export function scopeGrant(grant: Grant, principal: Principal): Grant {
  return {
    ...grant,
    scopes: grant.scopes.filter((scope) => principal.scopes.includes(scope)),
  };
}
