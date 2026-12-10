import { TOTP, URI } from "otpauth";

export function testFactor(uri: string, timestamp = Date.now()) {
  const factor = URI.parse(uri);
  if (!(factor instanceof TOTP)) {
    throw new Error("The test owner requires a time-based authenticator.");
  }
  return factor.generate({ timestamp });
}
