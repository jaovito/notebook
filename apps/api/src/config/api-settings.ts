import { isIP } from "node:net";
import { z } from "zod";
import { loadKeyring, requirePrivateSettings, webOrigin } from "../identity/config";
import { notebookProvider } from "../integrations/notebook-config";
import { probeConfig } from "../integrations/probe-auth";
import {
  databaseUrl,
  type Environment,
  port,
  postgresUrl,
  runtimeMode,
  setting,
} from "./environment";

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
  for (const flag of ["MCP_ENABLED", "MCP_PROBE_ENABLED"] as const) {
    setting(flag, z.enum(["true", "false"]).optional(), env[flag]);
  }
  const origin = webOrigin(env);
  const keys = await loadKeyring(env);
  requirePrivateSettings(mode, keys, origin);
  const provider = await notebookProvider(env);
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
    probe,
  };
}

export type ApiSettings = Awaited<ReturnType<typeof apiSettings>>;
