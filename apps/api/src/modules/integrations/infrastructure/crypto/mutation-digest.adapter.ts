export function digestMutation(scope: string, input: unknown) {
  return new Bun.CryptoHasher("sha256")
    .update(JSON.stringify([scope, input]))
    .digest("hex");
}
