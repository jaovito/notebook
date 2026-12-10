import { Hono } from "hono";
import { createMiddleware } from "hono/factory";
import type { ProbeConfig } from "./bearer.auth";

export function protectedResource(
  config: ProbeConfig,
  scopes: readonly string[],
  name: string,
  dispatch: (request: Request) => Promise<Response>,
) {
  const app = new Hono();

  const restrictOrigin = createMiddleware(async (context, next) => {
    const origin = context.req.header("Origin");
    if (
      new URL(context.req.url).host !== config.resource.host ||
      (origin && origin !== config.resource.origin)
    ) {
      return context.text("Unrecognized MCP origin.", 403);
    }

    await next();
    context.header("Cache-Control", "no-store");
  });

  app.use("/mcp", restrictOrigin);
  app.use("/.well-known/oauth-protected-resource", restrictOrigin);
  app.use("/.well-known/oauth-protected-resource/mcp", restrictOrigin);

  const metadata = {
    resource: config.resource.href,
    authorization_servers: [config.issuerId ?? config.issuer.href.replace(/\/$/, "")],
    scopes_supported: scopes,
    bearer_methods_supported: ["header"],
    resource_name: name,
  };
  app.get("/.well-known/oauth-protected-resource/mcp", (context) =>
    context.json(metadata),
  );
  app.get("/.well-known/oauth-protected-resource", (context) => context.json(metadata));
  app.all("/mcp", async (context) => {
    return dispatch(context.req.raw);
  });
  return app;
}
