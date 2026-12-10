const methods = new Set(["GET", "HEAD", "POST", "PUT", "DELETE", "OPTIONS", "PATCH"]);
const groups: readonly [string, string][] = [
  ["/health", "health"],
  ["/ready", "readiness"],
  ["/v1/auth", "identity"],
  ["/v1/documents", "documents"],
  ["/v1/operations", "operations"],
  ["/v1/sync", "sync"],
  ["/v1/assets", "assets"],
  ["/v1/integrations/grants", "consent"],
  ["/mcp", "mcp"],
  ["/.well-known/oauth-protected-resource", "oauth-metadata"],
];

export async function observeRequest(
  request: Request,
  dispatch: () => Response | Promise<Response>,
  write: (line: string) => void = console.log,
) {
  const requestId = crypto.randomUUID();
  const started = performance.now();
  const path = new URL(request.url).pathname;
  const operation =
    groups.find(([prefix]) => path === prefix || path.startsWith(`${prefix}/`))?.[1] ??
    "other";

  const method = methods.has(request.method) ? request.method : "OTHER";
  let status = 500;

  try {
    const response = await dispatch();
    status = response.status;

    const headers = new Headers(response.headers);
    headers.set("X-Request-Id", requestId);

    return new Response(response.body, {
      headers,
      status,
      statusText: response.statusText,
    });
  } finally {
    write(
      JSON.stringify({
        requestId,
        method,
        operation,
        elapsedMs: Math.round(performance.now() - started),
        status,
      }),
    );
  }
}
