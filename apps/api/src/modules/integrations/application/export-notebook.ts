import type { NotebookDocument } from "@caderno/document-model";
import type { ExportJob } from "../domain/export";
import type { Principal } from "../domain/grant";
import type { GrantedDocuments } from "./notebook-ports";

interface Permission {
  notebookIds: string[];
  headRevision: number;
}

export interface ExportRepository {
  request(
    principal: Principal,
    grantId: string,
    documentId: string,
    revision: number,
  ): Promise<ExportJob | null>;
  find(grantId: string, id: string): Promise<ExportJob | undefined>;
  permission(job: ExportJob): Promise<Permission | undefined>;
  chunk(job: ExportJob, index: number): Promise<Uint8Array | null>;
  claim(): Promise<ExportJob | undefined>;
  retry(job: ExportJob): Promise<void>;
  store(job: ExportJob, headRevision: number, bytes: Uint8Array): Promise<void>;
}

export interface ExportFiles {
  get(ownerId: string, assetId: string): Promise<Uint8Array | null>;
  encode(document: NotebookDocument, originalPdf: Uint8Array | null): Uint8Array;
}

export class ExportNotebook {
  constructor(
    private readonly repository: ExportRepository,
    private readonly documents: Pick<GrantedDocuments, "readScoped">,
    private readonly files: ExportFiles,
  ) {}

  request(principal: Principal, grantId: string, documentId: string, revision: number) {
    return this.repository.request(principal, grantId, documentId, revision);
  }

  async load(grantId: string, id: string, index: number) {
    const job = await this.repository.find(grantId, id);
    if (!job) {
      return null;
    }
    const scope = await this.repository.permission(job);
    if (
      !scope ||
      !(await this.documents.readScoped(
        job.ownerId,
        job.documentId,
        scope.notebookIds,
        job.revision,
      ))
    ) {
      return null;
    }
    if (job.state !== "ready") {
      return { job, bytes: null };
    }
    const bytes = await this.repository.chunk(job, index);
    return bytes ? { job, bytes } : null;
  }

  async process() {
    const job = await this.repository.claim();
    if (!job) {
      return;
    }
    try {
      await this.render(job);
    } catch {
      await this.repository.retry(job);
    }
  }

  private async render(job: ExportJob) {
    const scope = await this.repository.permission(job);
    const record =
      scope &&
      (await this.documents.readScoped(
        job.ownerId,
        job.documentId,
        scope.notebookIds,
        job.revision,
      ));
    if (!record || record.document.trashed) {
      throw new Error("Export source unavailable.");
    }
    const sourceId = record.document.pdfAssetId;
    const pdf = sourceId ? await this.files.get(job.ownerId, sourceId) : null;
    if (sourceId && !pdf) {
      throw new Error("Export attachment unavailable.");
    }
    await this.repository.store(
      job,
      scope.headRevision,
      this.files.encode(record.document, pdf),
    );
  }
}
