const commonPasswords = new Set([
  "correct horse battery staple",
  "passwordpassword",
  "password123456789",
  "123456789012345",
  "qwertyuiopasdfghjkl",
  "notebook-local-only-2026",
]);

export function normalizeLogin(login: string): string {
  return login.trim().toLowerCase();
}

export function permittedPassword(password: string): boolean {
  const length = Array.from(password).length;
  return (
    length >= 15 &&
    length <= 128 &&
    !commonPasswords.has(password.toLowerCase()) &&
    new Set(password).size > 1
  );
}
