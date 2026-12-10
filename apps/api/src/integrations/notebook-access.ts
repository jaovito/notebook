import type { Documents } from "@caderno/backend/documents";
import type { currentGrant, Principal } from "@caderno/backend/integrations";
import type { SQL } from "bun";
export type Granted = NonNullable<Awaited<ReturnType<typeof currentGrant>>>;
export interface NotebookAccess {
  db: SQL;
  docs: Documents;
  grant: Granted;
  principal: Principal;
  confirmToken: (scope: string) => Promise<void>;
  refresh: (scope: string) => Promise<Granted>;
}
export function result(data: Record<string, unknown>, isError = false) {
  return {
    isError,
    structuredContent: data,
    content: [{ type: "text" as const, text: JSON.stringify(data) }],
  };
}
