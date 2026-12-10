declare const __SHELL__: readonly string[];
declare const __CACHE__: string;
const worker = globalThis as unknown as ServiceWorkerGlobalScope;
const publicFiles = new Set(__SHELL__);

worker.addEventListener("install", (event) => {
  event.waitUntil(caches.open(__CACHE__).then((cache) => cache.addAll([...publicFiles])));
});
worker.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys()) {
        if (name.startsWith("notebook-shell-") && name !== __CACHE__) {
          await caches.delete(name);
        }
      }
      await worker.clients.claim();
    })(),
  );
});
worker.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (
    event.request.method !== "GET" ||
    url.origin !== worker.location.origin ||
    url.search
  ) {
    return;
  }
  const key = url.pathname === "/" ? "/index.html" : url.pathname;
  if (!publicFiles.has(key)) {
    return;
  }
  event.respondWith(
    (async () => {
      const cache = await caches.open(__CACHE__);
      return (await cache.match(key)) ?? fetch(event.request);
    })(),
  );
});
