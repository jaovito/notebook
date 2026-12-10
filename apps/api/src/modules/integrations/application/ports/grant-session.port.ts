import type { Grant } from "../../domain/entities/grant.entity";
import type { Principal } from "../../domain/value-objects/principal.value-object";

export interface GrantSession {
  grant: Grant;
  principal: Principal;
  refresh(scope: string): Promise<Grant>;
  confirmToken(scope: string): Promise<void>;
}
