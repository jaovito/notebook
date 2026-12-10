import { readFileSync, realpathSync, statSync } from "node:fs";
import { isIPv4 } from "node:net";
import { networkInterfaces } from "node:os";
import { join, resolve, sep } from "node:path";
import { contentSecurityPolicy, webServer } from "../../apps/web/serve";
import { type DeviceTls, temporaryDeviceTls } from "./tls";

const address = Bun.env.DEVICE_BIND ?? "127.0.0.1";
const apiPort = Number(Bun.env.DEVICE_API_PORT ?? 3000);
if (!Number.isInteger(apiPort) || apiPort < 1 || apiPort > 65535) {
  throw new Error("DEVICE_API_PORT must be a TCP port between 1 and 65535.");
}
const apiOrigin = `http://127.0.0.1:${apiPort}`;
const assigned = Object.values(networkInterfaces())
  .flat()
  .some((item) => item?.address === address);

const privateAddress = /^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|127\.)/.test(
  address,
);

if (!isIPv4(address) || !privateAddress || !assigned) {
  throw new Error("DEVICE_BIND must be an assigned private IPv4 or loopback address.");
}

const root = realpathSync(resolve(import.meta.dir, "../../apps/web/dist"));
if (!Bun.file(join(root, "index.html")).size) {
  throw new Error("Build the web app with bun run build:web before serving.");
}

function loadTls(): DeviceTls {
  if (Bun.argv.includes("--temporary-certificate")) {
    return temporaryDeviceTls(address);
  }

  const cert = Bun.env.DEVICE_TLS_CERT;
  const key = Bun.env.DEVICE_TLS_KEY;

  if (!cert || !key) {
    throw new Error(
      "Supply DEVICE_TLS_CERT and DEVICE_TLS_KEY, or use --temporary-certificate.",
    );
  }

  return { cert: readFileSync(cert), key: readFileSync(key) };
}

async function serveBuild(request: Request) {
  if (!["GET", "HEAD"].includes(request.method)) {
    return new Response(null, { status: 405, headers: { Allow: "GET, HEAD" } });
  }

  const path = new URL(request.url).pathname;

  if (path === "/api/ready") {
    try {
      const ready = await fetch(`${apiOrigin}/ready`, {
        signal: AbortSignal.timeout(2000),
      });

      return new Response(request.method === "HEAD" ? null : ready.body, {
        status: ready.status,
        headers: { "Cache-Control": "no-store", "Content-Type": "application/json" },
      });
    } catch {
      return Response.json({ status: "unavailable" }, { status: 503 });
    }
  }

  try {
    const filePath = realpathSync(
      join(root, decodeURIComponent(path === "/" ? "/index.html" : path)),
    );
    if (!filePath.startsWith(root + sep) || !statSync(filePath).isFile()) {
      return new Response(null, { status: 404 });
    }

    const file = Bun.file(filePath);
    return new Response(request.method === "HEAD" ? null : file, {
      headers: {
        "Cache-Control": "no-cache",
        "Content-Type": file.type,
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": contentSecurityPolicy,
      },
    });
  } catch {
    return new Response(null, { status: 404 });
  }
}

const tls = loadTls();
const port = Number(Bun.env.DEVICE_PORT ?? 45443);
const origin = `https://${Bun.env.DEVICE_HOSTNAME ?? address}:${port}`;
const privateSync = Bun.argv.includes("--with-sync");
if (privateSync && Bun.env.NOTEBOOK_WEB_ORIGIN !== origin) {
  throw new Error(
    "Set NOTEBOOK_WEB_ORIGIN for Compose and this server to the printed private HTTPS origin.",
  );
}
const fullApp = privateSync ? webServer(root, apiOrigin) : undefined;
const site = Bun.serve({
  hostname: address,
  port,
  tls: { cert: tls.cert, key: tls.key },
  fetch(request, server) {
    if (new URL(request.url).origin !== origin) {
      return new Response(null, { status: 403 });
    }
    return fullApp
      ? fullApp(request, server.requestIP(request)?.address)
      : serveBuild(request);
  },
});

console.info(
  `Private device check: https://${Bun.env.DEVICE_HOSTNAME ?? address}:${site.port}/`,
);

if (tls.profile) {
  const profile = tls.profile;
  const server = Bun.serve({
    hostname: address,
    port: Number(Bun.env.DEVICE_PROFILE_PORT ?? 45444),
    fetch(request) {
      if (
        request.method !== "GET" ||
        new URL(request.url).pathname !== "/ipad.mobileconfig"
      ) {
        return new Response(null, { status: 404 });
      }

      return new Response(profile, {
        headers: {
          "Content-Type": "application/x-apple-aspen-config",
          "Cache-Control": "no-store",
        },
      });
    },
  });

  console.info(
    `Public certificate profile: http://${address}:${server.port}/ipad.mobileconfig\nProfile: ${tls.name}\nCertificate SHA-256: ${tls.fingerprint}`,
  );
}
