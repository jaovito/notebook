import {
  documentIdentifier,
  type StoredAsset,
  type UploadStatus,
  uploadIntent,
} from "@notebook/api-contracts/documents";
import { maximumPdfBytes as assetLimit } from "@notebook/document-model/render";
import { bodyLimit } from "hono/body-limit";
import type { DocumentOperations } from "../../application/ports/documents.port";
import { InvalidPdf } from "../../domain/errors/invalid-pdf.error";
import type { DocumentRouter } from "./document.context";

export function registerAssetRoutes(
  app: DocumentRouter,
  documents: Pick<DocumentOperations, "readAsset" | "assets">,
) {
  app.post("/assets/:id/intent", bodyLimit({ maxSize: 1024 }), async (c) => {
    const id = documentIdentifier.safeParse(c.req.param("id")).data;
    const body = uploadIntent.safeParse(await c.req.json().catch(() => null));
    if (!id || !body.success) {
      return c.json({ error: "invalid_intent" }, 400);
    }
    const status = await documents.assets.begin(
      c.get("owner"),
      id,
      body.data.sha256,
      body.data.byteLength,
      c.req.header("X-Sync-Timeline"),
    );
    return c.json({ status } satisfies UploadStatus, status === "conflict" ? 409 : 200);
  });
  app.put("/assets/:id/content", bodyLimit({ maxSize: assetLimit }), async (c) => {
    const id = documentIdentifier.safeParse(c.req.param("id")).data;
    if (!id) {
      return c.json({ error: "invalid_asset_id" }, 400);
    }
    if (
      c.req.header("Content-Type")?.split(";")[0]?.trim().toLowerCase() !==
      "application/pdf"
    ) {
      return c.json({ error: "expected_pdf" }, 415);
    }
    try {
      const status = await documents.assets.upload(
        c.get("owner"),
        id,
        new Uint8Array(await c.req.arrayBuffer()),
        c.req.header("X-Sync-Timeline"),
      );
      if (status === "missing") {
        return c.json({ error: "missing_intent" }, 404);
      }
      return c.json({ status } satisfies UploadStatus, status === "conflict" ? 409 : 200);
    } catch (error) {
      if (error instanceof InvalidPdf) {
        return c.json({ error: "invalid_pdf" }, 422);
      }
      throw error;
    }
  });
  app.post("/assets/:id/finalize", async (c) => {
    const id = documentIdentifier.safeParse(c.req.param("id")).data;
    if (!id) {
      return c.json({ error: "invalid_asset_id" }, 400);
    }
    const status = await documents.assets.finalize(
      c.get("owner"),
      id,
      c.req.header("X-Sync-Timeline"),
    );
    if (status === "missing") {
      return c.json({ error: "missing_intent" }, 404);
    }
    if (status === "incomplete") {
      return c.json({ error: "incomplete_upload" }, 409);
    }
    return c.json({ id } satisfies StoredAsset, status === "stored" ? 201 : 200);
  });
  app.put("/assets/:id", bodyLimit({ maxSize: assetLimit }), async (c) => {
    const id = documentIdentifier.safeParse(c.req.param("id")).data;
    if (!id) {
      return c.json({ error: "invalid_asset_id" }, 400);
    }
    if (
      c.req.header("Content-Type")?.split(";")[0]?.trim().toLowerCase() !==
      "application/pdf"
    ) {
      return c.json({ error: "expected_pdf" }, 415);
    }
    try {
      const result = await documents.assets.put(
        c.get("owner"),
        id,
        new Uint8Array(await c.req.arrayBuffer()),
        c.req.header("X-Sync-Timeline"),
      );
      return result === "conflict"
        ? c.json({ error: "asset_id_in_use" }, 409)
        : c.json({ id } satisfies StoredAsset, result === "stored" ? 201 : 200);
    } catch (error) {
      if (error instanceof InvalidPdf) {
        return c.json({ error: "invalid_pdf" }, 422);
      }
      throw error;
    }
  });
  app.get("/assets/:id", async (c) => {
    const id = documentIdentifier.safeParse(c.req.param("id")).data;
    if (!id) {
      return c.json({ error: "invalid_asset_id" }, 400);
    }
    const timeline = c.req.header("X-Sync-Timeline");
    const asset = await documents.readAsset(c.get("owner"), id, timeline);
    return asset
      ? c.body(asset, 200, {
          "Content-Type": "application/pdf",
          "Content-Disposition": "attachment",
          "Content-Security-Policy": "sandbox",
        })
      : c.json({ error: "not_found" }, 404);
  });
}
