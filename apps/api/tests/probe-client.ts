import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";

export async function probeClient(resource: URL, token: string) {
  const client = new Client({ name: "geometry-probe-test", version: "0.1.0" });
  await client.connect(
    new StreamableHTTPClientTransport(resource, {
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
    }),
  );

  return client;
}
