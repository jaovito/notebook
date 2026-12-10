import type { Credentials } from "../../application/ports/credentials.port";
import { hashOptions } from "../../domain/policies/password-hash.policy";
import { acceptedStep, digest, enrollment, opaqueToken } from "./factors.adapter";
import { HashSlots } from "./hash-slots.limiter";
import { type ServerKeyring, sameSecret } from "./keyring.adapter";

export async function identityCredentials(keys: ServerKeyring): Promise<Credentials> {
  const slots = new HashSlots();
  const hash = (password: string) => Bun.password.hash(password, hashOptions);
  const dummyHash = await hash(opaqueToken());
  return {
    addressKey: (address) => keys.mac("guard", ["address", address], keys.indexKeyId),
    loginKey: (login) => keys.mac("guard", ["login", login], keys.indexKeyId),
    token: opaqueToken,
    digest,
    csrf: (token) => keys.mac("csrf", ["session", token], keys.indexKeyId),
    hash,
    matches: (password, storedHash) =>
      Bun.password.verify(password, storedHash ?? dummyHash),
    enterHashSlot: () => slots.enter(),
    leaveHashSlot: () => slots.leave(),
    factorStep: (owner, code, now) =>
      acceptedStep(keys, owner.id, owner.factorVersion, owner.factorEnvelope, code, now),
    enroll: (owner) => enrollment(keys, owner.id, owner.login, owner.factorVersion + 1),
    matchesRecovery(owner, id, code, stored) {
      const verifier = keys.mac(
        "recovery",
        [owner.id, stored?.setId ?? "", id, code],
        stored?.keyId,
      );
      return Boolean(stored && sameSecret(stored.verifier, verifier));
    },
  };
}
