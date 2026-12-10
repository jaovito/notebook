import { z } from "zod";
import type { ServerKeyring } from "../modules/identity/public";
import type { ProbeConfig } from "../modules/integrations/public";
import { setting } from "./environment";

function value(env: Record<string, string | undefined>, name: string) {
  const result = env[`MCP_PROBE_${name}`];

  if (!result) {
    throw new Error(`Configure MCP_PROBE_${name} to enable the interoperability probe.`);
  }

  return result;
}

function endpoint(input: string, development: boolean) {
  if (!URL.canParse(input)) {
    throw new Error("Set a valid MCP endpoint URL.");
  }
  const url = new URL(input);
  const loopback = ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
  const secure =
    url.protocol === "https:" || (development && loopback && url.protocol === "http:");

  if (!secure || url.search || url.hash || url.username || url.password) {
    throw new Error("MCP endpoints require HTTPS or a local development loopback URL.");
  }

  return url;
}

export function probeConfig(
  env: Record<string, string | undefined>,
): ProbeConfig | undefined {
  if (env.MCP_PROBE_ENABLED !== "true") {
    return undefined;
  }

  const development = env.NODE_ENV !== "production";
  const resource = endpoint(value(env, "RESOURCE"), development);
  const issuer = endpoint(value(env, "ISSUER"), development);
  const introspectionEndpoint = endpoint(value(env, "INTROSPECTION_URL"), development);

  if (resource.pathname !== "/mcp" || issuer.origin !== introspectionEndpoint.origin) {
    throw new Error(
      "Use the /mcp resource and an introspection endpoint hosted by the issuer.",
    );
  }

  return {
    resource,
    issuer,
    issuerId: value(env, "ISSUER"),
    introspectionEndpoint,
    owner: value(env, "OWNER_SUBJECT"),
    clientId: value(env, "CLIENT_ID"),
    verifierId: value(env, "INTROSPECTION_CLIENT"),
    verifierSecret: value(env, "INTROSPECTION_SECRET"),
  };
}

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

export function integratedNotebookProvider(
  env: Record<string, string | undefined>,
  origin: string | undefined,
  keys: ServerKeyring | undefined,
): ProbeConfig {
  if (!origin || !keys || env.MCP_PROBE_ENABLED === "true") {
    throw new Error(
      "Notebook OAuth requires an origin and keyring with probe mode disabled.",
    );
  }
  const issuer = new URL(origin);
  return {
    issuer,
    issuerId: issuer.origin,
    resource: new URL("/mcp", issuer),
    introspectionEndpoint: new URL("/oauth/introspection", issuer),
    clientId: "https://chatgpt.com/oauth/client.json",
    verifierId: "notebook-introspection",
    verifierSecret: keys.mac(
      "guard",
      ["oauth-introspection", issuer.origin],
      keys.indexKeyId,
    ),
  };
}
