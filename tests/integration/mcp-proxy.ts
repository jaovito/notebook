import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { webServer } from "../../apps/web/serve";

export async function startNotebookProxy(upstream: URL) {
  const directory = await mkdtemp(join(tmpdir(), "notebook-proxy-test-"));
  await Bun.write(join(directory, "index.html"), "<!doctype html>");
  const forward = webServer(directory, upstream.href);
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: (request, listener) => forward(request, listener.requestIP(request)?.address),
  });
  return {
    url: server.url,
    close: async () => {
      await server.stop(true);
      await rm(directory, { recursive: true, force: true });
    },
  };
}
