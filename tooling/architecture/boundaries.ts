import { isBuiltin } from "node:module";

const webSource = "apps/web/src/";
const serverPackages =
  /^(?:bun(?::|$)|hono(?:\/|$)|pg(?:\/|$)|postgres(?:\/|$)|drizzle-orm(?:\/|$)|@neondatabase\/serverless(?:\/|$))/;

const browserWorkspaces =
  /^packages\/(?:contracts|crypto-core|document-model|ink-core|ink-web|local-data)\//;

const pureWorkspaces = /^packages\/(?:document-model|ink-core|local-data)\//;
const privateFile = /(?:^|\/)\.env(?:\.|$)|\.(?:key|pem|sql)$/i;
const backendModule = /^packages\/backend\/src\/modules\/([^/]+)\/([^/]+)/;
const publicFeature = /^features\/[^/]+\/index\.tsx?$/;

function webDependency(from: string, to: string, specifier: string) {
  if (!from.startsWith(webSource) || !to.startsWith(webSource)) {
    return;
  }

  const [layer, feature] = from.slice(webSource.length).split("/");
  const destination = to.slice(webSource.length);
  const [targetLayer, targetFeature] = destination.split("/");

  if ((layer === "shared" || layer === "features") && targetLayer === "app") {
    return "Only the app layer may depend on app composition.";
  }
  if (layer === "shared" && targetLayer === "features") {
    return "Shared code cannot depend on a feature.";
  }
  if (layer === "features" && targetLayer === "features" && feature !== targetFeature) {
    return "Compose features in app instead of importing another feature.";
  }
  if (
    layer !== "features" &&
    targetLayer === "features" &&
    !publicFeature.test(destination)
  ) {
    return "Use the feature's public index.ts.";
  }
  if (
    layer !== targetLayer &&
    (targetLayer === "features" || targetLayer === "shared") &&
    !specifier.startsWith(`@${targetLayer}/`)
  ) {
    return `Import across web layers through the @${targetLayer}/ alias.`;
  }
}

const transportFrameworks =
  /^(?:react|react-dom|@modelcontextprotocol\/[^/]+|oauth4webapi|otpauth|pdfjs-dist|@napi-rs\/canvas)(?:\/|$)/;

const databaseClients =
  /^(?:bun$|bun:sql$|pg(?:\/|$)|postgres(?:\/|$)|drizzle-orm(?:\/|$)|@neondatabase\/serverless(?:\/|$)|@caderno\/backend\/runtime\/database$)/;

function transportDependency(from: string, specifier: string) {
  if (
    from.startsWith("apps/api/src/") &&
    !from.startsWith("apps/api/src/composition/") &&
    !from.endsWith("/composition.ts") &&
    from !== "apps/api/src/main.ts" &&
    databaseClients.test(specifier)
  ) {
    return "Wire database clients in API composition and inject a port into the transport.";
  }
}

function backendDependency(from: string, to: string, serverImport: boolean) {
  const source = backendModule.exec(from);
  if (!source) {
    return;
  }

  const target = backendModule.exec(to);
  const layer = source[2];
  if (layer === "domain" || layer === "application") {
    if (
      serverImport ||
      to.startsWith("packages/backend/src/runtime/") ||
      target?.[2] === "adapters"
    ) {
      return "Domain and application code access infrastructure through ports.";
    }
    if (
      target &&
      target[1] === source[1] &&
      layer === "domain" &&
      target[2] !== "domain"
    ) {
      return "Domain code cannot depend on an outer layer.";
    }
    if (
      target?.[2] === "composition.ts" ||
      (target?.[1] === source[1] && target?.[2] === "public.ts")
    ) {
      return "Inner layers cannot import their own public entry point or composition.";
    }
  }
  if (target && target[1] !== source[1] && target[2] !== "public.ts") {
    return "Access other backend contexts through public.ts.";
  }
}

export function boundaryViolation(from: string, to: string, specifier: string) {
  const testOnly = /\.(?:test|spec)\.tsx?$/.test(from) && specifier === "bun:test";
  const serverImport =
    !testOnly && (isBuiltin(specifier) || serverPackages.test(specifier));

  const browser = from.startsWith(webSource) || browserWorkspaces.test(from);

  if (
    browser &&
    (serverImport ||
      privateFile.test(to) ||
      to.startsWith("apps/api/") ||
      to.startsWith("packages/backend/"))
  ) {
    return "Browser code cannot import server modules or private configuration.";
  }
  if (pureWorkspaces.test(from) && /^(?:react(?:-dom)?)(?:\/|$)/.test(specifier)) {
    return "Keep ink, document, and persistence engines independent of React.";
  }
  if (from.startsWith("packages/") && to.startsWith("apps/")) {
    return "A shared package cannot depend on an application.";
  }

  return (
    webDependency(from, to, specifier) ??
    transportDependency(from, specifier) ??
    backendDependency(from, to, serverImport || transportFrameworks.test(specifier))
  );
}
