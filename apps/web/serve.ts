import { isIP } from "node:net";
import { join } from "node:path";

export const contentSecurityPolicy = [
  "default-src 'self'",
  "base-uri 'none'",
  "object-src 'none'",
  "frame-ancestors 'none'",
  "form-action 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "worker-src 'self' blob:",
  "img-src 'self' data: blob:",
  "font-src 'self' blob: data:",
  "connect-src 'self' blob:",
].join("; ");

function apiPath(path: string) {
  if (path.startsWith("/api/")) {
    return path.slice(4);
  }
  if (
    path.startsWith("/oauth/") ||
    path === "/.well-known/oauth-authorization-server" ||
    path === "/.well-known/openid-configuration" ||
    path === "/mcp" ||
    path === "/.well-known/oauth-protected-resource" ||
    path === "/.well-known/oauth-protected-resource/mcp"
  ) {
    return path;
  }
  return undefined;
}
async function forward(
  request: Request,
  upstream: URL,
  url: URL,
  path: string,
  address?: string,
) {
  // Assign pathname on a fixed origin. A double slash in input stays a path.
  const target = new URL(upstream);
  target.pathname = path;
  target.search = url.search;

  const headers = new Headers(request.headers);
  for (const name of [
    "host",
    "connection",
    "proxy-authorization",
    "forwarded",
    "x-forwarded-for",
    "x-forwarded-host",
    "x-real-ip",
    "transfer-encoding",
    "content-length",
  ]) {
    headers.delete(name);
  }
  headers.set("Host", url.host);
  if (address && isIP(address)) {
    headers.set("X-Real-IP", address);
  }
  try {
    return await fetch(target, {
      method: request.method,
      body: request.body,
      headers,
      redirect: "manual",
      signal: request.signal,
      decompress: false,
    });
  } catch {
    return new Response("Service unavailable.", {
      status: 503,
      headers: { "Cache-Control": "no-store" },
    });
  }
}
export function webServer(directory: string, backend: string) {
  const files = new Map(
    [...new Bun.Glob("**/*").scanSync({ cwd: directory, onlyFiles: true })].map(
      (path) => [`/${path}`, Bun.file(join(directory, path))],
    ),
  );

  const index = files.get("/index.html");
  if (!index) {
    throw new Error("Build the web application before serving it.");
  }
  files.set("/", index);
  const upstream = new URL(backend);
  return async (request: Request, address?: string) => {
    const url = new URL(request.url);
    const path = apiPath(url.pathname);
    if (path) {
      return forward(request, upstream, url, path, address);
    }
    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response(null, { status: 405 });
    }
    const file = files.get(url.pathname);
    if (!file) {
      return new Response(null, { status: 404 });
    }
    return new Response(request.method === "HEAD" ? null : file, {
      headers: {
        "Content-Length": String(file.size),
        "Content-Type": file.type || "application/octet-stream",
        "X-Content-Type-Options": "nosniff",
        "Referrer-Policy": "no-referrer",
        "Content-Security-Policy": contentSecurityPolicy,
        "Cache-Control": url.pathname.startsWith("/assets/")
          ? "public, max-age=31536000, immutable"
          : "no-cache",
      },
    });
  };
}
if (import.meta.main) {
  const serve = webServer(
    join(import.meta.dir, "dist"),
    Bun.env.API_ORIGIN ?? "http://127.0.0.1:3000",
  );

  const app = Bun.serve({
    hostname: Bun.env.HOST ?? "0.0.0.0",
    port: Number(Bun.env.WEB_PORT ?? 5173),
    maxRequestBodySize: 51 * 1024 * 1024,
    idleTimeout: 120,
    fetch(request, server) {
      const peer = server.requestIP(request)?.address;
      const real = request.headers.get("X-Real-IP");
      const address =
        peer && peer === Bun.env.NOTEBOOK_TRUSTED_EDGE_IP && real && isIP(real)
          ? real
          : peer;
      return serve(request, address);
    },
  });
  process.once("SIGTERM", () => void app.stop());
}
