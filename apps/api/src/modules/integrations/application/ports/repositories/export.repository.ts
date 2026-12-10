import type { ExportJob } from "../../../domain/entities/export-job.entity";
import type { Principal } from "../../../domain/value-objects/principal.value-object";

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
