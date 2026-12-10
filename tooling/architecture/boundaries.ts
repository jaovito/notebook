import { isBuiltin } from "node:module";

const webSource = "apps/web/src/";
const serverPackages =
  /^(?:bun(?::|$)|hono(?:\/|$)|pg(?:\/|$)|postgres(?:\/|$)|drizzle-orm(?:\/|$)|@neondatabase\/serverless(?:\/|$))/;

const sharedPackages = /^packages\/(?:api-contracts|document-model)\//;
const documentAndPersistence =
  /^(?:packages\/document-model|apps\/web\/src\/shared\/local-data)\//;

const privateFile = /(?:^|\/)\.env(?:\.|$)|\.(?:key|pem|sql)$/i;
const apiSource = "apps/api/src/";
const apiRuntime = `${apiSource}runtime/`;
const apiModule = /^apps\/api\/src\/modules\/([^/]+)\/([^/]+)/;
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
  /^(?:bun$|bun:sql$|pg(?:\/|$)|postgres(?:\/|$)|drizzle-orm(?:\/|$)|@neondatabase\/serverless(?:\/|$))/;

export function permitsDatabaseQueries(file: string) {
  return (
    file === `${apiRuntime}database.ts` ||
    /^apps\/api\/src\/modules\/[^/]+\/infrastructure\/repositories\/postgres\//.test(file)
  );
}

function transportDependency(from: string, to: string, specifier: string) {
  if (
    from.startsWith(apiSource) &&
    !apiModule.test(from) &&
    !from.startsWith(apiRuntime) &&
    !from.startsWith(`${apiSource}composition/`) &&
    !from.endsWith("/composition.ts") &&
    from !== `${apiSource}main.ts` &&
    (databaseClients.test(specifier) || to === `${apiRuntime}database.ts`)
  ) {
    return "Wire database clients in API composition and inject a port into the transport.";
  }
}

function backendDependency(from: string, to: string, serverImport: boolean) {
  const source = apiModule.exec(from);
  const target = apiModule.exec(to);

  if (target && target[1] !== source?.[1] && target[2] !== "public.ts") {
    return "Access other backend contexts through public.ts.";
  }
  if (!source) {
    return;
  }
  if (to.startsWith("apps/api/") && !target && !to.startsWith(apiRuntime)) {
    return "API modules cannot depend on transports, process composition or configuration.";
  }

  const layer = source[2];
  if (layer !== "domain" && layer !== "application") {
    return;
  }
  if (serverImport || to.startsWith(apiRuntime) || target?.[2] === "infrastructure") {
    return "Domain and application code access infrastructure through ports.";
  }
  if (!target) {
    return;
  }
  if (target[1] !== source[1]) {
    return "Inject a local port to call another context from the domain or application.";
  }
  if (target?.[2] === "composition.ts" || target?.[2] === "public.ts") {
    return "Inner layers cannot import their own public entry point or composition.";
  }
  if (layer === "domain" && target?.[2] !== "domain") {
    return "Domain code cannot depend on an outer layer.";
  }
}

function portDependency(from: string, to: string) {
  if (
    /^apps\/api\/src\/modules\/[^/]+\/application\/ports\//.test(from) &&
    /\/application\/(?:use-cases|services)\//.test(to)
  ) {
    return "Application ports may describe domain data and DTOs but cannot depend on workflow implementations.";
  }
}

export function boundaryViolation(from: string, to: string, specifier: string) {
  const testOnly = /\.(?:test|spec)\.tsx?$/.test(from) && specifier === "bun:test";
  const serverImport =
    !testOnly && (isBuiltin(specifier) || serverPackages.test(specifier));

  const browser = from.startsWith(webSource) || sharedPackages.test(from);

  if (browser && (serverImport || privateFile.test(to) || to.startsWith("apps/api/"))) {
    return "Browser code cannot import server modules or private configuration.";
  }
  if (from.startsWith("packages/api-contracts/") && transportFrameworks.test(specifier)) {
    return "Keep shared wire contracts independent of presentation and infrastructure frameworks.";
  }
  if (
    documentAndPersistence.test(from) &&
    /^(?:react(?:-dom)?)(?:\/|$)/.test(specifier)
  ) {
    return "Keep document and persistence engines independent of React.";
  }
  if (from.startsWith("packages/") && to.startsWith("apps/")) {
    return "A shared package cannot depend on an application.";
  }

  return (
    webDependency(from, to, specifier) ??
    portDependency(from, to) ??
    transportDependency(from, to, specifier) ??
    backendDependency(from, to, serverImport || transportFrameworks.test(specifier))
  );
}
