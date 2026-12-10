import { z } from "zod";
import { setting } from "../config/environment";
import { endpoint, type ProbeConfig } from "./probe-auth";

export async function notebookProvider(
  env: Record<string, string | undefined>,
): Promise<ProbeConfig | undefined> {
  if (env.MCP_ENABLED !== "true") {
    return undefined;
  }
  if (env.MCP_PROBE_ENABLED === "true") {
    throw new Error("Choose one MCP resource mode.");
  }
  const get = (name: string) => {
    const variable = `MCP_${name}`;
    return setting(variable, z.string().trim().min(1), env[variable]);
  };

  const dev = env.NODE_ENV !== "production";
  const issuerId = get("ISSUER");
  const issuer = endpoint(issuerId, dev);
  const resource = endpoint(get("RESOURCE"), dev);
  const introspectionEndpoint = endpoint(get("INTROSPECTION_URL"), dev);
  if (resource.pathname !== "/mcp" || issuer.origin !== introspectionEndpoint.origin) {
    throw new Error("Invalid MCP resource or introspection authority.");
  }
  const secretFile = get("INTROSPECTION_SECRET_FILE");
  const verifierSecret = await Bun.file(secretFile)
    .text()
    .catch(() => "");

  const secret = setting(
    "MCP_INTROSPECTION_SECRET_FILE",
    z.string().trim().min(1),
    verifierSecret,
  );
  return {
    issuerId,
    issuer,
    resource,
    introspectionEndpoint,
    clientId: get("CLIENT_ID"),
    verifierId: get("INTROSPECTION_CLIENT"),
    verifierSecret: secret,
  };
}
