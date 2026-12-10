export const hashOptions = {
  algorithm: "argon2id",
  memoryCost: 65_536,
  timeCost: 3,
} as const;

export function needsPasswordUpgrade(phc: string) {
  const parameters = /^\$argon2id\$v=19\$m=(\d+),t=(\d+),p=(\d+)\$/.exec(phc);
  return (
    !parameters ||
    Number(parameters[1]) < hashOptions.memoryCost ||
    Number(parameters[2]) < hashOptions.timeCost
  );
}
