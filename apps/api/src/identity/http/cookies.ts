export const sessionCookie = "__Host-session";
export const preauthCookie = "__Host-preauth";
export const cookieOptions = {
  path: "/",
  httpOnly: true,
  secure: true,
  sameSite: "Strict",
} as const;

export function cookie(request: Request, name: string): string | undefined {
  const found = (request.headers.get("Cookie") ?? "")
    .split(";")
    .map((part) => part.trim())
    .filter((part) => part.startsWith(`${name}=`));
  return found.length === 1 ? found[0]?.slice(name.length + 1) : undefined;
}

export function allowedOrigin(request: Request, origin: string) {
  const site = request.headers.get("Sec-Fetch-Site");
  return (
    request.headers.get("Origin") === origin &&
    (!site || site === "same-origin" || site === "none")
  );
}
