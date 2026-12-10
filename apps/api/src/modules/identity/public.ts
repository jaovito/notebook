export type { Authenticated } from "./application/dtos/session.dto";
export type { IdentityService } from "./application/ports/identity.port";
export { browserAuth, createIdentity } from "./composition";
export { permittedPassword } from "./domain/policies/password.policy";
export { hashOptions } from "./domain/policies/password-hash.policy";
export { normalizeLogin } from "./domain/value-objects/login-name.value-object";
export type {
  Envelope,
  SecretContext,
} from "./domain/value-objects/secret-envelope.value-object";
export { digest, enrollment, opaqueToken } from "./infrastructure/crypto/factors.adapter";
export {
  type KeyringConfig,
  ServerKeyring,
  sameSecret,
} from "./infrastructure/crypto/keyring.adapter";
export { expireAuthenticationData } from "./infrastructure/repositories/postgres/identity.repository";
export { insertCodes } from "./infrastructure/repositories/postgres/recovery-code.repository";
