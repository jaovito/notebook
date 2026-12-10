import { expect } from "bun:test";
import type { SQL } from "bun";
import type { probeClient } from "../../apps/api/tests/probe-client";
import type { NotebookDocument } from "../../packages/document-model/src/index";
import { documentSchema } from "../../packages/document-model/src/index";
import { samplePdf } from "./document-fixture";

export async function exerciseExports(
  client: Awaited<ReturnType<typeof probeClient>>,
  db: SQL,
  note: NotebookDocument,
) {
  const request = async (revision: number) => {
    const queued = await client.callTool({
      name: "export_note",
      arguments: { noteId: note.id, revision },
    });

    const data = queued.structuredContent;
    if (
      !data ||
      typeof data !== "object" ||
      !("jobId" in data) ||
      typeof data.jobId !== "string"
    ) {
      throw new Error("Export was not queued.");
    }
    expect(data).toMatchObject({ sourceRevision: revision, status: "pending" });
    return data.jobId;
  };

  const jobId = await request(2);
  const poll = () => client.callTool({ name: "get_export", arguments: { jobId } });
  let response = await poll();
  for (let i = 0; i < 40 && !response.content.some((b) => b.type === "resource"); i++) {
    await Bun.sleep(150);
    response = await poll();
  }
  const chunk = response.content.find((b) => b.type === "resource");
  if (
    chunk?.type !== "resource" ||
    !("blob" in chunk.resource) ||
    typeof chunk.resource.blob !== "string"
  ) {
    throw new Error("Missing export content.");
  }
  const bytes = Buffer.from(chunk.resource.blob, "base64");
  const packed = JSON.parse(bytes.toString());
  expect(packed.format).toBe(1);
  const recovered = documentSchema.parse(packed.document);
  expect(recovered.pages[0]?.texts[0]?.text).toBe("Solve for x");
  expect(recovered.pages[0]?.strokes).toEqual(note.pages[0]?.strokes);
  expect(packed.originalPdf).toBe(Buffer.from(samplePdf()).toString("base64"));
  expect(response.structuredContent).toMatchObject({
    sourceRevision: 2,
    status: "ready",
    sha256: new Bun.CryptoHasher("sha256").update(bytes).digest("hex"),
  });
  const [stored] = await db<
    { ciphertext: string }[]
  >`SELECT envelope::text AS ciphertext FROM integrations.export_chunks WHERE job_id=${jobId} LIMIT 1`;
  expect(stored?.ciphertext).not.toContain("Solve for x");
  const expired = await request(1);
  await db`UPDATE integrations.exports SET expires_at=now()-interval '1 second' WHERE id=${expired}`;
  expect(
    (await client.callTool({ name: "get_export", arguments: { jobId: expired } }))
      .structuredContent,
  ).toEqual({ error: "unavailable" });
  return jobId;
}
