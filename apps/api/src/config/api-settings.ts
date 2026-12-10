import { isIP } from "node:net";
import { z } from "zod";
import {
  databaseUrl,
  type Environment,
  port,
  postgresUrl,
  runtimeMode,
  setting,
} from "./environment";
import { loadKeyring, requirePrivateSettings, webOrigin } from "./identity";
import { integratedNotebookProvider, notebookProvider, probeConfig } from "./mcp";

export async function apiSettings(env: Environment) {
  const mode = runtimeMode(env);
  const runtimeUrl = databaseUrl(env);
  const direct = env.NOTEBOOK_LISTEN_DATABASE_URL;
  const listenerUrl =
    direct === undefined
      ? runtimeUrl
      : postgresUrl("NOTEBOOK_LISTEN_DATABASE_URL", direct, mode === "production");

  const hostname = setting("HOST", z.string().trim().min(1), env.HOST ?? "127.0.0.1");
  const listenPort = setting("PORT", port, env.PORT ?? "3000");
  const proxy = setting(
    "NOTEBOOK_TRUSTED_PROXY_IP",
    z
      .string()
      .refine((ip) => isIP(ip) > 0)
      .optional(),
    env.NOTEBOOK_TRUSTED_PROXY_IP,
  );
  for (const flag of [
    "MCP_ENABLED",
    "MCP_PROBE_ENABLED",
    "MCP_USE_NOTEBOOK_LOGIN",
  ] as const) {
    setting(flag, z.enum(["true", "false"]).optional(), env[flag]);
  }
  const origin = webOrigin(env);
  const keys = await loadKeyring(env);
  requirePrivateSettings(mode, keys, origin);
  const integrated = env.MCP_ENABLED === "true" && env.MCP_USE_NOTEBOOK_LOGIN === "true";
  const provider = integrated
    ? integratedNotebookProvider(env, origin, keys)
    : await notebookProvider(env);

  const probe = probeConfig(env);
  return {
    runtimeUrl,
    listenerUrl,
    hostname,
    listenPort,
    proxy,
    origin,
    keys,
    provider,
    integrated,
    probe,
  };
}

export type ApiSettings = Awaited<ReturnType<typeof apiSettings>>;
